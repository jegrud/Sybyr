// Client for zecd, the Zcash wallet server (https://zecd.org).
// It speaks Bitcoin Core's JSON-RPC. Amounts arrive as JSON numbers with up to
// 8 decimals and are turned into integer zatoshis right here.

import { formatZec, ZATOSHIS_PER_ZEC } from '../shared/zip321.js';

export class ZecdError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = 'ZecdError';
    this.code = code;
  }
}

// Amounts stay far below 2^53 zatoshis, so rounding a double is exact.
export function toZatoshis(amount) {
  return BigInt(Math.round(Number(amount) * Number(ZATOSHIS_PER_ZEC)));
}

export class ZecdClient {
  #url;
  #authorization;
  #fetch;

  constructor({ url, user, password, fetch = globalThis.fetch }) {
    if (!url || !user || !password) {
      throw new ZecdError('ZECD_URL, ZECD_USER and ZECD_PASSWORD must be set');
    }
    this.#url = url;
    this.#authorization = `Basic ${btoa(`${user}:${password}`)}`;
    this.#fetch = fetch;
  }

  async call(method, ...params) {
    const response = await this.#fetch(this.#url, {
      method: 'POST',
      headers: { Authorization: this.#authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '1.0', id: 'sybyr', method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    // Errors come back as HTTP 500 with a JSON body, as in Bitcoin Core.
    const payload = await response.json().catch(() => null);
    if (payload?.error) throw new ZecdError(payload.error.message, payload.error.code);
    if (!response.ok || !payload) throw new ZecdError(`zecd answered HTTP ${response.status}`);
    return payload.result;
  }

  // 'main' or 'test', plus how far the wallet has scanned.
  async status() {
    const info = await this.call('getblockchaininfo');
    return { network: info.chain, blocks: info.blocks, headers: info.headers };
  }

  async isSynced() {
    const { blocks, headers } = await this.status();
    return blocks > 0 && blocks >= headers;
  }

  // False for a wallet that holds only a viewing key.
  async canSpend() {
    return (await this.call('getwalletinfo')).private_keys_enabled === true;
  }

  // What the wallet can send right now.
  async balance() {
    return toZatoshis(await this.call('getbalance'));
  }

  // Returns the transaction id. An error does not prove that nothing was sent.
  async send(address, zatoshis) {
    return this.call('sendtoaddress', address, formatZec(zatoshis));
  }

  // Our payments to one address, newest last. `time` is in milliseconds.
  async sentTo(address) {
    const entries = await this.call('listtransactions', '*', 1_000);
    return entries
      .filter((entry) => entry.category === 'send' && entry.address === address)
      .map((entry) => ({
        txid: entry.txid,
        zatoshis: -toZatoshis(entry.amount),
        confirmations: entry.confirmations,
        abandoned: entry.abandoned === true,
        time: entry.time * 1_000,
      }));
  }

  // A fresh shielded address. All of them pay into the same wallet, but nobody
  // looking at two of them can tell that.
  async newAddress() {
    const { address } = await this.call('z_getaddressforaccount', 0);
    return address;
  }

  // 'all': nothing is left to do. 'blocks': every block is read, and the wallet
  // may still be fetching memos. null: it is behind.
  async #hasScanned() {
    const { scanning } = await this.call('getwalletinfo');
    if (scanning === false) return 'all';
    return scanning?.progress === 1 && (await this.isSynced()) ? 'blocks' : null;
  }

  // Received outputs since `cursor`, mempool included. Entries repeat until
  // they are `depth` blocks deep, so callers must handle each output once.
  //
  // After a start the wallet lists old payments before it has fetched their
  // memos. The cursor stays where it was until the wallet has caught up, or such
  // a payment would be passed over and never reported again.
  async receivedSince(cursor, depth) {
    const scanned = await this.#hasScanned();
    const { transactions, lastblock } = await this.call('listsinceblock', cursor ?? '', depth);
    const payments = transactions
      .filter((entry) => entry.category === 'receive')
      .map((entry) => ({
        id: `${entry.txid}:${entry.vout}`,
        txid: entry.txid,
        address: entry.address,
        zatoshis: toZatoshis(entry.amount),
        confirmations: entry.confirmations,
        memo: entry.memoStr ?? null,
        block: entry.blockheight ?? null,
      }));
    // Until the next block comes, a wallet may call itself busy although it has
    // everything. What counts is that no memo is missing from the list.
    const caughtUp = scanned === 'all' || (scanned === 'blocks' && payments.every(({ memo }) => memo !== null));
    return { payments, cursor: caughtUp ? lastblock : cursor, caughtUp };
  }
}
