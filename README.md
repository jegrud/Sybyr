# Sybyr

**A private AI review of a contract, paid with shielded Zcash: the key that opens the contract travels inside the payment memo.** Your browser hides personal data and encrypts the contract. There are no accounts, logins or cookies. *Sybyr* (сыбыр) is Kazakh for "whisper". The interface speaks Kazakh, Russian and English. Another Build Weekend project, Zingo Sybyr, uses the same word: it is a wallet feature by a different team, and the two share no code.

![The first screen: the idea in two sentences, and what the server sees of a contract before the payment](docs/images/first.jpg)

- **Live, on Zcash testnet with real payments and real AI:** https://sybyr.onrender.com
- **Demo video:** _link will be added before submission_
- **Category:** Identity, Access & Communication. **Challenge:** Overpay, "Open for Business". **License:** [MIT](LICENSE)

## In sixty seconds

- **Zcash is the protocol here, not the cash desk.** The shielded memo carries the key that opens the contract. The same memo is the receipt and the way back in, and a signed mark on the chain stops a second refund. Addresses are checked by our own ZIP 316 decoder, without a library.
- **Three clicks, no wallet:** [a finished review](https://sybyr.onrender.com/?example=en), *Change 1 letter* on the first screen, and *Start the attack* under *Try to cheat us*: nine attacks on the live server, each with its request and answer.
- **Check us without us:** `npm run verify:chain` asks somebody else's server about our payments.
- **The price covers the cost:** a review is priced at about $1.08, paid in free test coins for now, and takes 2 to 3 cents of real AI, bought from Overpay per call.
- **The honest edge:** it runs on testnet, and after the payment our server reads the contract without the personal data, because the AI has to.

| | An AI chat with a card | A lawyer | Sybyr |
| --- | --- | --- | --- |
| Who learns whose contract it is | The chat, and the bank that you pay for it | The lawyer | Names, IDs, phones and addresses are hidden in your browser; nobody asks who you are |
| What you need | An account and a card | An appointment | A Zcash wallet; the example needs nothing |
| Invented clauses | You have to notice them | Unlikely | A finding without a real quote is thrown away by the program |
| Measured here | not by us | not by us | 118 of 118 planted traps, with a question mark on 27 of 108 fair clauses; 107 of 115 personal values on the first blind try, 115 after the fixes |

## Proof that it works

| | |
| --- | --- |
| **Attack it yourself** | On the site, under *Try to cheat us*, one button makes your own browser place a real order on the live server and try to break it in nine ways: open it with another key, read it without paying, delete it as a stranger, open a recording of the upload with the memo alone and so on. Every verdict unfolds into the request and the answer. *Attack it yourself* gives you a live order of your own: guess its password by hand. Nothing to install or pay |
| **Real shielded payments** | More than 25 orders paid on testnet, from an ordinary wallet ([`d016f66521ca280d…`](https://testnet.zcashexplorer.app/transactions/d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6)) and from ours. The memo of each carried the key. `npm run verify:chain` asks a public server that is not ours about every payment named here and finds no transparent input or output: the chain shows no address and no amount. Four checks you can do yourself: [docs/zcash.md](docs/zcash.md#check-it-yourself) |
| **Attackers are named** | [The threat model](docs/threat-model.md): who could hurt a customer, what stops them, the test that proves it and what is left open |
| **Failures are handled** | [Twenty things that can break](docs/failures.md), from a payment in parts to a wiped disk: what happens, and the test that proves it. Where the protection is incomplete, it says so |
| **A real AI, bought from Overpay** | 33 of 33 planted traps found in [8 contracts](eval/results.md), for 0.6 to 3.2 cents a review, then 118 of 118 in [27 written for another exam](eval/unseen.md), for 2.6 cents on average. It is strict: a quarter of the fair clauses got a question mark |
| **It can pay for its AI itself** | Rehearsed with real test coins and a restart in the middle: [`fa2bb4bd2422b6f2…`](https://testnet.zcashexplorer.app/transactions/fa2bb4bd2422b6f23d352a035bec41480083c37e58c73259a03adcfac99d1e82), see [Business](#8-business) |
| **Personal data stays home** | [Measured](docs/testing.md) on 31 invented contracts in three languages, the last 9 by somebody who had not read the rules, with the misses written down |
| **Not proven yet** | Mainnet, real phones, and what a native speaker says about the Kazakh. See [limitations](#7-project-limitations) |

![Nine attacks on a real order, all of them blocked by the live server](docs/images/cheat.jpg)

## Why Zcash and not a card plus a secret link

- **A card connects a name to the contract.** A card payment tells the bank and the shop who asked about this contract. A shielded payment from a shielded balance shows no address and no amount on chain.
- **Paying, handing over the key and getting access are one event.** The decryption key exists only in your browser until it leaves inside the encrypted memo. The payment delivers it, so there is no account, login or password database.
- **The note in your wallet is the receipt and the spare key.** For a day it opens the review again in any other browser. It is a bearer key: whoever can read your wallet history can open the review too.
- **A refund mark on the chain stops a second refund.** A refund carries a signed memo back to the order's own address. A server that lost its disk reads that mark from the chain and does not pay the same order twice.

To be honest about the limit: after the payment our server sees the text without the hidden personal data, because the AI has to read it. Hiding personal data in the browser is what protects you from that. Details: [docs/zcash.md](docs/zcash.md).

| 1. Hide | 2. Check what left | 3. Pay, the key is in the memo | 4. Read |
| --- | --- | --- | --- |
| ![Personal data covered by black bars](docs/images/hide.jpg) | ![What was sent to the server next to what stayed in the browser](docs/images/check.jpg) | ![QR code and link with the key in the memo](docs/images/pay.jpg) | ![Dangerous clauses with suggested changes](docs/images/review.jpg) |

## Try it in two minutes, without installing anything

Open https://sybyr.onrender.com. The coins are free test coins. The free host may restart the site at any time, and the first page after that can take a minute; the page says what it is waiting for.

1. Press *Use the example*, then *Hide personal data*. The black bars are applied in your browser.
2. Press *Encrypt and go to payment*. Until the payment arrives, the server holds only ciphertext. Open *See what was sent to the server* to check that yourself.
3. **No testnet wallet?** Press *Pay from our wallet*. A real testnet transaction with the key in its memo goes out, and the server treats it like any other payment. This works only with our unchanged example, because here the key passes through our server first.
   **With a wallet**, such as [Zingo PC](https://github.com/zingolabs/zingo-pc), choose *Wallet → Pay URI* and paste *Everything in one link*. Free coins: [faucet.testnet.valargroup.dev](https://faucet.testnet.valargroup.dev). On December 20 the other known faucet, fauzec.com, sent coins on an old branch of the test network, where they cannot be spent here.
4. The review usually appears one to two minutes later, with what it cost us. Now and then the test network makes no block for a few minutes; the page says so, and nothing is lost. Copy *Your spare key* from under it, or take the memo from your wallet, then open the site in another browser and paste it under *Already paid?*: the memo is the key.

**Only one minute?**

| Open or press | What it shows |
| --- | --- |
| https://sybyr.onrender.com/?example=en | A finished review, with nothing sent or paid |
| *Change 1 letter* on the first screen, on the tab *Server* | What our server sees before the payment, computed in your browser |
| *Start the attack* under *Try to cheat us* | Nine attacks on a real order, answered by the live server (eight with `npm run dev`, which has no demo wallet) |
| [One of our payments](https://testnet.zcashexplorer.app/transactions/d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6) in a public explorer | No address, no amount, no memo |
| `npm run check:site`, `npm run verify:chain` | The same from separate programs, which need no trust in our page |

`?lang=kk` or `?lang=ru` opens the site in Kazakh or Russian.

The AI behind the site can be unreachable: for most of December 20 inference at Overpay refused every model, for other teams too, and came back in the evening. The page then says so before you pay, and the server tries three models and keeps trying, so a paid order is not lost. Our own example can still be followed to the end with the review the AI wrote about it on December 19, shown with that date ([`src/server/recorded.js`](src/server/recorded.js)). Any other contract waits for the live AI. The host can also name a backup service ([`src/server/backup-ai.js`](src/server/backup-ai.js)): our example goes there right away, any other contract only if its owner ticks a box, and the page and the review say which service it was.

## 1. Team

**vtiposhniki**, a team of three from Kazakhstan.

| Name | Role |
| --- | --- |
| Myrzabek ([jegrud](https://github.com/jegrud)) | Team lead: idea, product decisions, testing, hosting, demo video |
| Ilias ([Ilias-AK](https://github.com/Ilias-AK)) | PDF import, hiding of personal data, failure tests, Kazakh texts |
| Mustafa | Independent check of the finished project with 9 contracts of their own |

## 2. Project description

**Problem.** Students and young workers in Kazakhstan sign rental, job and loan contracts they do not fully understand. A lawyer is expensive. An AI chat is cheap, but it asks for an account and a bank card, so a contract with your national ID number, address and salary ends up tied to your name.

**For whom.** Anyone who was just handed a contract and wants to know what is dangerous in it before signing.

**What comes out.** You paste the contract or open a .pdf, .docx or .txt file, and it never leaves the browser as it is. The review lists the dangerous clauses, and from the ones you tick the page writes a polite letter to the other side, in Russian, Kazakh or English. The stored contract is erased right after the review, the encrypted answer after a day or the moment you press *Erase from the server*.

**More in the page.** It compares a new version of the contract with the first one, free and without AI. *Share with someone* makes a link with only the findings you tick; the review is after the `#`, which browsers do not send to servers.

Each finding quotes the contract, says what it can cost you, and suggests a better wording. **A finding whose quote is not really in the contract is thrown away**, so the AI cannot point at a clause that does not exist. What it says about a real clause is still an opinion and can be wrong.

## 3. Zcash integration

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

- **Wallet:** [zecd](https://zecd.org) 0.11.0-rc1, watch-only through a unified full viewing key: one address per order, incoming payments with memos. The server cannot spend the money it earns.
- **Standards:** [ZIP 321](https://zips.z.cash/zip-0321) payment link and QR code, [ZIP 302](https://zips.z.cash/zip-0302) text memo of 50 ASCII characters.
- **Paid** means: outputs on the order's address, with a memo key that derives to the order id, reach the price together, each with one confirmation. Too little gets a new code for the rest ([`src/server/payments.js`](src/server/payments.js)).
- **Refunds** go to a shielded address the customer pastes, less the network fee, with the refund mark described above ([`src/server/refunds.js`](src/server/refunds.js)).
- **The chain is our backup.** After a wiped disk the wallet rebuilds itself from the viewing key, and an open tab brings the order back with a ticket the server signed. **Memory keys:** the memo stays in our wallet for ever, so the upload is sealed once more for a server key that changes every hour, and the stored contract sits under a key kept only in memory. A leaked viewing key plus an old disk copy or a recorded upload no longer opens a reviewed contract ([docs/memory-keys.md](docs/memory-keys.md)).
- **The AI** is bought per call from [Overpay](https://overpay.com/docs/services/inference). Claude Sonnet first; Claude Haiku or GPT Luna only when it cannot be reached.

**Who can see what, who guarantees what, and the IP address:** [docs/zcash.md](docs/zcash.md#who-can-see-what). In short: the Zcash chain sees that a shielded transaction happened; our server sees the IP address, like any site, and keeps it in memory for up to an hour only to limit new orders. That is a promise and not cryptography.

## 4. Installation

**Without keys or coins** you need only [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or newer, on any system:

```bash
git clone https://github.com/jegrud/Sybyr.git
cd Sybyr
npm install
```

For real payments, Docker is the shortest way, see [docs/hosting.md](docs/hosting.md). Without it you also need the zecd wallet on Linux or WSL, described there too.

There are two npm dependencies, both served by our own server: [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator), and [`pdfjs-dist`](https://github.com/mozilla/pdf.js), which is loaded only when someone opens a PDF. npm may also install `@napi-rs/canvas`, an optional part of pdf.js that we do not use.

## 5. Running the project

### Quick look, simulated

```bash
npm run dev
```

Open http://localhost:3100. The wallet and the AI are **simulated**, and the page says so; hiding, encryption and the server are real. To "pay", press *Copy* next to *Everything in one link*, paste the link into the terminal where `npm run dev` is running and press Enter. Stop the server with Ctrl+C.

### The real thing

```bash
cp .env.example .env      # put the Overpay key after OVERPAY_TOKEN=, nothing else
docker compose up
```

Open http://127.0.0.1:3000. Without Docker, with a test wallet of your own, how our live site runs on a free host that may wipe its disk, and a map of the repository: [docs/hosting.md](docs/hosting.md).

## 6. Testing

```bash
npm test
```

Expected: all tests pass in 10 to 45 seconds, depending on the computer, without keys, coins or network. They cover encryption, payments in parts, orders a wiped server has lost, refunds and attacks on them, calls to the AI that fail halfway, limits against floods, PDF files, automatic top-ups and the demo payment. Many began as a script that broke an earlier version.

| What | Result | Details |
| --- | --- | --- |
| Personal values hidden, 9 contracts by a teammate who had not read the rules | 107 of 115 (93%), 5 more in part; 1 car model flagged wrongly | [docs/testing.md](docs/testing.md#hiding-personal-data) |
| Traps found by the free check, same 9 contracts | 23 of 45 (51%), 0 of 35 fair clauses flagged | [docs/testing.md](docs/testing.md#the-free-check-for-traps) |
| Free check, exam written by somebody else, first and only run | 40 of 48 (83%), 1 of 40 false alarms | [docs/testing.md](docs/testing.md#the-free-check-for-traps) |
| Paid AI review, 8 invented contracts | 33 of 33 planted traps, 0 high or medium warnings on the 2 fair ones, 0.6 to 3.2 cents a review | [eval/results.md](eval/results.md) |
| Paid AI review, 27 contracts written for the free check | 118 of 118 traps; 27 of 108 fair clauses flagged, 1 of them as dangerous, down from 53 in the first run | [docs/testing.md](docs/testing.md#the-paid-ai-review) |
| Payments on testnet | 8 transactions; `npm run verify:chain` asks a public server about each | [docs/testing.md](docs/testing.md#payments-on-testnet) |

The 9 contracts are known contracts now: after the fixes they give 115 of 115 values and 35 of 45 traps, still without a false alarm, which shows repair and not skill. On 12 more invented contracts written on December 20 the free check first found 14 of 25 and 15 of 24 traps; after the repairs it finds all 49, with no false alarm. On 6 last contracts written after all the changes, the three kept aside and run once gave 10 of 12 traps and no false alarm. Live checks, all tables and what they cost: [docs/testing.md](docs/testing.md).

## 7. Project limitations

**Incomplete**

- Files: .pdf with a text layer, .docx and plain text. Scans and photos are recognised as such, but not read.
- Refunds have to be asked for, less the network fee, and they need a wallet that can spend: the public demo sends them from its small test wallet, up to 0.005 TAZ each, and with Docker's default setup, whose wallet only watches, they are off. Money that arrives after a refund was asked for, or on an address whose order is gone, is not returned.
- A server that lost its disk does not remember that a customer deleted an order either. Whoever kept the ticket and the encrypted contract can bring the order back within a week; the AI call for it has the same name at Overpay and is not bought twice.
- Checked in Chromium, and the whole path also in Firefox and in WebKit, the engine of Safari, with simulated payments; not on a real iPhone ([what passed](docs/testing.md#other-browsers)). Browsers from before 2023 cannot run the page. The Kazakh texts were written by one AI and corrected by another, and not yet reviewed by a native speaker.
- Docker was checked on x86-64 only. The wallet program also has an ARM64 build, which the image would use.
- It runs on testnet. Mainnet is blocked unless `ALLOW_MAINNET=yes` is set.

**Known risks**

- Hiding personal data is pattern matching. A rare name can be missed, which is why the customer sees the text before it is sent.
- Whoever runs the server could change the page code to leak keys. This is true of every web app that encrypts in the browser.
- Forward secrecy only in part. The memos stay in the wallet, so whoever has its viewing key has the keys of all past orders. Since the [memory keys](docs/memory-keys.md), an old copy of the disk or a recording of the upload no longer opens a contract with them, because that also needs a server key that lived only in memory. Not covered: the answer still opens with the memo alone while it is stored, up to a day after it is ready; a server taken over while it runs sees the keys in its memory; and a host that changes the page can change the key too.
- Overpay keeps the orders placed with it, and its documentation says that long answers may be stored behind a link that needs no sign-in.
- A backup service, where one is set, is a company we did not check: we do not know whether it keeps the texts it gets, or whether the model is the one it names. That is why it is asked only with permission, and never costs Overpay credit.
- One confirmation is accepted, which is reasonable for this price but not for large sums.
- AI can be wrong. The page says so and recommends a lawyer before an important signature.
- Smaller ones: the size of the ciphertext shows how long the contract is; a light server operator sees when our wallet fetches a transaction; the hidden data lives in one browser tab only; zecd 0.11.0-rc1 is a release candidate, the first version that can send since network upgrade NU8.

**Simulated:** `npm run dev`, the automated tests, and automatic top-ups on testnet. **Recorded:** the review of our own example while no model can be reached, marked with its date. Everything else in `npm start` uses the real wallet, network and model.

## 8. Business

One review sells for 500 ₸, about $1.08 at the rate of that day, and costs us about 3 cents of AI. Every review shows what it cost us at Overpay. The page shows the running totals, which start over when the demo host wipes its disk, and the number of orders paid on chain, which does not. Revenue on testnet is in test coins and has no value; the AI costs are real.

| | Today | Missing for mainnet |
| --- | --- | --- |
| Selling | 34 and more orders paid on testnet, our own tests included | `ALLOW_MAINNET=yes`, a mainnet wallet, a host with a lasting disk, and the wallet script and explorer links switched from testnet |
| Buying AI | Real, from Overpay, with three models to fall back on | nothing |
| Paying Overpay by itself | Rehearsed with real test coins and a restart | `TOPUP=on` and real ZEC |

### It can pay for its own AI

With `TOPUP=on` and the `merchant` wallet, the server sends part of the ZEC it earned to the [allowance address](https://overpay.com/docs/guides/self-funding-agent) of its Overpay account when the credit runs low. It is off by default, has fixed limits, and writes its intention to disk before money leaves ([`src/server/treasury.js`](src/server/treasury.js), [details](docs/zcash.md#paying-for-its-own-ai)).

**What is proven and what is not.** Overpay accepts only real ZEC, so on testnet the server records what it would have sent, marks it as simulated, and sends nothing. No top-up with real ZEC has been made yet. The code itself was rehearsed with real test coins on December 20, with a second wallet of ours in the place of Overpay: `npm run try:topup` lets the credit run low, and the service paid 0.0014955 TAZ on its own ([`fa2bb4bd2422b6f2…`](https://testnet.zcashexplorer.app/transactions/fa2bb4bd2422b6f23d352a035bec41480083c37e58c73259a03adcfac99d1e82)), was restarted in the middle, did not pay twice, settled its books when the network confirmed the payment 46 seconds later, and then waited.

## 9. Existing work and AI assistance

- **Before the event:** nothing. The first commit is from December 19, 2026.
- **AI:** most of the code, tests and documentation were written by Claude (Anthropic) in Claude Code, which also ran the live checks described above, reviews every change and merges it. Gemini Neon in Google Antigravity reviewed the code and proved more than 20 faults with scripts in four rounds, almost all of which were then fixed, most of them with tests. Since December 20 it also writes code: the tests of the page itself, stricter reading of Word files, and later improvements of the page. It corrected the Kazakh texts and advised on the category. Two teammates work with Claude as well: they found more faults in the code and the site, which are tests now, and shortened this README. The team chose the direction, made the decisions, and owns the accounts and the repository.
- **Third-party code:** `qrcode-generator` (MIT) and `pdfjs-dist` (Apache-2.0). The typeface is [Onest](public/fonts/OFL.txt) (SIL Open Font License), served from our own site. zecd (Apache-2.0 or MIT) is a separate program and is not part of this repository.
- **Service:** ZEC exchange rate from CoinGecko, or from Kraken and [ExchangeRate-API](https://www.exchangerate-api.com) if it refuses. No customer data is sent there.
