import { startStack, stopServer } from './stack.mjs';
const stack = await startStack();
const errors = []; stack.shell.on('pageerror', (e) => errors.push(e.message)); stack.shell.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
try {
  await new Promise((r) => setTimeout(r, 3000));
  console.log(await stack.shell.evaluate(async () => ({ connected: LoginImport.connected, running: LoginImport.running, blocked: LoginImport.blocked(), hidden: document.getElementById('import-controls').hidden, status: await oyaBrowser.getStatus() })));
  console.log('after manual:', await stack.shell.evaluate(() => { LoginImport.onStatus({ connected: true }); return [LoginImport.connected, document.getElementById('import-logins').disabled, document.getElementById('import-status').textContent]; }));
  console.log('errors:', errors);
} finally { await stack.app.close().catch(() => {}); await stopServer(stack.server); }
