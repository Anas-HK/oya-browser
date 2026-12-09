/**
 * REST routes for the admin page's Demos tab: list the demos and the admin's
 * desktop browsers, start one, and poll it. Signed in and admin only, like every
 * admin route; the prompt and request are built on the server, never sent in.
 */
import { Router } from 'express';
import { userAuthMiddleware } from '../auth/service.ts';
import { adminOnly } from '../admin/index.ts';
import { Status } from '../../platform/http-status.ts';
import type { DemoService } from './service.ts';

/** Every demo route: signed in, and an admin. */
const guard = [userAuthMiddleware, adminOnly];

/** The demo routes over `demos`, mounted on the API router. */
export function demoRoutes(demos: DemoService) {
  const router = Router({ caseSensitive: true });
  /** The demos and the admin's desktop browsers. */
  router.get('/admin/demos', ...guard, catalog(demos));
  /** Starts a demo. */
  router.post('/admin/demos/:demo/runs', ...guard, start(demos));
  /** Polls a demo run. */
  router.get('/admin/demos/runs/:runId', ...guard, status(demos));
  return router;
}

/** GET /admin/demos, the demos and the admin's connected desktop browsers. */
const catalog = (demos: DemoService) => async (req, res) => res.json(await demos.catalog(req.user.id));

/** POST /admin/demos/:demo/runs {browserId}, starts that demo in a new tab of that browser; any prompt sent is ignored. */
const start = (demos: DemoService) => async (req, res) => {
  const browserId = String(req.body?.browserId || '');
  res.status(Status.ACCEPTED).json(await demos.start(req.user.id, req.params.demo, browserId));
};

/** GET /admin/demos/runs/:runId, a demo run this admin started. */
const status = (demos: DemoService) => async (req, res) => res.json(await demos.status(req.user.id, req.params.runId));
