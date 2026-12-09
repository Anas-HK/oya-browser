/** Does recording leave the page able to tell a debugger is attached, after it has stopped? Clean harness, no test debugger. */
import { startClean, stopClean, command } from './clean.mjs';
import { rest } from './stack.mjs';
const stack = await startClean('MacIntel');
const id = stack.browserId;
const verdict = async (label) => {
  await command(id, 'navigate', { url: 'https://deviceandbrowserinfo.com/are_you_a_bot' });
  await new Promise((r) => setTimeout(r, 9000));
  const text = String((await command(id, 'analyze', {})).data?.markdown || '');
  console.log(label.padEnd(34), '|', (text.match(/You are [^\n]*/) || ['?'])[0], '|', [...text.matchAll(/"(\w+)": true/g)].map((m) => m[1]).join(', ') || 'no signals');
};
try {
  await verdict('before any recording');
  const session = (path, body) => rest(`/control/sessions/${id}/${path}`, { method: 'POST', body });
  console.log('take control:', JSON.stringify(await session('control', { action: 'acquire' })).slice(0, 70));
  console.log('record start:', JSON.stringify(await session('record', { mode: 'start' })).slice(0, 70));
  await new Promise((r) => setTimeout(r, 3000));
  console.log('record stop :', JSON.stringify(await session('record', { mode: 'stop', resume: true })).slice(0, 70));
  await new Promise((r) => setTimeout(r, 1500));
  await verdict('after the recording stopped');
} finally { await stopClean(stack); }
