/**
 * REST routes: playbooks and background runs. Each validates, calls the service
 * and answers; the checks live in requests.ts and the run's work in jobs.ts.
 */

import { Router } from 'express';
import { authMiddleware } from '../auth/service.ts';
import { fingerprint } from '../../platform/audit.ts';
import { enforce } from '../../platform/limits.ts';
import { Status } from '../../platform/http-status.ts';
import { RECOVER_ERROR_MAX } from './constants.ts';
import * as playbooks from './service.ts';
import { track } from '../telemetry/index.ts';
import * as runs from './runs.ts';
import { saveRefusal, recordedRun, playable, runnable } from './requests.ts';
import { runJob } from './jobs.ts';
import { definitionOf, replacePlaybook } from './editing.ts';
import { quietCheckpointFor } from './checkpoint.ts';
import { getKey, longJson, requireBrowser } from '../../app/http.ts';
import { addressCap } from '../../app/request-cap.ts';

/** Playbook and run routes, mounted on the API router. */
export const router = Router({ caseSensitive: true });

/**
 * POST /browsers/:browserId/playbooks, save this browser's last ask() by name, then replay it without the LLM.
 * With `steps` in the body, the browser recorded a person doing the task instead:
 * same schema, same storage, same Playwright export.
 */
router.post('/browsers/:browserId/playbooks', authMiddleware, enforce('chat'), requireBrowser, async (req, res) => {
  const body = req.body || {};
  const error = saveRefusal(body);
  if (error) return res.status(Status.BAD_REQUEST).json({ error });
  const run = recordedRun(body);
  const saved = await playbooks.create(getKey(req), req.params.browserId, body.name, run);
  track.playbookSaved(getKey(req), { steps: saved.steps });
  res.json(saved);
});

/* A versioned endpoint fails closed even against an older server that ignores new options. */
const playRoute = '/browsers/:browserId/playbooks/:name/play';
/** Keep existing callers and responses compatible. */
router.post(playRoute, addressCap, authMiddleware, enforce('chat'), requireBrowser, replayRequest(false));
/** POST /play/v2 validates the requested pace and starting tab before acting. */
router.post(
  playRoute + '/v2',
  addressCap,
  authMiddleware,
  enforce('chat'),
  requireBrowser,
  checkReplayBody,
  replayRequest(true),
);

const replayFields = new Set(['autoHeal', 'variables', 'pacing', 'expectedUrlHash', 'expectedTabId']);

/** Reject non-object bodies and unknown keys before any replay can start. */
function invalidBody(body) {
  return (
    !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !replayFields.has(key))
  );
}

/** A typo must not disable a requested guard or silently turn healing on. */
function checkReplayBody(req, res, next) {
  const body = req.body;
  if (invalidBody(body)) return res.status(Status.BAD_REQUEST).json({ error: 'Invalid replay options.' });
  if (body.autoHeal !== undefined && typeof body.autoHeal !== 'boolean')
    return res.status(Status.BAD_REQUEST).json({ error: 'autoHeal must be true or false.' });
  if (body.variables === null) return res.status(Status.BAD_REQUEST).json({ error: 'Invalid replay variables.' });
  next();
}

/** What a recover request may carry; anything else is a typo that must not be ignored. */
const recoverFields = new Set(['step', 'error', 'variables', 'expectedUrlHash', 'autoHeal', 'retried']);

/** Whether a flag the caller may leave out is a boolean when it is there. */
const flagOk = (flag) => flag === undefined || typeof flag === 'boolean';

/** Why a recover body is refused, or null: the step must be one of the playbook's and the page must be named. */
function recoverRefusal(body, total: number): string | null {
  if (!body || typeof body !== 'object' || Object.keys(body).some((key) => !recoverFields.has(key)))
    return 'Invalid recover options.';
  if (!Number.isInteger(body.step) || body.step < 1 || body.step > total)
    return `step must be a whole number from 1 to ${total}.`;
  if (typeof body.error !== 'string' || !flagOk(body.autoHeal) || !flagOk(body.retried))
    return 'error must be the text of what failed; autoHeal and retried must be true or false.';
  if (typeof body.expectedUrlHash !== 'string') return 'expectedUrlHash is required: it names the page to finish on.';
  return null;
}

/** The playbook a recover request names, when its variables and its body are valid. */
function recoverable(key, name: string, body) {
  const checked = playable(key, name, body?.variables ?? {});
  const refusal = checked.error ? null : recoverRefusal(body, checked.pb.steps.length);
  return refusal ? { status: Status.BAD_REQUEST, error: refusal } : checked;
}

/**
 * POST /recover: the SDK ran the playbook's Playwright code on its own page and a step broke.
 * A stored login is tried first (`retry: true` tells the SDK to run the step again); otherwise
 * the agent finishes the task on that page and its fix replaces the broken steps, as a healed
 * server replay does. The page is named by the hash of its URL and claimed before any action.
 */
router.post(
  '/browsers/:browserId/playbooks/:name/recover',
  addressCap,
  authMiddleware,
  enforce('chat'),
  requireBrowser,
  async (req, res) => {
    const key = getKey(req);
    const { pb, status, error } = recoverable(key, req.params.name, req.body);
    if (error) return res.status(status).json({ error });
    const { step, variables = {}, expectedUrlHash, autoHeal, retried } = req.body;
    const broke = { step, error: req.body.error.slice(0, RECOVER_ERROR_MAX) };
    const { browserId } = req.params;
    const options = { expectedUrlHash, autoHeal, retried, checkpoint: quietCheckpointFor(key, browserId) };
    await sendPlay(req, res, () => playbooks.recover(key, browserId, pb, broke, variables, options));
  },
);

/** Both routes use identical ownership, variable validation, checkpoints and long response handling. */
function replayRequest(versioned: boolean) {
  return async (req, res) => {
    const key = getKey(req);
    const variables = req.body?.variables ?? {};
    const { pb, status, error } = playable(key, req.params.name, variables);
    if (error) return res.status(status).json({ error });
    const options = requestOptions(req.body ?? {}, versioned, quietCheckpointFor(key, req.params.browserId));
    await sendPlay(req, res, () => playbooks.play(key, req.params.browserId, pb, variables, options));
  };
}

/** A replay can outlast the normal HTTP idle deadline. */
async function sendPlay(req, res, work) {
  req.setTimeout(0);
  res.setTimeout(0);
  await longJson(res, work);
}

/** Only forward supported API fields. User input cannot replace a checkpoint callback. */
function requestOptions({ autoHeal, pacing = 'human', expectedTabId, expectedUrlHash }, versioned, checkpoint) {
  const extra = versioned ? { pacing, expectedTabId, expectedUrlHash } : {};
  return { autoHeal: autoHeal !== false, checkpoint, ...extra };
}

/**
 * Each playbook's last run, by name; null when the history cannot be read, so the
 * list leaves `lastRun` out rather than calling every playbook "never run".
 */
async function lastRunsOr(key): Promise<Map<string, playbooks.RunRecord> | null> {
  return playbooks.lastRuns(fingerprint(key)).catch(() => null);
}

/** A run as the list shows it: how it ended, and when. */
const brief = (run?: playbooks.RunRecord) => (run ? { status: run.status, endedAt: run.endedAt } : null);

/** GET /playbooks, the caller's saved playbooks, each with how it last ran (null: never). */
router.get('/playbooks', authMiddleware, async (req, res) => {
  const last = await lastRunsOr(getKey(req));
  const list = playbooks.list(getKey(req));
  res.json({ playbooks: last ? list.map((pb) => ({ ...pb, lastRun: brief(last.get(pb.name)) })) : list });
});

/** GET /playbooks/:name/runs, the playbook's newest finished runs, newest first. */
router.get('/playbooks/:name/runs', authMiddleware, async (req, res) => {
  const { name } = req.params;
  if (!playbooks.list(getKey(req)).some((pb) => pb.name === name))
    return res.status(Status.NOT_FOUND).json({ error: `No playbook named ${name}` });
  res.json({ runs: await playbooks.runsOf(fingerprint(getKey(req)), name) });
});

/** DELETE /playbooks/:name, delete a playbook. */
router.delete('/playbooks/:name', authMiddleware, async (req, res) => {
  await playbooks.remove(getKey(req), req.params.name);
  res.json({ ok: true });
});

/**
 * GET /playbooks/:name, the playbook's whole definition and its Playwright code; secret
 * defaults are left out. `?language=python` asks for the code as Playwright for Python.
 */
router.get('/playbooks/:name', addressCap, authMiddleware, (req, res) => {
  const { language } = req.query;
  res.json(definitionOf(getKey(req), req.params.name, typeof language === 'string' ? language : undefined));
});

/** PUT /playbooks/:name, replace the playbook's definition with an edited one, checked as an import is. */
router.put('/playbooks/:name', authMiddleware, async (req, res) => {
  res.json(await replacePlaybook(getKey(req), req.params.name, req.body));
});

/** GET /playbooks/:name/export, the playbook as one JSON document another environment can import. */
router.get('/playbooks/:name/export', authMiddleware, (req, res) => {
  res.json(playbooks.exportPlaybook(getKey(req), req.params.name));
});

/** POST /playbooks/import, save an exported playbook here: `{ playbook: <export>, name?, overwrite? }`. */
router.post('/playbooks/import', authMiddleware, async (req, res) => {
  const { playbook, name, overwrite } = req.body || {};
  res.json(await playbooks.importPlaybook(getKey(req), playbook, { name, overwrite: overwrite === true }));
});

/** POST /playbooks/answer, a free-text field written by the key's model: `{ question, task?, values? }` → `{ answer }`. */
router.post('/playbooks/answer', authMiddleware, enforce('chat'), async (req, res) => {
  const { question, task, values } = req.body || {};
  if (typeof question !== 'string' || !question.trim())
    return res.status(Status.BAD_REQUEST).json({ error: 'question is required' });
  res.json({ answer: await playbooks.answerField(getKey(req), question, { task, values }) });
});

/** PATCH /playbooks/:name, rename a playbook; its healed draft moves with it. */
router.patch('/playbooks/:name', authMiddleware, async (req, res) => {
  res.json(await playbooks.rename(getKey(req), req.params.name, req.body?.name));
});

/** POST /playbooks/:name/promote, make a healed draft the playbook. */
router.post('/playbooks/:name/promote', authMiddleware, async (req, res) => {
  res.json(await playbooks.promote(getKey(req), req.params.name));
});

/** A run's data and secrets, null read as none as much as a missing field is: the Python SDK sends null for none. */
const runValues = (body) => ({ data: body?.data ?? {}, secrets: body?.secrets ?? {} });

/** POST /browsers/:browserId/runs, submit a prompt or playbook in the background; the SDK polls and fires callbacks. */
router.post('/browsers/:browserId/runs', authMiddleware, enforce('chat'), requireBrowser, async (req, res) => {
  const { browserId } = req.params;
  const { prompt, playbook, autoHeal = true, data, secrets } = { ...req.body, ...runValues(req.body) };
  const key = getKey(req);
  const { pb, status, error } = runnable(key, { prompt, playbook, data, secrets });
  if (error) return res.status(status).json({ error });
  const job = { key, browserId, pb, prompt, data, secrets, autoHeal };
  const run = runs.start(key, browserId, ({ requestHuman, onStep }) => runJob({ ...job, onStep }, requestHuman));
  res.status(Status.ACCEPTED).json(run);
});

/** GET /runs/:runId, a run's status and result. */
router.get('/runs/:runId', authMiddleware, (req, res) => {
  const run = runs.get(fingerprint(getKey(req)), req.params.runId);
  if (!run) return res.status(Status.NOT_FOUND).json({ error: 'No such run' });
  res.json(run);
});

/** POST /runs/:runId/respond, answer a run that is waiting for a person; 409 if it is not. */
router.post('/runs/:runId/respond', addressCap, authMiddleware, (req, res) => {
  const { response, attentionId } = req.body || {};
  if (!runs.respond(fingerprint(getKey(req)), req.params.runId, response, attentionId)) {
    const error = attentionId
      ? 'This request for help has changed. Check the latest run status.'
      : 'This run is not waiting for a person';
    return res.status(Status.CONFLICT).json({ error });
  }
  res.json({ ok: true });
});
