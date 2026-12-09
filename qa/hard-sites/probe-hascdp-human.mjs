/** Is the debugger detectable while a PERSON holds control (how the owner browses)? */
import { startClean, stopClean } from './clean.mjs';
import { rest } from './stack.mjs';
const stack = await startClean('MacIntel');
const id = stack.browserId;
const session = (path, body) => rest(`/control/sessions/${id}/${path}`, { method: 'POST', body });
try {
  console.log('take control:', JSON.stringify(await session('control', { action: 'acquire' })).slice(0, 40));
  console.log('navigate:', JSON.stringify(await session('input', { action: 'navigate', params: { url: 'https://deviceandbrowserinfo.com/are_you_a_bot' } })).slice(0, 120));
  await new Promise((r) => setTimeout(r, 9000));
  const read = await session('input', { action: 'analyze', params: {} });
  const text = String(read?.data?.markdown || JSON.stringify(read).slice(0, 200));
  console.log('human mode |', (text.match(/You are [^\n]*/) || [text.slice(0, 120)])[0], '|', [...text.matchAll(/"(\w+)": true/g)].map((m) => m[1]).join(', ') || 'no signals');
} finally { await stopClean(stack); }
