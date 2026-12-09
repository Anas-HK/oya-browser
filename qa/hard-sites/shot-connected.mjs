import { startStack, stopServer } from './stack.mjs';
const stack = await startStack();
try {
  await new Promise((r) => setTimeout(r, 3000));
  await stack.shell.click('#conn-pill');
  await stack.shell.waitForTimeout(900);
  await stack.shell.screenshot({ path: 'results-probe/dialog-connected.png' });
} finally { await stack.app.close().catch(() => {}); await stopServer(stack.server); }
