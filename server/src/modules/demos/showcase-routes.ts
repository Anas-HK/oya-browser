/** Project-facing showcase routes are composed after the browser registry and run services. */
import { Router } from 'express';
import { getKey, requireBrowser } from '../../app/http.ts';
import { Status } from '../../platform/http-status.ts';
import { enforce } from '../../platform/limits.ts';
import { authMiddleware } from '../auth/service.ts';
import type { DemoService } from './service.ts';

/** Require a project credential, available chat capacity and a connected browser belonging to it. */
export function showcaseRoutes(demos: DemoService) {
  const router = Router({ caseSensitive: true });
  const guards = [authMiddleware, enforce('chat'), requireBrowser];
  /** Only the route IDs come from the client. The service constructs each canned task. */
  router.post('/browsers/:browserId/showcase/:example/runs', ...guards, async (req, res) => {
    const { browserId, example } = req.params;
    res.status(Status.ACCEPTED).json(await demos.showcase(getKey(req), browserId, example));
  });
  return router;
}
