// Plays the customer on testnet: pays a Sybyr payment link from the `customer`
// wallet (`scripts/wallet.sh run customer`).
//
//   npm run pay                                             address to fill from a faucet
//   npm run pay -- "zcash:utest1...?amount=...&memo=..."    pay this link

import { ZecdClient, toZatoshis } from '../src/server/zecd.js';
import { formatZec, parsePaymentUri } from '../src/shared/zip321.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text) => console.log(`${new Date().toLocaleTimeString('ru-RU')}  ${text}`);

const wallet = new ZecdClient({
  url: process.env.ZECD_CUSTOMER_URL ?? 'http://127.0.0.1:18233',
  user: process.env.ZECD_USER,
  password: process.env.ZECD_PASSWORD,
});
if ((await wallet.status()).network !== 'test') throw new Error('This script pays on testnet only');

async function showAddress() {
  console.log(`Balance: ${await wallet.call('getbalance', '*', 1)} TAZ`);
  console.log(`Address for a testnet faucet:\n${await wallet.newAddress()}`);
}

async function pay(uri) {
  const { address, zatoshis, memo } = parsePaymentUri(uri, 'test');

  // Wait up to 15 minutes for coins with one confirmation.
  const deadline = Date.now() + 15 * 60_000;
  let balance = toZatoshis(await wallet.call('getbalance', '*', 1));
  while (balance <= zatoshis && Date.now() < deadline) {
    log(`Balance ${formatZec(balance)} TAZ, waiting for confirmed coins...`);
    await sleep(15_000);
    balance = toZatoshis(await wallet.call('getbalance', '*', 1));
  }
  log(`Balance ${formatZec(balance)} TAZ, paying ${formatZec(zatoshis)} TAZ`);

  const operation = await wallet.call(
    'z_sendmany',
    'ANY_ORCHARD',
    [{ address, amount: Number(formatZec(zatoshis)), memo: Buffer.from(memo).toString('hex') }],
    1,
    null,
    'FullPrivacy',
  );

  let result;
  do {
    await sleep(1_000);
    [result] = await wallet.call('z_getoperationstatus', [operation]);
  } while (['queued', 'executing'].includes(result?.status));

  if (result?.status !== 'success') {
    throw new Error(`Payment failed: ${result?.error?.message ?? 'unknown operation'}`);
  }
  log(`Sent, transaction ${result.result.txid}`);
}

const [uri] = process.argv.slice(2);
await (uri ? pay(uri) : showAddress());
