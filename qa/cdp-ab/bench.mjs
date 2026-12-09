/**
 * One CDP endpoint, one benchmark: page speed, container memory/CPU, bot-detector verdicts.
 * Uses only CDP commands every target supports (Oya native front door, Oya v1.0.165's
 * proxied CDP, Steel, plain Chrome), so the same client measures all of them.
 *
 * node bench.mjs --label A --ws <browser ws url> [--token T] [--container name] [--out dir] [--only perf|detect]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import WebSocket from 'ws';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const label = arg('label', 'x'), wsUrl = arg('ws'), token = arg('token'), container = arg('container');
const out = arg('out', 'results'), only = arg('only', '');
mkdirSync(join(out, label), { recursive: true });

const PERF_SITES = [
  'https://www.wikipedia.org/', 'https://en.wikipedia.org/wiki/Main_Page', 'https://www.cnn.com/',
  'https://www.bbc.com/', 'https://www.nytimes.com/', 'https://www.amazon.com/', 'https://www.ebay.com/',
  'https://github.com/', 'https://www.imdb.com/', 'https://www.espn.com/', 'https://www.theverge.com/',
  'https://www.youtube.com/',
];
const DETECTORS = [
  { name: 'sannysoft', url: 'https://bot.sannysoft.com/', wait: 6000, match: /(failed|missing|present \(failed\))[^\n]{0,60}/gi },
  { name: 'deviceandbrowserinfo', url: 'https://deviceandbrowserinfo.com/are_you_a_bot', wait: 9000, match: /You are [^\n]{0,40}/gi },
  { name: 'browserscan', url: 'https://www.browserscan.net/bot-detection', wait: 12000, match: /(robot|normal|abnormal)[^\n]{0,60}/gi },
  { name: 'creepjs', url: 'https://abrahamjuliot.github.io/creepjs/', wait: 30000, match: /(lies \(\d+\)|\d+% like headless|\d+% stealth|trust score[^\n]{0,40})/gi },
  { name: 'iphey', url: 'https://iphey.com/', wait: 15000, match: /(trustworthy|unreliable|suspicious)/gi },
  { name: 'pixelscan', url: 'https://pixelscan.net/fingerprint-check', wait: 20000, match: /(inconsistent|consistent|masking detected|no masking)[^\n]{0,60}/gi },
  { name: 'fingerprint-bot', url: 'https://fingerprint.com/products/bot-detection/', wait: 15000, match: /(not detected|bad bot|good bot|automation tool|you are (?:a )?(?:human|bot)[^\n]{0,30})/gi },
  { name: 'turnstile', url: 'https://seleniumbase.io/apps/turnstile', wait: 12000, match: /(success|verify you are human|failed)[^\n]{0,40}/gi },
  { name: 'nowsecure-cf', url: 'https://www.nowsecure.nl/', wait: 15000 },
  { name: 'nike', url: 'https://www.nike.com/', wait: 10000 },
  { name: 'zillow', url: 'https://www.zillow.com/', wait: 10000 },
  { name: 'walmart', url: 'https://www.walmart.com/', wait: 10000 },
  { name: 'indeed', url: 'https://www.indeed.com/', wait: 10000 },
  { name: 'g2', url: 'https://www.g2.com/', wait: 10000 },
];
/** Text that means a protected site served a block or a challenge instead of itself. */
const BLOCKED = /(just a moment|verify you are human|access denied|are you a robot|press & hold|px-captcha|unusual traffic|blocked|captcha|pardon our interruption|request unsuccessful|attention required)/i;

/** Minimal CDP client over one browser WebSocket, flattened sessions. */
class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.waiters = [];
    ws.on('message', (raw) => this.receive(JSON.parse(String(raw))));
  }
  static open(url, token) {
    const ws = new WebSocket(url, { headers: token ? { Authorization: 'Bearer ' + token } : {}, maxPayload: 512 * 1024 * 1024 });
    return new Promise((resolve, reject) => { ws.once('open', () => resolve(new Cdp(ws))); ws.once('error', reject); });
  }
  receive(msg) {
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      return msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
    for (const w of [...this.waiters]) if (w.method === msg.method && w.session === msg.sessionId) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(msg.params); }
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error(method + ' no reply in 60s')); }, 60000);
    });
  }
  once(method, session, ms) {
    return new Promise((resolve, reject) => {
      const w = { method, session, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error(method + ' timeout')); } }, ms);
    });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Container-wide PSS (MB) and CPU time (s), from inside the container's own /proc and cgroup. */
function sample() {
  if (!container) return null;
  const sh = "cat /proc/[0-9]*/smaps_rollup 2>/dev/null | awk '/^Pss:/{s+=$2} END{print s}'; cat /sys/fs/cgroup/cpu.stat | awk '/usage_usec/{print $2}'";
  const [pss, usec] = execFileSync('docker', ['exec', container, 'sh', '-c', sh], { encoding: 'utf8' }).trim().split('\n').map(Number);
  return { pssMB: Math.round(pss / 1024), cpuS: usec / 1e6, t: Date.now() / 1000 };
}

/** One page, attached flat, with load events on. */
async function openPage(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  return { targetId, sessionId };
}

/** Navigate and time until the load event (or the deadline). A dead tab is replaced and counted. */
async function navigate(cdp, page, url, ms = 45000) {
  const t0 = Date.now();
  const loaded = cdp.once('Page.loadEventFired', page.sessionId, ms).then(() => true, () => false);
  try {
    await cdp.send('Page.navigate', { url }, page.sessionId);
  } catch (e) {
    page.failures = (page.failures || 0) + 1;
    Object.assign(page, await openPage(cdp).catch(() => ({})));
    return { url, ms: Date.now() - t0, loaded: false, error: e.message };
  }
  const ok = await loaded;
  return { url, ms: Date.now() - t0, loaded: ok };
}

/** Visible text, through DOM only (no Runtime), so every target can answer. */
async function pageText(cdp, page) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 }, page.sessionId);
  const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: root.nodeId }, page.sessionId);
  return outerHTML.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

async function screenshot(cdp, page, file) {
  try {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }, page.sessionId);
    writeFileSync(file, Buffer.from(data, 'base64'));
  } catch {}
}

async function perf(cdp, page) {
  await navigate(cdp, page, 'about:blank');
  await sleep(20000);
  const idle0 = sample(); await sleep(30000); const idle1 = sample();
  const runs = [], samples = [];
  const timer = container ? setInterval(() => { try { samples.push(sample()); } catch {} }, 2000) : null;
  const start = sample();
  for (let round = 1; round <= 3; round++)
    for (const url of PERF_SITES) { runs.push({ round, ...(await navigate(cdp, page, url)) }); await sleep(2000); }
  const end = sample();
  if (timer) clearInterval(timer);
  const loadMs = runs.filter((r) => r.loaded).map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p) => loadMs[Math.min(loadMs.length - 1, Math.floor(p * loadMs.length))];
  return {
    idle: idle0 && { pssMB: idle1.pssMB, cpuPct: +((100 * (idle1.cpuS - idle0.cpuS)) / (idle1.t - idle0.t)).toFixed(1) },
    load: start && {
      avgPssMB: Math.round(samples.reduce((s, x) => s + x.pssMB, 0) / samples.length),
      peakPssMB: Math.max(...samples.map((x) => x.pssMB)),
      cpuSeconds: +(end.cpuS - start.cpuS).toFixed(1),
      avgCpuPct: +((100 * (end.cpuS - start.cpuS)) / (end.t - start.t)).toFixed(1),
    },
    pages: { failures: page.failures || 0, loaded: loadMs.length, total: runs.length, p50ms: pct(0.5), p90ms: pct(0.9), meanMs: Math.round(loadMs.reduce((a, b) => a + b, 0) / loadMs.length) },
    runs,
  };
}

async function detect(cdp, page) {
  const results = [];
  const pickOnly = arg('detectors', '').split(',').filter(Boolean);
  for (const d of DETECTORS.filter((x) => !pickOnly.length || pickOnly.includes(x.name))) {
    let verdict = '', error = '';
    try {
      await navigate(cdp, page, d.url, 45000);
      await sleep(d.wait);
      const text = await pageText(cdp, page);
      if (d.match) verdict = [...new Set((text.match(d.match) || []).map((s) => s.trim()))].slice(0, 8).join(' | ');
      else verdict = BLOCKED.test(text.slice(0, 4000)) ? 'BLOCKED: ' + text.match(BLOCKED)[0] : 'ok (' + text.length + ' chars)';
      writeFileSync(join(out, label, d.name + '.txt'), text);
    } catch (e) { error = e.message; }
    await screenshot(cdp, page, join(out, label, d.name + '.jpg'));
    results.push({ name: d.name, verdict, error });
    await navigate(cdp, page, 'about:blank').catch(() => {});
  }
  return results;
}

const cdp = await Cdp.open(wsUrl, token);
const page = await openPage(cdp);
const report = { label, at: new Date().toISOString() };
if (only !== 'detect') report.perf = await perf(cdp, page);
if (only !== 'perf') report.detect = await detect(cdp, page);
writeFileSync(join(out, label, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ label, perf: report.perf && { ...report.perf, runs: undefined }, detect: report.detect }, null, 1));
process.exit(0);
