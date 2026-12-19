// Price in tenge, charged in ZEC at the current rate.

import { ZATOSHIS_PER_ZEC } from '../shared/zip321.js';

const RATE_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=kzt,usd';
const FRESH_MS = 5 * 60 * 1000;
// If the rate service is down, an older rate is used for this long at most.
const USABLE_MS = 60 * 60 * 1000;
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

  constructor({ tenge, fetch = globalThis.fetch, now = Date.now }) {
    this.#tenge = tenge;
    this.#fetch = fetch;
    this.#now = now;
  }

  async #refresh() {
    const response = await this.#fetch(RATE_URL, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Rate service answered HTTP ${response.status}`);
    const { zcash } = await response.json();
    if (!(zcash?.kzt > 0 && zcash?.usd > 0)) throw new Error('Rate service sent no ZEC rate');
    this.#rate = { kzt: zcash.kzt, usd: zcash.usd, at: this.#now() };
  }

  // Throws when no rate from the last hour is known.
  async quote() {
    const age = () => (this.#rate ? this.#now() - this.#rate.at : Infinity);
    if (age() > FRESH_MS) {
      try {
        await this.#refresh();
      } catch (error) {
        if (age() > USABLE_MS) throw error;
      }
    }
    const { kzt, usd } = this.#rate;
    return {
      tenge: this.#tenge,
      zatoshis: tengeToZatoshis(this.#tenge, kzt),
      tengePerZec: kzt,
      usdPerZec: usd,
    };
  }
}
