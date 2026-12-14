/**
 * Probe for engine patch native-inspector-console-errors.patch: with a stock CDP client attached
 * through the front door (Playwright sends Runtime.enable), logging an Error must run no page code.
 * Detection scripts log an Error whose `stack` getter or Error.prepareStackTrace records being called.
 * Passes only on a Linux engine built with the patch; an unpatched engine fails the hook rule.
 * Needs a running browser and playwright-core, as tests/integration/cdp-front-door.mjs does:
 *   node tests/integration/cdp-console-errors.mjs http://127.0.0.1:9222
 * Code passed to page.evaluate runs in the page.
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const [base = 'http://127.0.0.1:9222'] = process.argv.slice(2);
const browser = await chromium.connectOverCDP(base);
const page = await browser.contexts()[0].newPage();
await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
const logged = [];
page.on('console', (message) => logged.push(message.text()));

const ran = await page.evaluate(async () => {
  const hits = { ownStack: 0, hookValue: 0, hookAccessor: 0, protoName: 0, chained: 0 };
  const own = new Error('a');
  Object.defineProperty(own, 'stack', { get: () => (hits.ownStack++, 'x') });
  console.log(own);

  Error.prepareStackTrace = () => (hits.hookValue++, 'hooked');
  console.log(new Error('b'));
  delete Error.prepareStackTrace;

  Object.defineProperty(Error, 'prepareStackTrace', {
    configurable: true,
    get: () => (hits.hookAccessor++, undefined),
  });
  console.log(new Error('c'));
  delete Error.prepareStackTrace;

  /** An Error subclass whose name comes from a getter on its prototype. */
  class Named extends Error {
    /** Records being read: the inspector must not call a getter on the prototype chain. */
    get name() {
      hits.protoName++;
      return 'Named';
    }
  }
  // Wrapped: console.log stringifies a bare argument (Error.prototype.toString reads name) on any engine.
  console.log({ error: new Named('d') });

  /** An Error subclass whose preview would call a builtin getter that reads a page getter. */
  class Chained extends Error {}
  Object.defineProperty(Chained.prototype, 'joined', { get: Array.prototype.join });
  Object.defineProperty(Chained.prototype, 'length', { get: () => (hits.chained++, 0) });
  console.log(new Chained('f'));

  const late = new Error('e');
  console.log(late);
  Error.prepareStackTrace = () => 'late';
  const lateStack = late.stack;
  delete Error.prepareStackTrace;
  await new Promise((resolve) => setTimeout(resolve));
  return { hits, lateStack };
});

assert.equal(ran.hits.ownStack, 0, 'an own stack getter is not run');
assert.equal(ran.hits.hookValue, 0, 'Error.prepareStackTrace is not run');
assert.equal(ran.hits.hookAccessor, 0, 'an Error.prepareStackTrace accessor is not read');
assert.equal(ran.hits.protoName, 0, 'a name getter on the prototype chain is not run');
assert.equal(ran.hits.chained, 0, 'a builtin getter in a preview reaches no page getter');
assert.equal(ran.lateStack, 'late', 'a hook installed after logging still formats the stack');
assert.ok(
  logged.some((text) => text.includes('Error: b\n    at')),
  'the console still shows the captured stack',
);
await browser.close().catch(() => {});
console.log('ok, logging an Error ran no page code');
