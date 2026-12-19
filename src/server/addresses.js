// One fresh address for every order.
//
// `prepared` are addresses made from the viewing key before the wallet started
// (`scripts/wallet.sh addresses shop`). The wallet recognises payments to them
// like to its own, and they are there while it still reads the chain.

import { isShieldedAddress } from '../shared/zip321.js';

export class AddressBook {
  #wallet;
  #prepared;
  #first = null;

  constructor({ wallet, network, prepared = [] }) {
    this.#wallet = wallet;
    this.#prepared = [...new Set(prepared.map((line) => line.trim()))].filter((line) => isShieldedAddress(line, network));
  }

  async newAddress() {
    const address = this.#prepared.shift();
    if (address) return address;
    // A wallet rebuilt from its viewing key hands out the same first address
    // every time. Nobody gets it, or two customers would share one.
    this.#first ??= this.#wallet.newAddress();
    await this.#first.catch((error) => {
      this.#first = null;
      throw error;
    });
    return this.#wallet.newAddress();
  }
}
