/** Keep browser access to the API independent of the ingress and the console. */
import cors from 'cors';
import type { Express, RequestHandler } from 'express';
import { CORS_ORIGIN } from './constants.ts';
import { LLMS_PATHS } from './discovery.ts';

/** The MCP SDK installs its own wildcard CORS middleware on these routers. */
const SDK_ROUTES = [
  '/token',
  '/register',
  '/revoke',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource',
];

/** Keep the outer policy's decision, including an absent origin, on this SDK response only. */
const preserveCors: RequestHandler = (_req, res, next) => {
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (name, value) => {
    if (/^access-control-allow-(origin|credentials)$/i.test(name)) return res;
    return setHeader(name, value);
  };
  next();
};

/** Answer bearer preflights before authentication while leaving console pages and cookies private. */
export function installHttpPolicy(app: Express, origin = CORS_ORIGIN) {
  app.disable('x-powered-by');
  const policy = cors({ origin, credentials: false });
  app.use(['/api', '/mcp', '/.well-known'], policy);
  app.all(
    [...LLMS_PATHS, '/openapi.json', '/json/version', '/json/list', '/authorize', '/token', '/register', '/revoke'],
    policy,
  );
  app.use(SDK_ROUTES, preserveCors);
}
