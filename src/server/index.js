// Starts Sybyr: `npm start`. Settings come from .env, see .env.example.

import { readFileSync } from 'node:fs';

import { AddressBook } from './addresses.js';
import { createApp } from './app.js';
import { keepAwake } from './awake.js';
import { createBackupAi } from './backup-ai.js';
import { DemoPayer } from './demo-payer.js';
import { folders } from './folders.js';
import { TransitKeys } from './memory-keys.js';
import { OrderStore } from './orders.js';
import { OverpayClient } from './overpay.js';
import { PayerWallet } from './payer-wallet.js';
import { PriceFeed, TESTNET_ESTIMATE } from './price.js';
import { createRecordedReviews } from './recorded.js';
import { createRefundMarks, Refunder } from './refunds.js';
import { readSettings, Treasury } from './treasury.js';
import { Worker } from './worker.js';
import { ZecdClient } from './zecd.js';
import { isPayableAddress } from '../shared/zip321.js';

const { env } = process;
const PORT = Number(env.PORT ?? 3000);
const HOST = env.HOST ?? '127.0.0.1';
const POLL_MS = 2_000;
const TOPUP_MS = 60_000;
// Often while the AI is down, so the warning does not outlive the outage.
const AI_CHECK_MS = { up: 30 * 60_000, down: 5 * 60_000 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const wallet = new ZecdClient({
  url: env.ZECD_URL,
  user: env.ZECD_USER,
  password: env.ZECD_PASSWORD,
});

// Right after a start on a small host the wallet reads the chain and may not
// answer for a minute or two. That is no reason to give up: a host that starts
// us again only makes the wallet begin anew.
const PATIENCE_MS = 10 * 60_000;
async function patiently(ask) {
  for (const end = Date.now() + PATIENCE_MS; ; await sleep(2_000)) {
    try {
      return await ask();
    } catch (error) {
      if (Date.now() > end) throw error;
      console.error(`The wallet is busy, asking again: ${error.code ?? error.name}`);
    }
  }
}

const { network } = await patiently(() => wallet.status());
if (network === 'main' && env.ALLOW_MAINNET !== 'yes') {
  throw new Error('The wallet is on mainnet. Set ALLOW_MAINNET=yes to accept real ZEC.');
}

const canSpend = await patiently(() => wallet.canSpend());
const settings = readSettings(env);
if (settings.enabled && !canSpend) {
  throw new Error('TOPUP=on needs a wallet that can spend, and this one can only watch.');
}

const directory = env.DATA_DIR ?? 'data';
const store = new OrderStore(directory);
const overpay = new OverpayClient({ token: env.OVERPAY_TOKEN?.trim() });
const backupAi = createBackupAi(env);
const price = new PriceFeed({
  tenge: Number(env.PRICE_KZT ?? 500),
  estimate: network === 'test' ? TESTNET_ESTIMATE : null,
});
const treasury = new Treasury({
  directory,
  settings,
  network,
  wallet,
  overpay,
  price,
});
const ticketSecret = env.TICKET_SECRET || null;
// Only where a page can bring an order back does a refund need a mark.
const marks = ticketSecret && createRefundMarks(ticketSecret);
const sample = (name) => readFileSync(new URL(`../../samples/${name}`, import.meta.url), 'utf8');
const worker = new Worker({
  store,
  wallet,
  client: overpay,
  backup: backupAi,
  minConfirmations: Number(env.MIN_CONFIRMATIONS ?? 1),
  readRefund: marks?.read,
  recorded: createRecordedReviews(
    ['ru', 'kk', 'en'].map((language) => [sample(`rental-${language}.txt`), JSON.parse(sample(`review-${language}.json`))]),
  ),
});

// Only on testnet, and only for our own example contracts.
const demoPerDay = network === 'test' ? Number(env.DEMO_PAYMENTS_PER_DAY ?? 0) : 0;
const demoWallet = demoPerDay > 0 ? createDemoWallet() : null;

function createDemoWallet() {
  const payerWallet = new PayerWallet({
    command: env.DEMO_WALLET_COMMAND?.split(' '),
    url: env.DEMO_ZECD_URL ?? 'http://127.0.0.1:18233',
    user: env.ZECD_USER,
    password: env.ZECD_PASSWORD,
  });
  return payerWallet;
}

function createDemoPayer() {
  if (!demoWallet) return null;
  return new DemoPayer({
    perDay: demoPerDay,
    pay: (payment) => demoWallet.pay(payment),
    examples: ['rental-ru.txt', 'rental-kk.txt', 'rental-en.txt'].map(sample),
  });
}

// Refunds need a wallet that can spend: the demo wallet, or our own if it can.
function createRefunder() {
  const perDay = Number(env.REFUNDS_PER_DAY ?? 20);
  if (!(perDay > 0) || (!demoWallet && !canSpend)) return null;
  const { ZECD_URL: url, ZECD_USER: user, ZECD_PASSWORD: password } = env;
  const sender = demoWallet ?? new PayerWallet({ url, user, password, network });
  return new Refunder({
    store,
    network,
    perDay,
    marks,
    // The demo wallet is small and does not get what customers pay.
    largest: demoWallet ? 500_000n : null,
    pay: (...payments) => sender.pay(...payments),
    onFailed: (id) => worker.rescan(id),
    isAddress: isPayableAddress,
  });
}

const addresses = new AddressBook({
  wallet,
  network,
  prepared: env.ADDRESS_FILE ? readFileSync(env.ADDRESS_FILE, 'utf8').split('\n') : [],
});

// The server's keys for the road from the browser: in memory only, a new one every hour.
const transit = new TransitKeys();

const app = createApp({
  store,
  transit,
  wallet: addresses,
  network,
  price,
  folders,
  treasury,
  visitorHeader: env.VISITOR_HEADER?.toLowerCase() ?? null,
  temporary: env.TEMPORARY === 'yes',
  version: env.RENDER_GIT_COMMIT ?? null,
  demoPayer: createDemoPayer(),
  refunder: createRefunder(),
  ticketSecret,
  onRestore: (id) => worker.rescan(id),
  countOrders: (minimum) => worker.countOrders(minimum),
  aiProblem: () => worker.aiProblem,
  aiCheckedAt: () => worker.aiCheckedAt,
  backupAi: () => (backupAi?.available ? backupAi.info : null),
  block: () => lastBlock,
});
app.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`Sybyr (${network}net) is at http://${shown}:${PORT}`);
  console.log(canSpend ? 'This server can spend from its wallet.' : 'This server sees payments but cannot spend.');
  if (backupAi) console.log(`Backup AI configured: ${backupAi.name} (${backupAi.model}).`);
});

// Render names the public address of the site.
if (env.KEEP_AWAKE_UNTIL && env.RENDER_EXTERNAL_URL) {
  keepAwake({ url: env.RENDER_EXTERNAL_URL, until: env.KEEP_AWAKE_UNTIL });
}

// Shows visitors that the site talks to a living network.
let lastBlock = null;
async function watchChain() {
  for (;;) {
    lastBlock = await wallet.status().then(({ blocks }) => blocks || null, () => null);
    await sleep(10_000);
  }
}

async function watchPayments() {
  let walletDown = false;
  let warm = false;
  for (;;) {
    try {
      const caughtUp = await worker.poll();
      // The second wallet gets its turn when the first one is done.
      if (caughtUp && !warm) demoWallet?.warmUp();
      warm ||= caughtUp;
      if (walletDown) console.log('Wallet is back');
      walletDown = false;
    } catch (error) {
      if (!walletDown) console.error(`Wallet not available, retrying: ${error.message}`);
      walletDown = true;
    }
    store.removeExpired();
    transit.prune();
    await sleep(POLL_MS);
  }
}

// Separate from the payments: sending takes seconds and must not hold them up.
async function watchCredits() {
  for (;;) {
    await treasury.tick().catch((error) => console.error(`Top-up check failed: ${error.code ?? error.name}`));
    await sleep(TOPUP_MS);
  }
}

// So that the first visitor after an outage began is warned before paying.
async function watchAi() {
  for (;;) {
    await worker.checkAi();
    await sleep(worker.aiDown ? AI_CHECK_MS.down : AI_CHECK_MS.up);
  }
}

await Promise.all([watchPayments(), watchChain(), watchCredits(), watchAi()]);
