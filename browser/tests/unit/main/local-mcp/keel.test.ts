/** Pin the macOS signed-peer boundary using synthetic socket and system-tool records. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { keelVerifier, KeelChallenges } from '../../../../src/main/local-mcp/keel.ts';
import { MCP_PORT, KEEL_CHECK_LIMIT, KEEL_REQUIREMENT } from '../../../../src/main/local-mcp/constants.ts';

const socket: any = { remoteAddress: '127.0.0.1', remotePort: 51321, localPort: MCP_PORT, readable: true };
const record = 'p711\nu501\nf11\nn127.0.0.1:51321->127.0.0.1:' + MCP_PORT + '\n';
const server = 'p712\nu501\nf12\nn127.0.0.1:' + MCP_PORT + '->127.0.0.1:51321\n';

it('authenticates only the same-user client PID with the production signing requirement', async () => {
  const calls: string[][] = [];
  const verify = keelVerifier('darwin', 501, async (file, args) => {
    calls.push([file, ...args]);
    return server + record;
  });
  assert.equal(await verify(socket), true);
  assert.deepEqual(calls[1], ['/usr/bin/codesign', '--verify', '-R=' + KEEL_REQUIREMENT, '711']);
  assert.deepEqual(calls[0], calls[2]);
});

it('rejects wrong users, addresses, ports, ambiguous and missing peers before checking a signature', async () => {
  for (const text of [server, record + record, record.replace('501', '502'), record.replace('51321', '51322'), '']) {
    const verify = keelVerifier('darwin', 501, async () => text);
    assert.equal(await verify(socket), false);
  }
  assert.equal(await keelVerifier('win32', 501, async () => record)(socket), false);
  assert.equal(await keelVerifier('darwin', 501, async () => record)({ ...socket, remoteAddress: '::1' }), false);
});

it('fails closed after a failed signature, disconnect, or owner change and releases capacity', async () => {
  const reject = keelVerifier('darwin', 501, async (file) => {
    if (file.endsWith('codesign')) throw Error('bad signature');
    return record;
  });
  for (let i = 0; i <= KEEL_CHECK_LIMIT; i++) assert.equal(await reject(socket), false);
  const answers = [record, '', record.replace('711', '712')];
  assert.equal(await keelVerifier('darwin', 501, async () => answers.shift()!)(socket), false);
  assert.equal(await keelVerifier('darwin', 501, async () => record)({ ...socket, destroyed: true }), false);
});

it('bounds pending checks and recovers once all checks settle', async () => {
  const verify = keelVerifier('darwin', 501, async () => record);
  const pending = Array.from({ length: KEEL_CHECK_LIMIT }, () => verify(socket));
  assert.equal(await verify(socket), 'busy');
  assert.ok((await Promise.all(pending)).every(Boolean));
  assert.equal(await verify(socket), true);
});

it('requires the original connection even with a valid nonce', () => {
  const challenges = new KeelChallenges();
  const nonce = challenges.issue(socket)['oya-keel-challenge'];
  assert.equal(challenges.consume({ ...socket }, nonce), false);
  assert.equal(challenges.consume(socket, nonce), true);
  assert.equal(challenges.consume(socket, nonce), false);
});
