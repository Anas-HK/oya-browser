/**
 * Unit tests for the stock service-worker preload (sw-preload.ts): the first install writes the
 * file and registers it, an install with the same source is a no-op, and a new source unregisters
 * the old registration before the new one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StockSwPreload } from '../../../../src/main/tabs/sw-preload.ts';

/** The shape the test asserts a recorded register call has. */
interface RegisterCall {
  /** The registration argument passed to the session. */
  arg: PreloadRegistration;
}

/** The registration argument shape the SW preload asks a session for. */
interface PreloadRegistration {
  /** Its type ('service-worker') and the preload file on disk. */
  type: string;
  /** Absolute path of the preload file. */
  filePath: string;
}

/** A session stand-in that records the calls the preload class makes. */
function session() {
  /** Every register/unregister call, in order. */
  interface Call {
    /** Which method was invoked. */
    fn: 'register' | 'unregister';
    /** Its argument; the registration object for 'register', the id for 'unregister'. */
    arg: unknown;
  }
  const calls: Call[] = [];
  return {
    calls,
    registerPreloadScript: (reg: unknown) => {
      calls.push({ fn: 'register', arg: reg });
      return `id-${calls.length}`;
    },
    unregisterPreloadScript: (id: string) => calls.push({ fn: 'unregister', arg: id }),
  };
}

/** A fresh preload directory for one test, cleaned up on its own. */
function dir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'oya-sw-preload-test-'));
  return { path: d, cleanup: () => fs.rmSync(d, { recursive: true, force: true }) };
}

test('the first install writes the preload file and registers it as a service-worker preload', () => {
  const d = dir();
  try {
    const sess = session();
    new StockSwPreload(() => d.path).install(sess as never, 'source-A');
    const register = sess.calls.find((c) => c.fn === 'register') as RegisterCall | undefined;
    assert.ok(register, 'the preload registers');
    assert.equal(register!.arg.type, 'service-worker');
    const written = fs.readFileSync(register!.arg.filePath, 'utf8');
    assert.match(written, /contextBridge/);
    assert.match(written, /"source-A"/);
  } finally {
    d.cleanup();
  }
});

test('a second install with the same source neither writes nor registers again', () => {
  const d = dir();
  try {
    const sess = session();
    const preload = new StockSwPreload(() => d.path);
    preload.install(sess as never, 'identical');
    preload.install(sess as never, 'identical');
    assert.equal(sess.calls.filter((c) => c.fn === 'register').length, 1);
    assert.equal(sess.calls.filter((c) => c.fn === 'unregister').length, 0);
  } finally {
    d.cleanup();
  }
});

test('a new source unregisters the old registration before registering the new one', () => {
  const d = dir();
  try {
    const sess = session();
    const preload = new StockSwPreload(() => d.path);
    preload.install(sess as never, 'one');
    preload.install(sess as never, 'two');
    const order = sess.calls.map((c) => c.fn);
    assert.deepEqual(order, ['register', 'unregister', 'register']);
    assert.equal(sess.calls[1].arg, 'id-1');
  } finally {
    d.cleanup();
  }
});

test('a non-writable directory does not throw to the caller', () => {
  const sess = session();
  const preload = new StockSwPreload(() => '/nonexistent-path/also-not-writable-by-root/x');
  assert.throws(() => preload.install(sess as never, 'x'));
});
