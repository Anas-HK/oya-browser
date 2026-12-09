import { startClean, stopClean, command } from './clean.mjs';
const stack = await startClean('MacIntel');
try {
  await command(stack.browserId, 'navigate', { url: 'https://deviceandbrowserinfo.com/are_you_a_bot' });
  await new Promise((r) => setTimeout(r, 10000));
  for (const action of ['analyze', 'screenshot']) {
    const r = await command(stack.browserId, action, {});
    const d = r.data || {};
    console.log(action, 'ok=', r.ok, 'keys=', Object.keys(d), Object.entries(d).map(([k, v]) => `${k}:${typeof v}:${String(typeof v === 'string' ? v.length : '')}`).join(' '));
    if (action === 'analyze') console.log(String(d.page || d.markdown || d.content || '').slice(0, 1200));
  }
} finally { await stopClean(stack); }
