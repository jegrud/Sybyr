// The wallet that sends: demo payments for our example, and refunds. On the
// public demo it is a small testnet wallet, apart from the one that earns.
//
// A wallet that can spend needs about 370 MB once it has made a proof, more
// than half of a free host. So it runs only while it is needed: started for a
// payment, asked to send, and stopped a little later.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

import { formatZec } from '../shared/zip321.js';
import { ZecdClient } from './zecd.js';

// Generous, for hosts that give us a tenth of a processor.
const START_MS = 5 * 60_000;
const SEND_MS = 5 * 60_000;
// Stays up for this long after a payment, in case another one follows.
const REST_MS = 60_000;
// Not enough money, or refused by the network. After any other failure the
// payment may still have gone out, for example if the answer got lost.
const NOT_SENT = new Set([-6, -26]);

async function until(check, limitMs, what) {
  for (const end = Date.now() + limitMs; Date.now() < end; await sleep(500)) {
    const value = await check().catch(() => null);
    if (value) return value;
  }
  throw Object.assign(new Error(`The wallet took too long: ${what}`), { code: 'demo_wallet_slow' });
}

export class PayerWallet {
  #command;
  #client;
  #process = null;
  #users = 0;
  #restTimer = null;
  #restMs;
  #network;
  #queue = Promise.resolve();

  // `command` starts the wallet in the foreground, e.g. ['scripts/wallet.sh', 'run', 'customer'].
  // Without a command the wallet is expected to run already.
  constructor({ command = null, url, user, password, network = 'test', restMs = REST_MS }) {
    this.#command = command;
    this.#network = network;
    this.#restMs = restMs;
    this.#client = new ZecdClient({ url, user, password });
  }

  async #start() {
    if (!this.#command) return;
    // A wallet that is shutting down still holds its database.
    if (this.#process?.killed) await once(this.#process, 'exit');
    if (this.#process) return;
    const [program, ...args] = this.#command;
    // The wallet has no use for our other secrets.
    const { OVERPAY_TOKEN, TICKET_SECRET, BACKUP_AI_KEY, ...env } = process.env;
    const child = spawn(program, args, { stdio: 'ignore', env });
    const gone = () => {
      if (this.#process === child) this.#process = null;
    };
    child.once('error', gone);
    child.once('exit', gone);
    this.#process = child;
  }

  async #getReady() {
    await this.#start();
    await until(() => this.#client.isSynced(), START_MS, 'start');
    if ((await this.#client.status()).network !== this.#network) {
      throw Object.assign(new Error('The wallet is on another network'), { code: 'wrong_network' });
    }
  }

  // Runs `work` with the wallet up. The wallet stops a while after the last
  // piece of work, never during one.
  async #use(work) {
    clearTimeout(this.#restTimer);
    this.#users += 1;
    try {
      await this.#getReady().catch((error) => {
        throw Object.assign(error, { notSent: true });
      });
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

  // Pays { address, zatoshis, memo }, one or several in one transaction, and
  // resolves to its id. One transaction at a time, because all of them spend the
  // same coins. `notSent` on an error: nothing left the wallet.
  pay(...payments) {
    const sent = this.#queue.then(() => this.#use(() => this.#send(payments)));
    this.#queue = sent.catch(() => {});
    return sent;
  }

  async #send(payments) {
    const recipients = payments.map(({ address, zatoshis, memo }) => ({
      address,
      amount: Number(formatZec(zatoshis)),
      memo: Buffer.from(memo).toString('hex'),
    }));
    const operation = await this.#client.call('z_sendmany', 'ANY_ORCHARD', recipients, 1, null, 'FullPrivacy').catch((failure) => {
      // The wallet answered with a refusal, so it did not even start.
      throw Object.assign(failure, { notSent: failure.code !== null && failure.name === 'ZecdError' });
    });
    const finished = async () => {
      const [status] = await this.#client.call('z_getoperationstatus', [operation]);
      return ['success', 'failed'].includes(status?.status) && status;
    };
    const { status, error, result } = await until(finished, SEND_MS, 'sending');
    if (status === 'failed') {
      const code = error?.code === -6 ? 'demo_wallet_empty' : 'demo_failed';
      throw Object.assign(new Error('The payment failed'), { code, notSent: NOT_SENT.has(error?.code) });
    }
    return result.txid;
  }
}
