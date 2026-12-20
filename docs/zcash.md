# Zcash integration in detail

The short version is in [the README](../README.md#3-zcash-integration). This page has the protocol, refunds, how a wiped server recovers, and who can see what.

## Why Zcash

A card payment would connect the question to a person, and the privacy of everything else would be pointless. Zcash does two jobs here that a transparent chain cannot do:

- **Payment without identity.** No account, email or card. Amount, addresses and memo are encrypted on chain when you pay from a shielded balance. From a transparent one, your address and the amount are public, so the page asks you to shield the coins first.
- **Delivery of the key.** The memo is a private channel from the customer to the service. Before the payment the decryption key exists only in the customer's browser, and the payment itself delivers it, so "paid" and "allowed to read" are the same event. There is no login and no password database. The memo is a bearer key: whoever can read your wallet history can open the review for as long as it is kept.

The memo stays in our wallet for ever, so two layers with keys that live only in server memory are added around the blob: one for the road from the browser, one for the file on disk. A viewing key that leaks later, together with an old copy of the disk or a recording of the upload, no longer opens a contract that was reviewed. The answer still opens with the memo while it is stored. Details and limits: [memory-keys.md](memory-keys.md).

Encryption does not protect the text from our server after the payment, because the AI has to read it. That is the job of hiding personal data first. Encryption protects orders nobody paid for, the stored files, and the answer.

```
 browser                                server                        Zcash
 ───────                                ──────                        ─────
 hide personal data; key = 32 random bytes; id = HKDF(key)
 blob = AES-256-GCM(key, text)
 wrap = blob, sealed again for the      take the wrap off in memory,
 server's hour key ───id, wrap──▶       store the blob under a key kept only in memory
                               ◀──address, price──
 memo = "SYBYR1 " + key ─────────────────────────── shielded payment ──▶
                                        memo ◀───── zecd, our wallet ────
                                        key → open the blob in memory
                                        ask the AI through Overpay
                               ◀──answer, encrypted with the key──
 decrypt, restore hidden data           erase the blob and its memory key
```

## What we use

| Tool | For |
| --- | --- |
| [zecd](https://zecd.org) 0.11.0-rc1 | Wallet server, watch-only through a unified full viewing key: one address per order (`z_getaddressforaccount`, or prepared with `derive-address` before the wallet starts), incoming payments with memos (`listsinceblock`) |
| [ZIP 321](https://zips.z.cash/zip-0321) | Payment link and QR code with amount and memo |
| [ZIP 302](https://zips.z.cash/zip-0302) | Text memo, one line of 50 ASCII characters. Wallets pass such memos on unchanged, according to the [Applied Zcash survey](https://appliedzcash.com/patterns/wallet-native-orders/) |
| zec.rocks light server | Chain data for zecd, so no full node is needed |
| [Overpay](https://overpay.com/docs/services/inference) inference API | The AI model, paid per call from prepaid credits. Claude Sonnet first; Claude Haiku or GPT Luna only when it cannot be reached. The page names the model that answered |

**The server cannot spend the money it earns.** It runs on a copy of the merchant wallet made from the viewing key only: it can create addresses, see payments and read memos, and every attempt to send is refused by zecd. Whoever breaks into the server does not get the funds, and the seed phrase of the merchant can live on another computer. Only [automatic top-ups](../README.md#it-can-pay-for-its-own-ai) need a wallet that can spend, and the server refuses to start them without one.

An order counts as paid when outputs that land on the address of that order, with a memo key that derives to that same order id, reach the price together, each with one confirmation. Somebody who sent too little is shown a new code for the rest. Money with a foreign key or on another address never counts. The code is in [`src/server/payments.js`](../src/server/payments.js).

**Money can go back.** If too little arrived, if the memo was missing or wrong, or if the AI could not review the contract, the customer pastes a shielded address and gets back what arrived, less the network fee. The server does not know who paid, so a password made from the order key shows whose order it is. A refund is never repeated on its own: if the server cannot tell whether it went out, it says so.

A server that forgets everything could be asked for the same refund twice. So the transaction that returns the money carries a second, signed memo to the order's own address. The rebuilt wallet reads it from the chain, and the order stays closed. We tried the attack on testnet: refund, wipe the server, bring the order back, ask again. The server found its own mark and refused. The code is in [`src/server/refunds.js`](../src/server/refunds.js).

**The chain is our backup.** A cheap host may wipe its disk at any time. The wallet then rebuilds itself from the viewing key, and the customer's open tab brings back the encrypted order with a ticket the server signed earlier, which fixes the address, the price and the document. The server finds the payment on the chain again and finishes the job. We tested it by deleting the server between two partial payments of one order, see [the live payments](testing.md#payments-on-testnet).

## Check it yourself

Four checks that need no trust in us, with what each one proves and what it does not. The first two need nothing but a browser.

1. **The key never reaches the server before the payment.** Open https://sybyr.onrender.com, open the developer tools on the *Network* tab, then press *Use the example*, *Hide personal data* and *Encrypt and go to payment*. Copy *Everything in one link* and paste it under *Already paid?*. The page reads the key out of the link in your browser and shows the order number and the fingerprint of the erase password, both derived from the key with HKDF-SHA256, with the words "nothing has been sent yet". The same order number is in *See what was sent to the server*: the server knows only what is derived from the key, not the key. The 43 characters after `SYBYR1 ` in your wallet's memo appear in none of the requests. We ran this in a headless browser on December 20: 34 requests, the key in none of them, the same order number on both sides. This does not hold for *Pay from our wallet*, where the key passes through our server; the page says so.
2. **A payment shows nothing on chain.** Open any payment in [the table of live payments](testing.md#payments-on-testnet) in the public explorer, which is not ours. Or run `npm run verify:chain`: it asks a public light server for the raw bytes of every payment named in these pages and finds no transparent input or output. That proves that no address and no amount are public. It cannot show what a payment was for: only our viewing key reads the memo, and publishing it would open every past order. If `testnet.zec.rocks` cannot be reached from your network, the script says so and nothing about the payments; name another light server with `LIGHTWALLETD=https://host:port npm run verify:chain`.
3. **Paying and getting access are one event.** Pay one order from your own testnet wallet (in Zingo, *Wallet → Pay URI*). When the review is there, open the site in a private window, take the memo from your wallet's history and paste it under *Already paid?*. The review opens with no login. That proves the memo is the key, and also that it is a bearer key: keep it like a password for as long as the review is stored. Our page is not needed either: `npm run open:review` reads the memo or the `zcash:` link from standard input, asks the site for the encrypted answer by the order number alone and decrypts it on your computer, so the memo is the access even without our page.
4. **Try to break an order.** Under *Try to cheat us* one button makes your browser place a real order and attack it in nine ways; `npm run check:site` does the same from a separate program. Every attack should be refused, and the trial order is erased at the end.

What you cannot check from outside is listed under [who guarantees what](#who-guarantees-what): that our server erases the text after the review, keeps no log, and serves the code in this repository. The server runs with a viewing key only ([`scripts/wallet.sh`](../scripts/wallet.sh)), so it cannot spend what it earns, but from outside you have our word for which wallet it runs.

## Who can see what

| Who | Sees | Does not see |
| --- | --- | --- |
| Your browser | Everything | |
| Our server, before payment | Ciphertext, order id, IP address | The text, the key |
| Our server, after payment | The text without hidden data, in memory; the memo; the IP address of the open page | Hidden data, the paying wallet |
| Overpay and the AI model | The text without hidden data | Hidden data, who paid, the customer's IP address |
| Zcash blockchain | That a shielded transaction happened | Amount, addresses, memo (if you pay from a shielded balance) |
| The hosting company | IP addresses, and whatever is in the server's memory | Hidden data |
| zec.rocks light server | Which transactions our wallet downloads | Keys, memos |

**About the IP address.** Like any site, ours sees it and could connect it to the text and the payment. We keep it in memory for up to an hour, only to limit the number of new orders, and do not write it down. That is a promise and not cryptography: a VPN or Tor makes the promise unnecessary. We have not tested the site in Tor Browser. The address of a request holds the order id, and a host may log it. Whoever asks for an order without its password gets the encrypted answer, but not which transaction paid for it or when.

## Who guarantees what

- **Zcash:** amount, addresses and memo are readable only by sender and receiver; a confirmed payment cannot be forged.
- **Our code in your browser:** hiding, encryption, and that the key goes only into the memo. The one exception is the button *Pay from our wallet*, which the server accepts only for our unchanged example. You can check this in [`public/app.js`](../public/app.js) and in the network tab.
- **Our server, on trust:** that it erases the document after the review, keeps no log, and serves the same page code that is in this repository.
- **Overpay and the model provider, on trust:** how they treat the text they receive.

## Paying for its own AI

With `TOPUP=on` and the `merchant` wallet, the server watches its Overpay credits. When they run low, it sends part of the ZEC it earned to the [allowance address](https://overpay.com/docs/guides/self-funding-agent) of the account, with nobody pressing anything. The code is in [`src/server/treasury.js`](../src/server/treasury.js).

Code that spends money on its own should rather do too little than too much:

- It is off by default. The size of a top-up, the daily limit and the reserve that stays in the wallet are fixed in `.env`, and there is at most one top-up per hour.
- The intention is written to disk before the payment leaves. After a crash or a timeout, the wallet history decides whether the money went out, and until then nothing else is sent. Tests cover both outcomes.
- If the allowance address ever changes, it stops.

**What is proven and what is not.** Overpay accepts only real ZEC, so on testnet the server records what it would have sent, marks it as simulated, and sends nothing. No top-up with real ZEC has been made yet. The code itself was rehearsed with real test coins on December 20, with a second wallet of ours in the place of Overpay: `npm run try:topup` lets the credit run low, and the service paid 0.0014955 TAZ on its own ([`fa2bb4bd2422b6f2…`](https://testnet.zcashexplorer.app/transactions/fa2bb4bd2422b6f23d352a035bec41480083c37e58c73259a03adcfac99d1e82)), was restarted in the middle, did not pay twice, settled its books when the network confirmed the payment 46 seconds later, and then waited.
