/**
 * "The recorder keeps stopping": start recording at the desktop, lose the
 * server for a while (a deploy, a network blip), get it back. The recording
 * must still be running, and still capturing, without the person doing anything.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { goto, inTab } from './lib.mjs';
import { startStack, startServer, stopServer, waitUntil, connected } from './stack.mjs';

const site = createServer((_req, res) => res.end('<!doctype html><title>form</title><button id="go">Go</button><input id="q">'));
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${site.address().port}/`;

/** How long the server stays away. Past five minutes the person's hold on the browser lapses, as it does over a closed laptop lid. */
const OUTAGE_MS = Number(process.env.OUTAGE_MS) || 8000;

/** The record button's label in the shell. */
const label = (shell) => shell.evaluate(() => document.getElementById('record-toggle-label')?.textContent);
/** Steps in the recording, from the studio's "N steps" badge. */
const stepCount = (shell) =>
  shell.evaluate(() => Number((document.body.innerText.match(/(\d+) steps?/) || [])[1] || 0));
/** A real click on the page's button. */
const clickGo = (app) =>
  inTab(app, async (wc) => {
    const at = { x: 30, y: 20, button: 'left', clickCount: 1 };
    wc.sendInputEvent({ type: 'mouseDown', ...at });
    wc.sendInputEvent({ type: 'mouseUp', ...at });
  });

const stack = await startStack();
let verdict = 'FAILED';
try {
  await goto(stack.app, url, 2000);
  // What the record shortcut and the command palette run.
  await stack.shell.evaluate(() => StudioActions.recordButton());
  await new Promise((r) => setTimeout(r, 3000));
  // HEAD's shortcut does not take control first; pressing the button does, on both.
  if (!/stop/i.test((await label(stack.shell)) || '')) {
    console.log('0. the record shortcut did not start a recording; pressing the button instead');
    await stack.shell.click('#record-toggle');
  }
  await waitUntil(async () => /stop/i.test((await label(stack.shell)) || ''), 'recording to start', 15000);
  await clickGo(stack.app);
  await new Promise((r) => setTimeout(r, 1500));
  console.log('1. recording:', await label(stack.shell), '| steps:', await stepCount(stack.shell));

  await stopServer(stack.server);
  await new Promise((r) => setTimeout(r, OUTAGE_MS));
  console.log(`2. server down ${OUTAGE_MS / 1000}s:`, await label(stack.shell));
  stack.server = await startServer(stack.dataDir);
  await waitUntil(connected, 'the desktop to reconnect', 60000);
  await new Promise((r) => setTimeout(r, 5000));
  const after = await label(stack.shell);
  console.log('3. reconnected:', after);
  assert.match(after || '', /stop/i, 'the recording is still running after the reconnect');
  const before = await stepCount(stack.shell);
  await clickGo(stack.app);
  await new Promise((r) => setTimeout(r, 1500));
  const afterClick = await stepCount(stack.shell);
  console.log('4. steps before/after another click:', before, afterClick);
  assert.ok(afterClick > before, 'and it still captures what the person does');
  verdict = 'PASSED';
} finally {
  console.log(`recording survives a server drop: ${verdict}`);
  await stack.shell.screenshot({ path: 'results-probe/recorder-after.png' }).catch(() => {});
  await stack.app.close().catch(() => {});
  await stopServer(stack.server);
  site.close();
}
