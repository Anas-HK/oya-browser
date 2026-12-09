/**
 * The demos module's facade: the service the composition root builds and the
 * admin routes that use it.
 */
export { DemoService, type DemoDeps, type LiveBrowser, type RunView } from './service.ts';
export { demoRoutes } from './routes.ts';
