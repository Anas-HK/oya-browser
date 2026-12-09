// Open one tab over the native front door and navigate it; exit when the browser drops or after N ms.
import WebSocket from 'ws';
const [token, url, ms = '25000'] = process.argv.slice(2);
const ws = new WebSocket('ws://127.0.0.1:9222/devtools/browser', { headers: { Authorization: 'Bearer ' + token } });
let id = 0; const p = new Map();
ws.on('message', (r) => { const m = JSON.parse(r); if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); } });
const send = (method, params = {}, sessionId) => new Promise((res) => { const i = ++id; p.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
ws.on('open', async () => {
  const t = await send('Target.createTarget', { url: 'about:blank' });
  const a = await send('Target.attachToTarget', { targetId: t.result.targetId, flatten: true });
  await send('Page.enable', {}, a.result.sessionId);
  await send('Page.navigate', { url }, a.result.sessionId);
  setTimeout(() => process.exit(0), Number(ms));
});
ws.on('close', () => { console.log('browser connection closed'); process.exit(0); });
ws.on('error', () => process.exit(0));
