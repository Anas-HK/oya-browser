/** A fast replay reference names one unchanged DOM node once. It can never select a replacement. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '../../../scripts/analyzer.js'), 'utf8');
const start = source.indexOf('  let replayTarget;');
const end = source.indexOf('\n  };', source.indexOf('  window.__acFindElement =', start));

/** Load the exact lookup with a synthetic DOM and a private token namespace. */
function fixture() {
  const node = {
    isConnected: true,
    textContent: 'Order',
    getAttribute: () => '/orders',
    matches: () => false,
    closest: () => null,
  };
  const nodes = [node];
  const window = {};
  const document = { querySelectorAll: () => nodes };
  vm.runInNewContext(source.slice(start, end + 5), { document, window, crypto: webcrypto });
  const token = window.__acReplayTarget('#order', node);
  return { node, nodes, token, find: window.__acFindElement };
}
test('replay consumes an opaque handle once without admitting CSS selectors', () => {
  const { find, token, node } = fixture();
  assert.match(token, /^replay:[0-9a-f]{32}$/);
  assert.equal(find('#order'), null);
  assert.equal(find(token), node);
  assert.equal(find(token), null);
});
test('a replacement cannot steal a pending click', () => {
  const { find, token, nodes, node } = fixture();
  nodes[0] = { ...node };
  assert.equal(find(token), null);
});
test('a duplicate or relabelled node makes the handle stale', () => {
  const one = fixture();
  one.nodes.push({ ...one.node });
  assert.equal(one.find(one.token), null);
  const two = fixture();
  two.node.textContent = 'Delete';
  assert.equal(two.find(two.token), null);
});

test('a pending click cannot follow a link disabled by its menu after resolution', () => {
  const { find, node, token } = fixture();
  node.closest = (selector) => (selector === '[aria-disabled="true" i]' ? node : null);
  assert.equal(find(token), null);
  node.closest = () => null;
  assert.equal(find(token), null);
});

test('an initial link analysis recognizes a disabled ancestor before any replay lookup', () => {
  const context = { window: {} };
  vm.runInNewContext(source.slice(start, end + 5), context);
  const parent = {};
  const link = { localName: 'a', closest: (query) => (query === '[aria-disabled="true" i]' ? parent : null) };
  assert.equal(context.disabledLink(link), true);
  link.closest = () => null;
  assert.equal(context.disabledLink(link), false);
});
