/** The native console stream becomes Runtime events: text only, uncaught errors as exceptions. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consoleAsRuntime } from '../../../../src/main/native/runtime-console.ts';

/** The main context the fixture reports. */
const MAIN = 7;

/** A sink over collected events, in main context `context`. */
function fixture(context: number | undefined) {
  const events: [string, any][] = [];
  const sink = consoleAsRuntime(
    (method, params) => events.push([method, params]),
    () => context,
  );
  const log = (level: string, text: string) => sink('Log.entryAdded', { entry: { level, text, timestamp: 5 } });
  return { events, log };
}

test('a console message is one string argument in the main context', () => {
  const f = fixture(MAIN);
  f.log('info', 'hi [object Object]');
  assert.deepEqual(f.events, [
    [
      'Runtime.consoleAPICalled',
      { type: 'log', args: [{ type: 'string', value: 'hi [object Object]' }], executionContextId: 7, timestamp: 5 },
    ],
  ]);
});
test('levels map to console types', () => {
  const f = fixture(MAIN);
  for (const level of ['error', 'warning', 'verbose']) f.log(level, 'x');
  assert.deepEqual(
    f.events.map(([, p]) => p.type),
    ['error', 'warning', 'debug'],
  );
});
test('an uncaught error is an exception with the message as its description', () => {
  const f = fixture(MAIN);
  f.log('error', 'Uncaught Error: boom');
  const [method, params] = f.events[0];
  assert.equal(method, 'Runtime.exceptionThrown');
  assert.equal(params.exceptionDetails.exception.description, 'Error: boom');
  assert.equal(params.exceptionDetails.executionContextId, 7);
  assert.equal(params.exceptionDetails.exceptionId, 1);
});
test('a logged error that is not uncaught stays a console error', () => {
  const f = fixture(MAIN);
  f.log('error', 'failed to load');
  assert.equal(f.events[0][0], 'Runtime.consoleAPICalled');
});
test('messages before any context is known are dropped', () => {
  const f = fixture(undefined);
  f.log('info', 'early');
  assert.deepEqual(f.events, []);
});
