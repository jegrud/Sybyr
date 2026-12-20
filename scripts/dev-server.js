// The site for interface work, without keys, coins or a wallet: `npm run dev`.
//
// SIMULATED: the wallet, the payment and the AI answer. Everything else is the
// real code. Not for demos: the submission shows `npm start`.
//
// To "pay", copy "Everything in one link" on the page, paste it into this terminal
// and press Enter. The server cannot do that by itself: only the link holds the
// order key, exactly as with a real payment.

import { encodeUnifiedAddress } from '../src/shared/zip321.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { createApp } from '../src/server/app.js';
import { folders } from '../src/server/folders.js';
import { TransitKeys } from '../src/server/memory-keys.js';
import { OrderStore } from '../src/server/orders.js';
import { Refunder } from '../src/server/refunds.js';
import { Worker } from '../src/server/worker.js';
import { parsePaymentUri } from '../src/shared/zip321.js';

const PORT = Number(process.env.PORT ?? 3100);

const payments = [];
// Blocks are simulated too: one every 15 seconds, with whatever was sent before it.
let block = 1_000_000;
setInterval(() => {
  block += 1;
  for (const payment of payments) {
    if (payment.confirmations === 0) Object.assign(payment, { confirmations: 1, block });
  }
}, 15_000);
const wallet = {
  async newAddress() {
    // Nobody owns it, but its checksum is right, as the page checks it.
    return encodeUnifiedAddress('utest', [{ typecode: 3, bytes: crypto.getRandomValues(new Uint8Array(43)) }]);
  },
  async receivedSince() {
    return { payments, cursor: null };
  },
};

const client = {
  async complete({ messages }) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const lines = messages[1].content.split('\n').slice(1, -1).filter((line) => line.length > 15);
    if (lines.length === 0) lines.push(messages[1].content.split('\n').slice(1, -1).join(' '));
    const finding = (severity, quote) => ({
      severity,
      quote: quote.slice(0, 200),
      problem: 'SIMULATED: no AI was asked. This text only fills the page.',
      suggestion: 'SIMULATED: a suggested change would be here.',
    });
    return {
      model: 'simulated',
      chargedCents: 0,
      text: JSON.stringify({
        is_contract: true,
        document_type: 'SIMULATED',
        summary: 'SIMULATED: run `npm start` for a real review.',
        findings: ['high', 'medium', 'low'].map((level, i) => finding(level, lines[i % lines.length])),
        missing: ['SIMULATED: a missing protection would be here.'],
      }),
    };
  },
};

// DEV_DATA keeps orders across restarts, to try what a restart does to an open order.
const store = new OrderStore(process.env.DEV_DATA || mkdtempSync(join(tmpdir(), 'sybyr-dev-')));
const worker = new Worker({ store, wallet, client, minConfirmations: 1 });
const price = {
  quote: async () => ({ tenge: 500, zatoshis: 157_000n, tengePerZec: 319_000, usdPerZec: 686 }),
};

const refunder = new Refunder({
  store,
  network: 'test',
  perDay: 100,
  pay: async () => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return 'SIMULATED';
  },
});

const transit = new TransitKeys();
const onRestore = (id) => worker.rescan(id);
createApp({ store, refunder, wallet, price, network: 'test', simulated: true, folders, block: () => block, transit, onRestore }).listen(PORT, '127.0.0.1', () => {
  console.log(`SIMULATED wallet and AI. The page is at http://localhost:${PORT}`);
  console.log('To pay, paste a payment link here and press Enter.');
});

createInterface({ input: process.stdin }).on('line', (line) => {
  try {
    const id = `simulated-${payments.length}`;
    payments.push({ id, txid: id, confirmations: 0, ...parsePaymentUri(line.trim(), 'test') });
    console.log('Simulated payment sent, it is confirmed with the next simulated block');
  } catch (error) {
    console.log(`Not accepted: ${error.message}`);
  }
});

setInterval(() => {
  transit.prune();
  worker.poll();
}, 1_000);
