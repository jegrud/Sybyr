// The small testnet wallet behind the demo payment.
//
// A wallet that can spend needs about 370 MB once it has made a proof, more
// than half of a free host. So it runs only while it is needed: started for a
// payment, asked to send, and stopped a little later.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

import { formatZec } from '../shared/zip321.js';
import { ZecdClient } from './zecd.js';

const START_MS = 90_000;
const SEND_MS = 180_000;
// Stays up for this long after a payment, in case another one follows.
const REST_MS = 60_000;

async function until(check, limitMs, what) {
  for (const end = Date.now() + limitMs; Date.now() < end; await sleep(500)) {
    const value = await check().catch(() => null);
    if (value) return value;
  }
  throw Object.assign(new Error(`The demo wallet took too long: ${what}`), { code: 'demo_wallet_slow' });
}

export class PayerWallet {
  #command;
  #client;
  #process = null;
  #users = 0;
  #restTimer = null;
  #restMs;

  // `command` starts the wallet in the foreground, e.g. ['scripts/wallet.sh', 'run', 'customer'].
  // Without a command the wallet is expected to run already.
  constructor({ command = null, url, user, password, restMs = REST_MS }) {
    this.#command = command;
    this.#restMs = restMs;
    this.#client = new ZecdClient({ url, user, password });
  }

  async #start() {
    if (!this.#command) return;
    // A wallet that is shutting down still holds its database.
    if (this.#process?.killed) await once(this.#process, 'exit');
    if (this.#process) return;
    const [program, ...args] = this.#command;
    const child = spawn(program, args, { stdio: 'ignore' });
    const gone = () => {
      if (this.#process === child) this.#process = null;
    };
    child.once('error', gone);
    child.once('exit', gone);
    this.#process = child;
  }

  // Runs `work` with the wallet up. The wallet stops a while after the last
  // piece of work, never during one.
  async #use(work) {
    clearTimeout(this.#restTimer);
    this.#users += 1;
    try {
      await this.#start();
      await until(() => this.#client.isSynced(), START_MS, 'start');
      return await work();
    } finally {
      this.#users -= 1;
      if (this.#users === 0) {
        this.#restTimer = setTimeout(() => this.#process?.kill('SIGTERM'), this.#restMs);
        this.#restTimer.unref();
      }
    }
  }

  // Catches up with the chain ahead of time, so the first payment is quicker.
  async warmUp() {
    await this.#use(() => {}).catch(() => {});
  }

  // Resolves to the transaction id.
  async pay({ address, zatoshis, memo }) {
    return this.#use(async () => {
      if ((await this.#client.status()).network !== 'test') throw new Error('The demo wallet must be on testnet');
      const recipient = {
        address,
        amount: Number(formatZec(zatoshis)),
        memo: Buffer.from(memo).toString('hex'),
      };
      const operation = await this.#client.call('z_sendmany', 'ANY_ORCHARD', [recipient], 1, null, 'FullPrivacy');
      const finished = async () => {
        const [status] = await this.#client.call('z_getoperationstatus', [operation]);
        return ['success', 'failed'].includes(status?.status) && status;
      };
      const { status, error, result } = await until(finished, SEND_MS, 'sending');
      if (status === 'failed') {
        const code = error?.code === -6 ? 'demo_wallet_empty' : 'demo_failed';
        throw Object.assign(new Error('The demo payment failed'), { code });
      }
      return result.txid;
    });
  }
}
