// The service pays for its own AI: when Overpay credits run low, part of the
// ZEC it earned goes to the account's Overpay allowance address.
// https://overpay.com/docs/guides/self-funding-agent
//
// This is the only code that spends money on its own, so it is built to do too
// little rather than too much:
//   - off unless TOPUP=on, and only simulated on testnet, where scripts/try-topup.js
//     rehearses it with test coins and another wallet in the place of Overpay;
//   - fixed amount, daily limit, pause between top-ups, reserve in the wallet;
//   - the intention is on disk before the payment leaves. Until the wallet
//     history says what became of it, nothing else is sent.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { isPayableAddress, parseZec, ZATOSHIS_PER_ZEC } from '../shared/zip321.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Credits appear a few confirmations after the payment. Waiting this long
// keeps a late credit from looking like an empty balance.
const PAUSE = 60 * MINUTE;
// A payment missing from the wallet history for this long was never made.
const LOST_AFTER = 15 * MINUTE;
// Clocks of the wallet and this computer may differ a little.
const CLOCK_SKEW = 2 * MINUTE;
// Left for the network fee, which is far below this.
const FEE_MARGIN = 100_000n;

export function readSettings(env) {
  const cents = (name, fallback) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be whole US cents`);
    return value;
  };
  const switchValue = env.TOPUP ?? 'off';
  if (!['on', 'off'].includes(switchValue)) throw new Error('TOPUP must be on or off');
  const settings = {
    enabled: switchValue === 'on',
    belowCents: cents('TOPUP_BELOW_CENTS', 300),
    amountCents: cents('TOPUP_CENTS', 200),
    dailyCents: cents('TOPUP_DAILY_CENTS', 400),
    reserveZatoshis: parseZec(env.TOPUP_RESERVE_ZEC ?? '0.005'),
  };
  if (settings.amountCents > settings.dailyCents) {
    throw new Error('TOPUP_CENTS must not be more than TOPUP_DAILY_CENTS');
  }
  return settings;
}

// Decides about the next top-up from plain values. Returns the reason not to
// send, or null when a top-up is due.
export function reasonToWait({ settings, creditCents, topUps, now }) {
  if (creditCents >= settings.belowCents) return 'enough_credits';
  const counted = topUps.filter((topUp) => topUp.state !== 'failed');
  if (counted.some((topUp) => now - topUp.createdAt < PAUSE)) return 'paused';
  const today = counted
    .filter((topUp) => now - topUp.createdAt < DAY)
    .reduce((sum, topUp) => sum + topUp.cents, 0);
  if (today + settings.amountCents > settings.dailyCents) return 'daily_limit';
  return null;
}

const CREDITS_MS = 10 * 60_000;

export class Treasury {
  #isAddress;
  #file;
  #settings;
  #network;
  #rehearsal;
  #wallet;
  #overpay;
  #price;
  #now;
  #log;
  #state = { address: null, topUps: [] };
  #creditCents = null;
  #creditsReadAt = -Infinity;
  #lastReason = null;

  constructor({ directory, settings, network, wallet, overpay, price, rehearsal = false, now = Date.now, log = console.log, isAddress = isPayableAddress }) {
    this.#isAddress = isAddress;
    if (rehearsal && network !== 'test') throw new Error('A rehearsal is for testnet only');
    this.#file = join(directory, 'treasury.json');
    this.#settings = settings;
    this.#network = network;
    this.#rehearsal = rehearsal;
    this.#wallet = wallet;
    this.#overpay = overpay;
    this.#price = price;
    this.#now = now;
    this.#log = log;
    try {
      this.#state = JSON.parse(readFileSync(this.#file, 'utf8'));
    } catch (error) {
      // An unreadable file must stop us: it may hold an unsettled payment.
      if (error.code !== 'ENOENT') throw error;
    }
  }

  #save(changes) {
    const next = { ...this.#state, ...changes };
    writeFileSync(`${this.#file}.tmp`, JSON.stringify(next), { mode: 0o600 });
    renameSync(`${this.#file}.tmp`, this.#file);
    this.#state = next;
  }

  #change(topUp, changes) {
    this.#save({
      topUps: this.#state.topUps.map((other) => (other.id === topUp.id ? { ...other, ...changes } : other)),
    });
  }

  get summary() {
    const done = this.#state.topUps.filter((topUp) => ['sent', 'simulated'].includes(topUp.state));
    return {
      enabled: this.#settings.enabled,
      simulated: this.#network !== 'main' && !this.#rehearsal,
      creditCents: this.#creditCents,
      topUps: done.length,
      toppedUpCents: done.reduce((sum, topUp) => sum + topUp.cents, 0),
    };
  }

  // One step. Returns what happened, mostly for tests and the log.
  async tick() {
    if (!this.#settings.enabled) {
      await this.#readCredits();
      return 'off';
    }
    const outcome = await this.#step();
    if (outcome !== this.#lastReason) this.#log(`Top-up: ${outcome}`);
    this.#lastReason = outcome;
    return outcome;
  }

  // Nothing is sent, but the page can still say what the AI has left to live on.
  async #readCredits() {
    if (this.#now() - this.#creditsReadAt < CREDITS_MS) return;
    this.#creditsReadAt = this.#now();
    // An old number would be a claim we cannot back, so a failure shows none.
    this.#creditCents = await this.#overpay.balanceCents().catch(() => null);
  }

  async #step() {
    const open = this.#state.topUps.find((topUp) => topUp.state === 'sending');
    if (open) return this.#settle(open);

    const { address, balanceCents } = await this.#overpay.allowance();
    this.#creditCents = balanceCents;
    if (!this.#addressIsTrusted(address)) return 'address_refused';

    const now = this.#now();
    const reason = reasonToWait({
      settings: this.#settings,
      creditCents: balanceCents,
      topUps: this.#state.topUps,
      now,
    });
    if (reason) return reason;

    const { usdPerZec } = await this.#price.quote();
    const { amountCents: cents, reserveZatoshis } = this.#settings;
    const zatoshis = BigInt(Math.floor((cents / 100 / usdPerZec) * Number(ZATOSHIS_PER_ZEC)));
    if ((await this.#wallet.balance()) < zatoshis + reserveZatoshis + FEE_MARGIN) return 'reserve';

    const simulated = this.#network !== 'main' && !this.#rehearsal;
    const topUp = {
      id: crypto.randomUUID(),
      createdAt: now,
      cents,
      zatoshis: String(zatoshis),
      state: simulated ? 'simulated' : 'sending',
    };
    this.#save({ topUps: [...this.#state.topUps, topUp] });
    if (simulated) return 'simulated';

    try {
      this.#change(topUp, { txid: await this.#wallet.send(address, zatoshis) });
    } catch (error) {
      // Even a refused payment can be rebroadcast by the wallet later, so any
      // error only means "unclear". The history decides.
      this.#log(`Top-up: the wallet reported an error: ${error.code ?? error.name}`);
    }
    return 'sending';
  }

  async #settle(topUp) {
    const age = this.#now() - topUp.createdAt;
    const history = await this.#wallet.sentTo(this.#state.address);
    const payment = history.find((sent) =>
      topUp.txid
        ? sent.txid === topUp.txid
        : sent.zatoshis === BigInt(topUp.zatoshis) &&
          sent.time >= topUp.createdAt - CLOCK_SKEW &&
          !this.#state.topUps.some((other) => other.id !== topUp.id && other.txid === sent.txid),
    );
    if (payment?.confirmations > 0) {
      this.#change(topUp, { state: 'sent', txid: payment.txid });
      return 'sent';
    }
    // A wallet that is still catching up may not show the payment yet.
    const lost = !payment && age > LOST_AFTER && (await this.#wallet.isSynced());
    if (payment?.abandoned || lost) {
      this.#change(topUp, { state: 'failed' });
      return 'failed';
    }
    return 'sending';
  }

  // The address is fixed for the life of the account. If it ever changes, the
  // answer may not come from Overpay, so nothing is sent until a person looks.
  #addressIsTrusted(address) {
    if (!this.#isAddress(address, this.#rehearsal ? 'test' : 'main')) return false;
    if (this.#state.address === null) this.#save({ address });
    return this.#state.address === address;
  }
}
