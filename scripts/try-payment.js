// Live check of the core idea, with real testnet coins and no simulation:
// encrypt a document, forget the key, and wait for a payment whose memo
// brings the key back.
//
//   npm run try:payment            waits up to 60 minutes
//   npm run try:payment -- 10      waits up to 10 minutes

import { PaymentWatcher } from '../src/server/payments.js';
import { ZecdClient } from '../src/server/zecd.js';
import { buildMemo, createOrderKey, deriveOrderId, seal, unseal } from '../src/shared/envelope.js';
import { buildPaymentUri, formatZec } from '../src/shared/zip321.js';

const SAMPLE = 'Договор аренды (образец). Плата 250 000 тенге в месяц, пеня 5% в день.';
const PRICE = 100_000n;
const POLL_MS = 3_000;
const minutes = Number(process.argv[2] ?? 60);

const log = (text) => console.log(`${new Date().toLocaleTimeString('ru-RU')}  ${text}`);

const wallet = new ZecdClient({
  url: process.env.ZECD_URL,
  user: process.env.ZECD_USER,
  password: process.env.ZECD_PASSWORD,
});

const { network, blocks } = await wallet.status();
if (network !== 'test') throw new Error('This check runs on testnet only');
const address = await wallet.newAddress();

// The customer's side. Only the payment link leaves this block with the key.
async function customerOrder() {
  const orderKey = createOrderKey();
  const memo = buildMemo(orderKey);
  return {
    id: await deriveOrderId(orderKey),
    sealed: await seal(orderKey, 'document', SAMPLE),
    memo,
    uri: buildPaymentUri({ address, zatoshis: PRICE, memo, network }),
  };
}

const { id, sealed, memo, uri } = await customerOrder();
log(`Testnet block ${blocks}. Order ${id}: ${sealed.length} encrypted bytes, no key stored.`);
console.log(`\nPayment link:\n${uri}\n`);
console.log(`Or by hand:\n  address ${address}\n  amount  ${formatZec(PRICE)} TAZ\n  memo    ${memo}\n`);

let done = false;
const watcher = new PaymentWatcher({
  wallet,
  findOrderByAddress: (candidate) => (candidate === address ? { id, zatoshis: PRICE } : null),
  onUpdate: async ({ state, payment, orderKey }) => {
    log(`${state}: ${formatZec(payment.zatoshis)} TAZ, confirmations ${payment.confirmations}, tx ${payment.txid}`);
    if (state !== 'paid') return;
    const text = await unseal(orderKey, 'document', sealed);
    log(text === SAMPLE ? `The memo key opened the document: "${text}"` : 'MISMATCH');
    process.exitCode = text === SAMPLE ? 0 : 1;
    done = true;
  },
});

log('Waiting for the payment...');
const deadline = Date.now() + minutes * 60_000;
while (!done && Date.now() < deadline) {
  // The wallet may restart while we wait; keep going and say so.
  await watcher.poll().catch((error) => log(`Wallet not available, retrying: ${error.message}`));
  if (!done) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}
if (!done) {
  log('No payment arrived in time.');
  process.exitCode = 2;
}
