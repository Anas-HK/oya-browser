import { launchApp, goto, evalInTab } from './lib.mjs';
const { app } = await launchApp({ persona: { platform: 'MacIntel' } });
const probe = `(() => {
  const props = []; for (const p in window) props.push(p);
  const out = { chrome: props.indexOf('chrome'), cookieStore: props.indexOf('cookieStore'), total: props.length, around: props.slice(props.indexOf('chrome') - 2, props.indexOf('chrome') + 4) };
  try { const { srcdoc } = document.createElement('iframe'); out.srcdocThrows = !!srcdoc; } catch { out.srcdocThrows = true; }
  try { const f = document.createElement('iframe'); f.srcdoc = 'x' + Math.random(); out.srcdocProxy = !!f.contentWindow; } catch (e) { out.srcdocProxy = 'threw ' + e.message; }
  try { out.runtime = 'runtime' in (window.chrome || {}); } catch {}
  try { class Blah extends Function.prototype.toString {} ; out.toStringExtends = 'no throw'; } catch (e) { out.toStringExtends = e.constructor.name + ': ' + e.message; }
  try { Object.setPrototypeOf(Function.prototype.toString, Function.prototype.toString) + ''; out.cyclic = 'no throw'; } catch (e) { out.cyclic = e.constructor.name + ': ' + e.message.slice(0, 60); }
  return out;
})()`;
try { await goto(app, 'https://example.com/', 3000); console.log(JSON.stringify(await evalInTab(app, probe), null, 1)); } finally { await app.close(); }
