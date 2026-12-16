/**
 * Unit tests for the product channel's cards: the layout every card shares,
 * durations a person can read, and the rules that keep routine events (a
 * reconnect, a short session, an app updating itself) out of the channel.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { card, duration } from '../../../../src/modules/telemetry/cards.ts';

/** A person with an email, as a card names them. */
const ANA = { id: 'u-1', email: 'ana@example.com', label: 'ana@example.com' };

describe('product cards', () => {
  it('shows only a headline, an actor and the relevant details', () => {
    assert.equal(card('playbook_saved', ANA, { steps: 0 }), 'Playbook saved\nana@example.com\n0 steps');
  });

  it('omits blank and unknown fields without dropping a false state', () => {
    const anonymous = { id: 'opaque', label: '' };
    assert.equal(card('persona_created', anonymous, { has_proxy: false }), 'Persona created\nNo proxy');
    assert.equal(
      card('desktop_connected', anonymous, { first: true, platform: 'unknown', version: '' }),
      'First desktop connection',
    );
  });

  it('keeps data on its own row even with line breaks and tabs', () => {
    const actor = { ...ANA, label: '  one\r\ntwo\tthree  ' };
    assert.match(
      card('account_signed_up', actor, { method: 'github' })!,
      /👤 User: one two three\n\n🔐 Method: github/,
    );
  });

  it('omits an anonymous visitor fingerprint from a download', () => {
    const text = card(
      'download_served',
      { id: 'v', label: '' },
      {
        platform: 'mac',
        version: '1.0.121',
        file_type: 'installer',
        via: 'web',
        source: 'direct',
        client: '',
      },
    );
    assert.equal(text, 'Desktop installer downloaded\nmacOS · 1.0.121 · From direct');
  });

  it('says how a sign-up was made', () => {
    assert.match(card('account_signed_up', ANA, { method: 'google' })!, /🔐 Method: google/);
  });

  it('retains zero amounts and attempts on payment cards', () => {
    const payment = card('payment_failed', ANA, { amount_cents: 0, currency: 'usd', attempt: 0 });
    assert.match(payment!, /⚠️ Amount: \$0\.00\n🔁 Attempt: 0/);
  });

  it('posts a started browser only when it is the key’s first', () => {
    const props = { provider: 'oya', persona: false, via: 'mcp' as const };
    assert.equal(card('browser_started', ANA, { ...props, first: false }), null);
    assert.match(card('browser_started', ANA, { ...props, first: true })!, /First browser started/);
  });

  it('posts a session only once it lasted a minute, with its length', () => {
    assert.equal(card('browser_stopped', ANA, { provider: 'oya', seconds: 59 }), null);
    assert.match(card('browser_stopped', ANA, { provider: 'oya', seconds: 252 })!, /4m 12s/);
  });

  it('posts a desktop only on its first connect', () => {
    const props = { platform: 'Win32', version: '1.0.121' };
    assert.equal(card('desktop_connected', ANA, { ...props, first: false }), null);
    assert.ok(card('desktop_connected', ANA, { ...props, first: true }));
  });

  it('posts a person’s installer download, never the app fetching its update', () => {
    const base = { platform: 'mac', version: '1.0.121', source: 'direct', client: '' };
    assert.ok(card('download_served', ANA, { ...base, file_type: 'installer', via: 'web' }));
    assert.equal(card('download_served', ANA, { ...base, file_type: 'update', via: 'updater' }), null);
  });

  it('says where a download came from, and names a client that is not a browser', () => {
    const base = { platform: 'mac', version: '1.0.121', file_type: 'installer' as const, via: 'web' as const };
    assert.match(card('download_served', ANA, { ...base, source: 'facebook ad', client: '' })!, /From facebook ad/);
    assert.doesNotMatch(card('download_served', ANA, { ...base, source: 'direct', client: '' })!, /Client/);
    assert.match(card('download_served', ANA, { ...base, source: 'direct', client: 'curl' })!, /Client curl/);
  });

  it('says how a replay ended', () => {
    const text = card('playbook_replayed', ANA, { outcome: 'handed_over', steps: 5, healed: false });
    assert.match(text!, /Handed to a person/);
  });

  it('posts nothing for an event with no card, such as an update check', () => {
    assert.equal(card('update_checked', ANA, { platform: 'mac', from_version: '1.0.120' }), null);
    assert.equal(
      card('mcp_tool_called', ANA, {
        tool: 'click',
        duration_ms: 0,
        platform: 'linux',
        version: '1.0.373',
        outcome: 'ok',
      }),
      null,
    );
  });

  it('writes a duration in seconds, minutes or hours', () => {
    assert.deepEqual([duration(42), duration(252), duration(7500), duration(-3)], ['42s', '4m 12s', '2h 5m', '0s']);
  });
});
