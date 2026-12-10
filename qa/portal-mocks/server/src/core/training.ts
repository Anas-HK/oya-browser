/** Request-scoped fictional practice sessions, independent of portal logins and their records. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { Authorization, Portal, Session } from '../types/index.ts';
import { MAX_TRAINING_SESSIONS, MINUTE_MS, TRAINING_STARTS_PER_MINUTE } from './constants.ts';
import { SESSION_MIN } from './config.ts';

/** A capability URL names only this temporary practice workspace. */
interface Training {
  /** URL namespace for the workflow's forms and API calls. */
  prefix: string;
  /** Remote peer and start time used only for local burst limits. */
  peer: string;
  /** When the workspace was created. */
  created: number;
  /** Synthetic identity used by the normal portal views. */
  session: Session;
  /** Authorizations created inside this one practice run. */
  records: Authorization[];
}

/** Each training example submits one fictional authorization. */
const MAX_TRAINING_RECORDS = 1;
/** Incoming requests never select a training context through an account cookie. */
const current = new AsyncLocalStorage<Training>();
/** Only opaque tokens issued here resolve to a workspace. */
const active = new Map<string, Training>();

/** Local fixture reset also clears training authorization and rate-limit state. */
export const resetTraining = () => active.clear();

/** Create an isolated practice identity, with no entry in the portal login store. */
export function newTraining(portal: Portal, peer: string) {
  const now = Date.now();
  if (!hasRoom(peer, now)) return null;
  const token = randomUUID();
  const session = practiceSession(portal, now);
  const trial = { prefix: '/showcase/' + token, session, records: [], peer, created: now };
  active.set(token, trial);
  return trial.prefix;
}

/** Build the synthetic session without entering the portal login store. */
function practiceSession(portal: Portal, now: number): Session {
  return {
    portal,
    user: 'showcase',
    name: 'Showcase Operator',
    stage: 'in',
    data: {},
    expires: now + SESSION_MIN * MINUTE_MS,
  };
}

/** Reclaim expired workspaces and preserve every live run when refusing excess anonymous starts. */
function hasRoom(peer: string, now: number) {
  let recent = 0;
  for (const [token, trial] of active) {
    if (trial.session.expires <= now) active.delete(token);
    else if (trial.peer === peer && trial.created > now - MINUTE_MS) recent++;
  }
  return active.size < MAX_TRAINING_SESSIONS && recent < TRAINING_STARTS_PER_MINUTE;
}

/** Tokens are useful only on their original mock portal and expire before dispatch. */
export function lookupTraining(token: string, portal: Portal) {
  const trial = active.get(token);
  if (trial && trial.session.expires <= Date.now()) active.delete(token);
  return active.has(token) && trial?.session.portal === portal ? trial : undefined;
}

/** Run the ordinary fictional workflow with its own identity and record collection. */
export const inTraining = <T>(trial: Training, run: () => T) => current.run(trial, run);
/** The active practice session, when this request used a practice URL. */
export const trainingSession = () => current.getStore()?.session;
/** Keep practice submissions and duplicate checks apart from signed-in sessions. */
export const trainingRecords = () => current.getStore()?.records;
/** Once submitted, the practice workspace stays readable until expiry. */
export const trainingSubmitted = () => (trainingRecords()?.length ?? 0) >= MAX_TRAINING_RECORDS;

/** Keep workflow links, inline API calls and redirect locations under the current capability URL. */
export function trainingMarkup(body: string) {
  const prefix = current.getStore()?.prefix;
  return prefix ? body.replace(/(["'`(])\/(?=[A-Za-z])/g, '$1' + prefix + '/') : body;
}

/** Keep relative redirects on this workspace, including redirects from POSTs. */
export const trainingLocation = (path: string) => (current.getStore()?.prefix || '') + path;
