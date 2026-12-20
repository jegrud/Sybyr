// Rehearses the automatic top-up with real testnet coins: the same code that would pay
// Overpay on mainnet decides, sends, survives a restart in the middle, and settles.
// Only two things are put in its place: Overpay takes no test coins, so a second wallet
// of ours receives them, and the credits are numbers in this script.
//
//   npm run try:topup        needs `scripts/wallet.sh run merchant` and `... run customer`

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PriceFeed, TESTNET_ESTIMATE } from '../src/server/price.js';
import { readSettings, Treasury } from '../src/server/treasury.js';
import { ZecdClient } from '../src/server/zecd.js';
import { formatZec } from '../src/shared/zip321.js';

// Not ZECD_URL: that may name a wallet that only watches.
const { ZECD_USER: user, ZECD_PASSWORD: password, ZECD_MERCHANT_URL, ZECD_CUSTOMER_URL } = process.env;
const WAIT_MS = 15 * 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const started = Date.now();
const log = (text) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(5)} s  ${text}`);
let failures = 0;
const check = (what, passed, detail = '') => {
  if (!passed) failures += 1;
  log(`${passed ? 'ok  ' : 'FAIL'}  ${what}${detail && `: ${detail}`}`);
};

const earner = new ZecdClient({ url: ZECD_MERCHANT_URL ?? 'http://127.0.0.1:18232', user, password });
const receiver = new ZecdClient({ url: ZECD_CUSTOMER_URL ?? 'http://127.0.0.1:18233', user, password });
for (const wallet of [earner, receiver]) {
  if ((await wallet.status()).network !== 'test') throw new Error('This rehearsal runs on testnet only');
}
if (!(await earner.canSpend())) throw new Error('The wallet that earns must be able to spend');
for (const end = Date.now() + WAIT_MS; !(await earner.isSynced()) || !(await receiver.isSynced()); await sleep(3_000)) {
  if (Date.now() > end) throw new Error('The wallets are still reading the chain');
}

const address = await receiver.newAddress();
const directory = mkdtempSync(join(tmpdir(), 'sybyr-topup-'));
let credits = 100; // Below the limit of 300 cents, so a top-up is due.
let sends = 0;
const boot = () =>
  new Treasury({
    directory,
    network: 'test',
    rehearsal: true,
    settings: readSettings({ TOPUP: 'on', TOPUP_CENTS: '100', TOPUP_RESERVE_ZEC: '0.001' }),
    price: new PriceFeed({ tenge: 500, estimate: TESTNET_ESTIMATE }),
    overpay: { allowance: async () => ({ address, balanceCents: credits }) },
    wallet: {
      balance: () => earner.balance(),
      isSynced: () => earner.isSynced(),
      sentTo: (to) => earner.sentTo(to),
      send: (to, zatoshis) => {
        sends += 1;
        log(`sending ${formatZec(zatoshis)} TAZ, as much as $1.00 of ZEC`);
        return earner.send(to, zatoshis);
      },
    },
    log: () => {},
  });

log(`the AI has $${(credits / 100).toFixed(2)} of credit left, the wallet holds ${formatZec(await earner.balance())} TAZ`);
const first = await boot().tick();
check('low credit makes the service pay, with nobody pressing anything', first === 'sending', first);
if (first === 'sending') {
  // Everything in memory is gone, as after a crash. Only the note on disk is left.
  const again = await boot().tick();
  check('after a restart it remembers the payment and does not pay twice', ['sending', 'sent'].includes(again) && sends === 1, `${sends} payment`);

  const treasury = boot();
  let outcome = again;
  while (outcome === 'sending' && Date.now() - started < WAIT_MS) {
    await sleep(3_000);
    outcome = await treasury.tick();
  }
  check('the network confirmed it, and the service settled its books', outcome === 'sent', outcome);

  const arrived = async () => {
    const { payments } = await receiver.receivedSince(null, 1);
    return payments.filter((payment) => payment.address === address && payment.confirmations > 0);
  };
  let received = await arrived();
  for (const end = Date.now() + 2 * 60_000; received.length === 0 && Date.now() < end; received = await arrived()) {
    await sleep(3_000);
  }
  check('the other side got exactly one payment', received.length === 1, received.map(({ txid, zatoshis }) => `${formatZec(zatoshis)} TAZ in ${txid}`).join(', '));

  const next = await treasury.tick();
  check('still low on credit, it waits an hour before the next one', next === 'paused' && sends === 1, next);
  credits = 400;
  const full = await treasury.tick();
  check('with enough credit it does nothing', full === 'enough_credits' && sends === 1, full);
}
console.log(failures === 0 ? '\nThe rehearsal went well.' : `\n${failures} checks failed.`);
process.exitCode = failures === 0 ? 0 : 1;
