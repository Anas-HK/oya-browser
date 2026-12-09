import { startClean, stopClean, command, pageText, screenshot } from './clean.mjs';
const stack = await startClean(process.env.PLATFORM || 'MacIntel');
try {
  console.log('navigate:', JSON.stringify(await command(stack.browserId, 'navigate', { url: 'https://deviceandbrowserinfo.com/are_you_a_bot' })).slice(0, 160));
  await new Promise((r) => setTimeout(r, 10000));
  const text = await pageText(stack.browserId);
  console.log((text.match(/You are [^\n]*/) || [''])[0]);
  console.log([...text.matchAll(/"(\w+)": true/g)].map((m) => m[1]).join(', ') || text.slice(0, 500));
  await screenshot(stack.browserId, 'results-probe/clean-dbi.png');
} finally { await stopClean(stack); }
