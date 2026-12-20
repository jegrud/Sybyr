# Memory keys: one memo is not enough for an old contract

The memo `SYBYR1 <order key>` stays in our wallet for ever. Before this change, a thief who later stole the wallet's viewing key (UFVK) and also held an old copy of our disk, or a recording of the browser's upload, could open old contracts with the memo alone. Now both of those also need a key that lived only in the server's memory and is gone.

## How it works

The inner layer is unchanged: `document = seal(orderKey, 'document', text)`, the memo, the answer and recovery of a finished review from the memo alone. Two layers are added around the document.

1. **The road** ([src/shared/transit.js](../src/shared/transit.js), WebCrypto only). The server keeps an ECDH P-256 pair in memory, private half `extractable: false`, a new pair every hour, the previous one accepted one more hour and then dropped ([src/server/memory-keys.js](../src/server/memory-keys.js)). `/api/info` gives `transitKey: { id, publicKey }`. Right before sending, the browser makes a one-time pair, derives an AES-256-GCM key with HKDF-SHA-256 over the shared secret (info: order id, server key id, both public keys) and encrypts the document again. The one-time private key is never stored. `POST /api/orders` carries `wrapped: { keyId, clientKey, sealed }` instead of `document`. The old form without this layer is refused (`422 old_page`), and the page never sends it: when `/api/info` fails or comes without the key, it waits and asks again. An unknown `keyId` gets `409 transit_key_expired`, and the page fetches a fresh key and sends again by itself.
2. **The disk** ([src/server/orders.js](../src/server/orders.js)). The server takes the road layer off in memory, checks the size and the ticket signature against the inner document, and writes it under a random AES-256-GCM key of that order, kept only in a `Map`. The key is forgotten with the document: review done, order failed, erased, refunded or expired. While a refund is being sent the document stays, so that a customer whose refund could not leave the wallet may still pay the rest.

```
browser                        road (recordable)                    server memory          disk
inner = seal(orderKey, text)
one-time ECDH pair ─┐
server hour key ────┴─► HKDF ─► AES-GCM(inner) ──wrapped──► hour key opens it ─► inner ─► AES-GCM(order key in Map)
                                                             ticket/size on inner         record keeps sha256(inner)
memo = SYBYR1 orderKey ────────── shielded payment ──────► orderKey ─► open inner ─► AI ─► answer = seal(orderKey)
                                                             forget order key, erase file
```

**Restarts.** Memory keys die with the process. A stored order then waits instead of being called unreadable: `GET` shows `needsDocument: true`, and the open tab sends the same inner document again (`POST /api/orders/:id/document`, wrapped for the new hour key). The server compares its SHA-256 with the record and wants the erase password or our ticket. A paid order nobody sends a document for becomes `delayed`, and the usual refund rule applies after 10 minutes, where refunds are on. A server whose wallet only watches cannot refund: there such a payment has to be sorted out by hand. Opened by its memo, the order says plainly that the contract is gone. On a host that wipes its disk, the old ticket path brings the order back, in either form; the ticket signs the inner document, so tickets do not depend on the road layer.

**Honesty on the page.** "See what was sent" shows the outer layer as it went out. Its checks: a random key fails and your key opens the inner layer kept in the tab, one flipped bit fails, and your key alone does not open the request as sent. "Try to cheat us" has a new attack: open a recorded upload with the memo key alone.

## What is checked, and where

| Claim | Test |
|---|---|
| Ordinary path, memo recovery in another browser | `test/memory-keys.test.js` (1) |
| After the review: memo + disk copy + recorded upload do not open it; a replay does not bring back an erased order | `test/memory-keys.test.js` (2) |
| Key changes between `/api/info` and the upload: the page sends again by itself | `test/page.test.js`: `the page wraps the upload for the server key, sends again after a key change, and brings the document back after a restart`; server side in `memory-keys.test.js` (3) |
| Restart before payment, after payment, during the AI call, with and without the tab | `memory-keys.test.js` (4), `failures.test.js` (6), `server.test.js` |
| Wiped disk with the ticket | `memory-keys.test.js` (5) |
| Foreign document, foreign order id, flipped bits, garbage client keys, oversized documents | `memory-keys.test.js` (6) |
| Old request form refused, documents stored by the old version | `hard-attacks.test.js`, `memory-keys.test.js` (7) |
| A slow wallet after a restart does not wipe the sum to refund, unauthorised requests cannot use up browser keys, the permission for the backup AI is signed | `hard-attacks.test.js` |
| A failed order, or a refund once it is sent or uncertain, loses its document and memory key at once; money still goes back | `memory-keys.test.js`, `refunds.test.js` |
| Replays, two sends at once, an erase during the AI call, nonsense in every field, nothing secret in the log, memory with thousands of orders | `test/memory-keys-attacks.test.js` |
| Demo payment of our example; the memo attack in "Try to cheat us" | `memory-keys.test.js` (8), `cheat.test.js`, `npm run check:site` against `npm run dev` |

## What this does not protect

- **The server sees the text after payment.** The AI has to read it. Hiding personal data in the browser is what protects the customer there.
- **A server taken over while it runs sees the keys in memory**: the hour keys, the document keys of unfinished orders, and order keys while it works. Copying memory is not stopping it.
- **The answer still opens with the memo alone** for as long as it is stored (24 hours after it is ready), and in the customer's own browser and copies. Only the contract is closed off.
- **A recording plus the memo still works while the hour key lives**, up to two hours, for a thief who also has the server's memory. Played back to the server, the recording is refused: each browser key is accepted once per server key (`409 replayed`).
- **A host that serves a changed page can serve a changed key** too, or skip the layer. The page and the key come from the same server; nothing here helps against that.
- Unfinished orders lose their document on every restart and need the tab, or the money goes back. That is the price of keys that never touch the disk.

This is one more layer that narrows one kind of theft, not perfect protection.
