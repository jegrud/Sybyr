// Starts Sybyr: `npm start`. Settings come from .env, see .env.example.

import { createApp } from './app.js';
import { OrderStore } from './orders.js';
import { OverpayClient } from './overpay.js';
import { PriceFeed } from './price.js';
import { Worker } from './worker.js';
import { ZecdClient } from './zecd.js';

const { env } = process;
const PORT = Number(env.PORT ?? 3000);
const HOST = env.HOST ?? '127.0.0.1';
const POLL_MS = 2_000;

const wallet = new ZecdClient({
  url: env.ZECD_URL,
  user: env.ZECD_USER,
  password: env.ZECD_PASSWORD,
});
const { network } = await wallet.status();
if (network === 'main' && env.ALLOW_MAINNET !== 'yes') {
  throw new Error('The wallet is on mainnet. Set ALLOW_MAINNET=yes to accept real ZEC.');
}

const store = new OrderStore(env.DATA_DIR ?? 'data');
const worker = new Worker({
  store,
  wallet,
  client: new OverpayClient({ token: env.OVERPAY_TOKEN?.trim() }),
  minConfirmations: Number(env.MIN_CONFIRMATIONS ?? 1),
});

const app = createApp({
  store,
  wallet,
  network,
  price: new PriceFeed({ tenge: Number(env.PRICE_KZT ?? 500) }),
  folders: {
    '/': new URL('../../public/', import.meta.url),
    '/shared/': new URL('../shared/', import.meta.url),
    '/samples/': new URL('../../samples/', import.meta.url),
    '/vendor/': new URL('../../node_modules/qrcode-generator/dist/', import.meta.url),
  },
});
app.listen(PORT, HOST, () => console.log(`Sybyr (${network}net) is at http://${HOST}:${PORT}`));

let walletDown = false;
for (;;) {
  try {
    await worker.poll();
    if (walletDown) console.log('Wallet is back');
    walletDown = false;
  } catch (error) {
    if (!walletDown) console.error(`Wallet not available, retrying: ${error.message}`);
    walletDown = true;
  }
  store.removeExpired();
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}
