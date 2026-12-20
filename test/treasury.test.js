import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readSettings, Treasury } from '../src/server/treasury.js';
import { ZecdClient } from '../src/server/zecd.js';
// The addresses in these tests are invented, so only their form is looked at.
import { isShieldedAddress as looksShielded } from '../src/shared/zip321.js';

const ADDRESS = `u1${'q'.repeat(104)}`;
const TEST_ADDRESS = `utest1${'q'.repeat(104)}`;
const MINUTE = 60_000;
const START = 1_800_000_000_000;

// The wallet, Overpay and the clock are simulated. No real ZEC is involved.
function setup(t, { network = 'main', env = {}, rehearsal = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-treasury-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const world = {
    now: START,
    credits: 100,
    address: ADDRESS,
    balance: 100_000_000n,
    synced: true,
    sent: [],
    attempts: 0,
    // Replaced by tests to make sending fail before or after the money left.
    send: (record) => record(),
  };
  const wallet = {
    balance: async () => world.balance,
    isSynced: async () => world.synced,
    sentTo: async (address) => world.sent.filter((payment) => payment.address === address),
    send: async (address, zatoshis) => {
      world.attempts += 1;
      const record = () => {
        const txid = `tx${world.attempts}`;
        world.sent.push({ address, zatoshis, txid, confirmations: 0, abandoned: false, time: world.now });
        return txid;
      };
      return world.send(record);
    },
  };
  const boot = () =>
    new Treasury({ isAddress: looksShielded,
      directory,
      network,
      rehearsal,
      wallet,
      settings: readSettings({ TOPUP: 'on', ...env }),
      overpay: {
        allowance: async () => ({ address: world.address, balanceCents: world.credits }),
        balanceCents: async () => {
          world.asked = (world.asked ?? 0) + 1;
          if (world.overpayDown) throw new Error('down');
          return world.credits;
        },
      },
      price: { quote: async () => ({ usdPerZec: 500 }) },
      now: () => world.now,
      log: () => {},
    });
  const file = join(directory, 'treasury.json');
  return { world, boot, treasury: boot(), file, read: () => JSON.parse(readFileSync(file, 'utf8')) };
}

const confirm = (world) => world.sent.forEach((payment) => (payment.confirmations = 1));

test('low credits lead to exactly one payment of the configured size', async (t) => {
  const { world, treasury } = setup(t);
  assert.equal(await treasury.tick(), 'sending');
  assert.equal(await treasury.tick(), 'sending');
  confirm(world);
  assert.equal(await treasury.tick(), 'sent');
  assert.equal(world.attempts, 1);
  assert.equal(world.sent[0].zatoshis, 400_000n); // $2.00 at $500 per ZEC
  assert.deepEqual(treasury.summary, {
    enabled: true, simulated: false, creditCents: 100, topUps: 1, toppedUpCents: 200,
  });
});

test('nothing happens with enough credits, or when switched off', async (t) => {
  const on = setup(t);
  on.world.credits = 300;
  assert.equal(await on.treasury.tick(), 'enough_credits');
  const off = setup(t, { env: { TOPUP: 'off' } });
  assert.equal(await off.treasury.tick(), 'off');
  assert.equal(readSettings({}).enabled, false);
  assert.equal(on.world.attempts + off.world.attempts, 0);
});

test('switched off, it still says what the AI has left, asks rarely and never sends', async (t) => {
  const { world, treasury } = setup(t, { env: { TOPUP: 'off' } });
  world.credits = 4_890;
  assert.equal(treasury.summary.creditCents, null);
  await treasury.tick();
  await treasury.tick();
  assert.deepEqual([treasury.summary.enabled, treasury.summary.creditCents, world.asked], [false, 4_890, 1]);
  world.now += 11 * MINUTE;
  world.overpayDown = true;
  assert.equal(await treasury.tick(), 'off');
  assert.equal(treasury.summary.creditCents, null, 'an old number is not shown as if it were fresh');
  assert.equal(world.attempts, 0);
});

test('there is a pause between top-ups and a limit per day', async (t) => {
  const { world, treasury } = setup(t);
  const outcomes = [];
  const next = async (minutes) => {
    world.now += minutes * MINUTE;
    confirm(world);
    outcomes.push(await treasury.tick());
  };
  for (const minutes of [0, 1, 1, 60, 1, 60, 1]) await next(minutes);
  assert.deepEqual(outcomes, ['sending', 'sent', 'paused', 'sending', 'sent', 'daily_limit', 'daily_limit']);
  await next(23 * 60);
  assert.equal(outcomes.at(-1), 'sending');
  assert.equal(world.attempts, 3);
});

test('the reserve stays in the wallet', async (t) => {
  const { world, treasury } = setup(t);
  world.balance = 400_000n + 500_000n + 100_000n - 1n;
  assert.equal(await treasury.tick(), 'reserve');
  world.balance += 1n;
  assert.equal(await treasury.tick(), 'sending');
});

test('a timeout after the money left does not cause a second payment', async (t) => {
  const { world, treasury, read } = setup(t);
  world.send = (record) => {
    record();
    throw new Error('timeout');
  };
  assert.equal(await treasury.tick(), 'sending');
  assert.equal(read().topUps[0].txid, undefined);
  world.now += 30 * MINUTE;
  assert.equal(await treasury.tick(), 'sending');
  confirm(world);
  assert.equal(await treasury.tick(), 'sent');
  assert.equal(read().topUps[0].txid, 'tx1');
  assert.equal(world.attempts, 1);
});

test('a payment that never left is given up only after a wait, then retried', async (t) => {
  const { world, treasury } = setup(t);
  const works = world.send;
  world.send = () => {
    throw new Error('connection refused');
  };
  assert.equal(await treasury.tick(), 'sending');
  world.now += 14 * MINUTE;
  assert.equal(await treasury.tick(), 'sending');
  world.now += 2 * MINUTE;
  world.synced = false;
  assert.equal(await treasury.tick(), 'sending', 'a wallet that is catching up proves nothing');
  world.synced = true;
  assert.equal(await treasury.tick(), 'failed');
  assert.equal(treasury.summary.topUps, 0);
  world.send = works;
  assert.equal(await treasury.tick(), 'sending');
  assert.equal(world.sent.length, 1);
});

test('an expired payment counts as not sent', async (t) => {
  const { world, treasury } = setup(t);
  await treasury.tick();
  world.sent[0].abandoned = true;
  assert.equal(await treasury.tick(), 'failed');
});

test('a crash right after the intention was written pays at most once', async (t) => {
  const { world, boot, treasury, read } = setup(t);
  world.send = (record) => {
    assert.equal(read().topUps[0].state, 'sending', 'the intention is on disk first');
    record();
    return new Promise(() => {}); // The process dies here.
  };
  treasury.tick();
  while (world.attempts === 0) await new Promise((resolve) => setImmediate(resolve));

  const restarted = boot();
  assert.equal(await restarted.tick(), 'sending');
  confirm(world);
  assert.equal(await restarted.tick(), 'sent');
  assert.equal(world.attempts, 1);
});

test('an older payment of the same size is not mistaken for the new one', async (t) => {
  const { world, treasury } = setup(t);
  await treasury.tick();
  confirm(world);
  await treasury.tick();
  world.now += 61 * MINUTE;
  world.send = () => {
    throw new Error('connection refused');
  };
  await treasury.tick();
  world.now += 16 * MINUTE;
  assert.equal(await treasury.tick(), 'failed');
});

test('a changed or unsuitable address stops all payments', async (t) => {
  const { world, boot, treasury } = setup(t);
  world.credits = 1_000;
  await treasury.tick();
  world.credits = 100;
  world.address = `u1${'p'.repeat(104)}`;
  assert.equal(await treasury.tick(), 'address_refused');
  assert.equal(await boot().tick(), 'address_refused');

  const fresh = setup(t);
  for (const address of ['t1Yxyz', `utest1${'q'.repeat(100)}`, '', null]) {
    fresh.world.address = address;
    assert.equal(await fresh.treasury.tick(), 'address_refused');
  }
  assert.equal(world.attempts + fresh.world.attempts, 0);
});

test('on testnet a top-up is recorded as simulated and nothing is sent', async (t) => {
  const { world, treasury, read } = setup(t, { network: 'test' });
  assert.equal(await treasury.tick(), 'simulated');
  assert.equal(await treasury.tick(), 'paused');
  assert.equal(world.attempts, 0);
  assert.equal(read().topUps[0].state, 'simulated');
  assert.equal(treasury.summary.simulated, true);
  assert.equal(treasury.summary.topUps, 1);
});

test('a damaged record stops the start instead of being ignored', (t) => {
  const { boot, file } = setup(t);
  writeFileSync(file, '{"topUps": [');
  assert.throws(boot, SyntaxError);
});

test('settings that make no sense are refused', () => {
  for (const env of [
    { TOPUP: 'yes' },
    { TOPUP_CENTS: '-5' },
    { TOPUP_CENTS: '1.5' },
    { TOPUP_DAILY_CENTS: 'lots' },
    { TOPUP_CENTS: '500', TOPUP_DAILY_CENTS: '400' },
    { TOPUP_RESERVE_ZEC: '-1' },
  ]) {
    assert.throws(() => readSettings(env), Error, JSON.stringify(env));
  }
});

test('the wallet client sends exact amounts and reads its own payments', async () => {
  const requests = [];
  const answers = {
    getbalance: 1.5,
    getwalletinfo: { private_keys_enabled: false },
    sendtoaddress: 'tx',
    listtransactions: [
      { category: 'send', address: ADDRESS, amount: -0.004, txid: 'a', confirmations: 2, abandoned: false, time: 5 },
      { category: 'send', address: 'other', amount: -1, txid: 'b', confirmations: 2, time: 5 },
      { category: 'receive', address: ADDRESS, amount: 1, txid: 'c', confirmations: 2, time: 5 },
    ],
  };
  const client = new ZecdClient({
    url: 'http://wallet', user: 'u', password: 'p',
    fetch: async (_, { body }) => {
      const request = JSON.parse(body);
      requests.push(request);
      return new Response(JSON.stringify({ result: answers[request.method], error: null }));
    },
  });
  assert.equal(await client.canSpend(), false);
  assert.equal(await client.balance(), 150_000_000n);
  assert.equal(await client.send(ADDRESS, 400_001n), 'tx');
  assert.deepEqual(requests[2].params, [ADDRESS, '0.00400001']);
  assert.deepEqual(await client.sentTo(ADDRESS), [
    { txid: 'a', zatoshis: 400_000n, confirmations: 2, abandoned: false, time: 5_000 },
  ]);
});

test('a rehearsal sends test coins to a testnet address, and is impossible on mainnet', async (t) => {
  const { world, treasury } = setup(t, { network: 'test', rehearsal: true });
  assert.equal(await treasury.tick(), 'address_refused', 'the mainnet address of Overpay gets no test coins');
  const other = setup(t, { network: 'test', rehearsal: true });
  other.world.address = TEST_ADDRESS;
  assert.equal(await other.treasury.tick(), 'sending');
  assert.equal(other.treasury.summary.simulated, false);
  assert.deepEqual([world.attempts, other.world.attempts], [0, 1]);
  assert.throws(() => setup(t, { network: 'main', rehearsal: true }), /testnet only/);
});
