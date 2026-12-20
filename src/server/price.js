// Price in tenge, charged in ZEC at the current rate.

import { ZATOSHIS_PER_ZEC } from '../shared/zip321.js';

const COINGECKO = 'https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=kzt,usd';
const KRAKEN = 'https://api.kraken.com/0/public/Ticker?pair=ZECUSD';
const DOLLAR = 'https://open.er-api.com/v6/latest/USD';

// Asked in this order. Free services refuse addresses that send too much, and
// on shared hosting that can be somebody else's fault, so there are two ways.
const SOURCES = [
  async (get) => (await get(COINGECKO)).zcash,
  async (get) => {
    const [kraken, dollar] = await Promise.all([get(KRAKEN), get(DOLLAR)]);
    const usd = Number(Object.values(kraken.result)[0].c[0]);
    return { usd, kzt: usd * dollar.rates.KZT };
  },
];
const FRESH_MS = 5 * 60 * 1000;
// If the rate service is down, an older rate is used for this long at most.
const USABLE_MS = 60 * 60 * 1000;
// About the rate of December 2026. Good enough for test coins, which are worth
// nothing: there a refused order would be worse than an inexact amount.
export const TESTNET_ESTIMATE = { kzt: 320_000, usd: 690 };
// After a failure the rate services are left alone for this long.
const REST_MS = 30 * 1000;
const ROUND_TO = 1_000n;

// Rounded up to 0.00001 ZEC, so the amount is short enough to type by hand.
export function tengeToZatoshis(tenge, tengePerZec) {
  const exact = BigInt(Math.ceil((tenge / tengePerZec) * Number(ZATOSHIS_PER_ZEC)));
  return ((exact + ROUND_TO - 1n) / ROUND_TO) * ROUND_TO;
}

export class PriceFeed {
  #tenge;
  #fetch;
  #now;
  #rate = null;
  #refreshing = null;
  #estimate;
  #failure = null;

  // `estimate` is used when no fresh rate can be had. Never for real money.
  constructor({ tenge, estimate = null, fetch = globalThis.fetch, now = Date.now }) {
    this.#tenge = tenge;
    this.#estimate = estimate;
    this.#fetch = fetch;
    this.#now = now;
  }

  async #get(url) {
    const response = await this.#fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Rate service answered HTTP ${response.status}`);
    return response.json();
  }

  async #refresh() {
    let failure;
    for (const source of SOURCES) {
      try {
        const { kzt, usd } = await source((url) => this.#get(url));
        if (!(kzt > 0 && usd > 0)) throw new Error('Rate service sent no ZEC rate');
        this.#rate = { kzt, usd, at: this.#now() };
        return;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  // Throws when no rate from the last hour is known and there is no estimate.
  async quote() {
    let estimated = false;
    const age = () => (this.#rate ? this.#now() - this.#rate.at : Infinity);
    if (age() > FRESH_MS) {
      try {
        if (this.#failure && this.#now() - this.#failure.at < REST_MS) throw this.#failure.error;
        // One refresh at a time so simultaneous visitors do not trigger rate limits.
        this.#refreshing ??= this.#refresh().finally(() => {
          this.#refreshing = null;
        });
        await this.#refreshing;
        this.#failure = null;
      } catch (error) {
        if (this.#failure?.error !== error) this.#failure = { error, at: this.#now() };
        if (age() > USABLE_MS) {
          if (!this.#estimate) throw error;
          estimated = true;
        }
      }
    }
    const { kzt, usd } = this.#rate ?? this.#estimate;
    return {
      estimated,
      tenge: this.#tenge,
      zatoshis: tengeToZatoshis(this.#tenge, kzt),
      tengePerZec: kzt,
      usdPerZec: usd,
    };
  }
}
