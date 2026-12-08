/**
 * Unit tests for the stock-Electron child-frame runner (persona-frames.ts): it finds each child
 * frame by its owner element as well as by Electron's tree, runs the persona once per frame, and
 * never lets a failure reach the page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personaFrames, pathSelector, childSource } from '../../../src/preload/persona-frames.ts';

/** A WebFrame stand-in that records the code it ran. */
function frame(token: string, children: ReturnType<typeof frame>[] = [], reject = false) {
  const ran: string[] = [];
  const self = {
    frameToken: token,
    ran,
    firstChild: null as unknown,
    nextSibling: null as unknown,
    executeJavaScript: (code: string) => (
      ran.push(code),
      reject ? Promise.reject(new Error('gone')) : Promise.resolve()
    ),
    getFrameForSelector: (_selector: string): unknown => null,
  };
  children.forEach((child, i) => (child.nextSibling = children[i + 1] ?? null));
  self.firstChild = children[0] ?? null;
  return self;
}

/** A document stand-in listing the given owner elements. */
const doc = (owners: object[] = []) => ({ querySelectorAll: () => owners }) as unknown as Document;

/** What `pathSelector` reads of an element. */
interface FakeElement {
  /** The element above, or null at the root. */
  parentElement: FakeElement | null;
  /** The elements below, in order. */
  children: FakeElement[];
}

/** An element tree stand-in: `parentElement` and `children` only. */
function element(parent: FakeElement | null = null): FakeElement {
  const node: FakeElement = { parentElement: parent, children: [] };
  parent?.children.push(node);
  return node;
}

test('the child source binds the runner parameter, undefined in the child', () => {
  assert.equal(childSource('body', '_r'), '(function(_r){body})()');
});

test('a path selector names the element by its child index from the root', () => {
  const root = element();
  element(root);
  const body = element(root);
  element(body);
  const target = element(body);
  assert.equal(pathSelector(target as unknown as Element), ':root > :nth-child(2) > :nth-child(2)');
});

test('each child frame in the tree runs the persona once, across repeated syncs', () => {
  const [a, b] = [frame('a'), frame('b')];
  const sync = personaFrames(frame('top', [a, b]) as never, doc(), 'src', '_r');
  sync();
  sync();
  assert.deepEqual([a.ran.length, b.ran.length], [1, 1]);
});

test('a frame the tree cannot reach is found through its owner element', () => {
  const hidden = frame('hidden');
  const top = frame('top');
  top.getFrameForSelector = () => hidden;
  personaFrames(top as never, doc([element()]), 'src', '_r')();
  assert.deepEqual(hidden.ran, ['(function(_r){src})()']);
});

test('an owner with no frame yet is looked up again on the next sync', () => {
  const late = frame('late');
  const top = frame('top');
  const sync = personaFrames(top as never, doc([element()]), 'src', '_r');
  sync();
  top.getFrameForSelector = () => late;
  sync();
  assert.equal(late.ran.length, 1);
});

test('a frame nested below one run before is found even when the walk from the root cannot reach it', () => {
  const [hidden, grandchild] = [frame('hidden'), frame('grandchild')];
  const top = frame('top');
  top.getFrameForSelector = () => hidden;
  const sync = personaFrames(top as never, doc([element()]), 'src', '_r');
  sync();
  hidden.firstChild = grandchild;
  sync();
  assert.equal(grandchild.ran.length, 1);
});

test('a frame that refuses the script does not stop the others or throw', () => {
  const [bad, good] = [frame('bad', [], true), frame('good')];
  assert.doesNotThrow(personaFrames(frame('top', [bad, good]) as never, doc(), 'src', '_r'));
  assert.equal(good.ran.length, 1);
});

test('a document that cannot be queried never reaches the page as an error', () => {
  const broken = {
    querySelectorAll: () => {
      throw new Error('detached');
    },
  } as unknown as Document;
  assert.doesNotThrow(personaFrames(frame('top') as never, broken, 'src', '_r'));
});
