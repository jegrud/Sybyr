# Sybyr

**Access without an account: a private AI contract review, unlocked by a shielded Zcash memo.** Your browser hides personal data and encrypts the contract. The decryption key does not go through our web API: it travels inside the encrypted memo of a shielded Zcash payment. Paying, handing over the key and getting access are one event. There are no accounts, logins or cookies, and the note in your wallet history is your receipt and your spare key: for a day it opens the review again in any browser.

*Sybyr* (сыбыр) is Kazakh for "whisper". The interface speaks Kazakh, Russian and English.

![The first screen: the idea in two sentences, and what the server sees of a contract before the payment](docs/images/first.jpg)

| 1. Hide | 2. Check what left | 3. Pay, the key is in the memo | 4. Read |
| --- | --- | --- | --- |
| ![Personal data covered by black bars](docs/images/hide.jpg) | ![What was sent to the server next to what stayed in the browser](docs/images/check.jpg) | ![QR code and link with the key in the memo](docs/images/pay.jpg) | ![Dangerous clauses with suggested changes](docs/images/review.jpg) |

- **Category:** Identity, Access & Communication
- **Challenge:** Overpay, "Open for Business"
- **Live, on Zcash testnet with real payments and real AI:** https://sybyr.onrender.com
- **Demo video:** _link will be added before submission_
- **License:** [MIT](LICENSE)

## Proof that it works

| | |
| --- | --- |
| **Attack it yourself** | On the site, under *Try to cheat us*, one button makes your own browser place a real order on the live server and try to break it in eight ways: open it with another key, read it without paying, delete it as a stranger and so on. Nothing to install or pay |
| **Real shielded payments** | More than 25 orders paid on testnet, from an ordinary wallet ([`d016f66521ca280d…`](https://testnet.zcashexplorer.app/transactions/d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6)) and from ours. The memo of each carried the key. `npm run verify:chain` asks a public server that is not ours about every payment named here and finds no transparent input or output: the chain shows no address and no amount |
| **Failures are handled** | [Twenty things that can break](docs/failures.md), from a payment in parts to a wiped disk: what happens, and the test that proves it. Where the protection is incomplete, it says so |
| **A real AI, bought from Overpay** | 33 of 33 planted traps found in [8 contracts](eval/results.md), for 0.6 to 3.2 cents a review |
| **It can pay for its AI itself** | Rehearsed with real test coins and a restart in the middle: [`fa2bb4bd2422b6f2…`](https://testnet.zcashexplorer.app/transactions/fa2bb4bd2422b6f23d352a035bec41480083c37e58c73259a03adcfac99d1e82), see [Business](#8-business) |
| **Personal data stays home** | [Measured](#6-testing) on 31 invented contracts in three languages, the last 9 by somebody who had not read the rules, with the misses written down |
| **Not proven yet** | Mainnet, real phones, and what a native speaker says about the Kazakh. See [limitations](#7-project-limitations) |

![Eight attacks on a real order, all of them blocked by the live server](docs/images/cheat.jpg)

## Try it in two minutes, without installing anything

The first screen shows the whole idea on one line of a contract: what you see, what our server sees before the payment, what the Zcash chain shows, and what the AI gets. Change a letter and watch the ciphertext change. It is computed in your browser, and nothing is sent.

Open https://sybyr.onrender.com. The coins are free test coins. The free host may restart the site at any time, and the first page after that can take a minute; the page says what it is waiting for.

1. Press *Use the example*, then *Hide personal data*. The black bars are applied in your browser.
2. Press *Encrypt and go to payment*. Until the payment arrives, the server holds only ciphertext. Open *See what was sent to the server* to check that yourself.
3. **No testnet wallet?** Press *Pay from our wallet*. A real testnet transaction with the key in its memo goes out, and the server treats it like any other payment. This works only with our unchanged example, because here the key passes through our server first.
   **With a wallet**, such as [Zingo PC](https://github.com/zingolabs/zingo-pc), choose *Wallet → Pay URI* and paste *Everything in one link*. Free coins: [faucet.testnet.valargroup.dev](https://faucet.testnet.valargroup.dev). On December 20 the other known faucet, fauzec.com, sent coins on an old branch of the test network, where they cannot be spent here.
4. The review usually appears one to two minutes later, with what it cost us. Now and then the test network makes no block for a few minutes; the page says so, and nothing is lost. Copy *Your spare key* from under it, or take the memo from your wallet, then open the site in another browser and paste it under *Already paid?*: the memo is the key.

In a hurry? https://sybyr.onrender.com/?example=en shows what the AI said about our example earlier, with nothing sent or paid.

The AI behind the site can be unreachable: on December 20 inference at Overpay refused every model, for other teams too. The page then says so before you pay, and the server tries three models and keeps trying, so a paid order is not lost. Our own example can still be followed to the end: after the real payment it gets the review that the AI wrote about it on December 19, with that date next to it ([`src/server/recorded.js`](src/server/recorded.js)). Any other contract waits for the live AI.

**Do not trust our page?** The button under *Try to cheat us* runs in that page. `npm run check:site` is a second customer, a separate program that shares nothing with the page but the encryption and the hiding rules. It makes its own key, places an order on the live site, tries what nobody should be able to do, such as opening it with another key or deleting it without the password, and cleans up. With `-- --pay` it also has the demo wallet pay for real and opens the review itself.

[`npm run dev`](#quick-look-simulated) shows the same on your computer with a simulated payment. `/api/info` on the live site names the commit it runs.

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

**What comes out.** You paste the contract or open a .pdf, .docx or .txt file, and it never leaves the browser as it is. The review lists the dangerous clauses, and from the ones you tick the page writes a polite letter to the other side, in Russian, Kazakh or English. The stored contract is erased right after the review, the encrypted answer after a day or when you press *Delete*.

**The other side sent a new version?** Paste it or open the file, and the page compares it with the first one, in the browser, free and without AI: which known traps appeared, stayed or are no longer found, and what changed in every clause, down to a single number. Line breaks and renumbered clauses do not count as changes, and a word with a letter from another alphabet is pointed out. It compares words, not meaning, and says so.

**You decide who else gets access.** *Share with someone* makes a link with only the findings you tick, for a lawyer or a parent. The review is inside the link, after the `#`, a part that browsers do not send to servers: ours stores nothing and learns nothing. Hidden names stay hidden unless you open them. Whoever has the link can read it, the messenger that carries it included, and the page says so.

Each finding quotes the contract, says what it can cost you, and suggests a better wording. **A finding whose quote is not really in the contract is thrown away**, so the AI cannot point at a clause that does not exist. What it says about a real clause is still an opinion and can be wrong.

## 3. Zcash integration

### Why Zcash

A card payment would connect the question to a person, and the privacy of everything else would be pointless. Zcash does two jobs here that a transparent chain cannot do:

- **Payment without identity.** No account, email or card. Amount, addresses and memo are encrypted on chain when you pay from a shielded balance. From a transparent one, your address and the amount are public, so the page asks you to shield the coins first.
- **Delivery of the key.** The memo is a private channel from the customer to the service. Before the payment the decryption key exists only in the customer's browser, and the payment itself delivers it, so "paid" and "allowed to read" are the same event. There is no login and no password database. The memo is a bearer key: whoever can read your wallet history can open the review for as long as it is kept.

Encryption does not protect the text from our server after the payment, because the AI has to read it. That is the job of hiding personal data first. Encryption protects orders nobody paid for, the stored files, and the answer.

```
 browser                                server                        Zcash
 ───────                                ──────                        ─────
 hide personal data
 key  = 32 random bytes
 id   = HKDF(key)
 blob = AES-256-GCM(key, text) ──id, blob──▶ store ciphertext
                               ◀──address, price──
 memo = "SYBYR1 " + key ─────────────────────────── shielded payment ──▶
                                        memo ◀───── zecd, our wallet ────
                                        key → open the blob in memory
                                        ask the AI through Overpay
                               ◀──answer, encrypted with the key──
 decrypt, restore hidden data           erase the blob
```

### What we use

| Tool | For |
| --- | --- |
| [zecd](https://zecd.org) 0.11.0-rc1 | Wallet server, watch-only through a unified full viewing key: one address per order (`z_getaddressforaccount`, or prepared with `derive-address` before the wallet starts), incoming payments with memos (`listsinceblock`) |
| [ZIP 321](https://zips.z.cash/zip-0321) | Payment link and QR code with amount and memo |
| [ZIP 302](https://zips.z.cash/zip-0302) | Text memo, one line of 50 ASCII characters. Wallets pass such memos on unchanged, according to the [Applied Zcash survey](https://appliedzcash.com/patterns/wallet-native-orders/) |
| zec.rocks light server | Chain data for zecd, so no full node is needed |
| [Overpay](https://overpay.com/docs/services/inference) inference API | The AI model, paid per call from prepaid credits. Claude Sonnet first; Claude Haiku or GPT Luna only when it cannot be reached. The page names the model that answered |

**The server cannot spend the money it earns.** It runs on a copy of the merchant wallet made from the viewing key only: it can create addresses, see payments and read memos, and every attempt to send is refused by zecd. Whoever breaks into the server does not get the funds, and the seed phrase of the merchant can live on another computer. Only [automatic top-ups](#it-can-pay-for-its-own-ai) need a wallet that can spend, and the server refuses to start them without one.

An order counts as paid when outputs that land on the address of that order, with a memo key that derives to that same order id, reach the price together, each with one confirmation. Somebody who sent too little is shown a new code for the rest. Money with a foreign key or on another address never counts. The code is in [`src/server/payments.js`](src/server/payments.js).

**Money can go back.** If too little arrived, if the memo was missing or wrong, or if the AI could not review the contract, the customer pastes a shielded address and gets back what arrived, less the network fee. The server does not know who paid, so a password made from the order key shows whose order it is. A refund is never repeated on its own: if the server cannot tell whether it went out, it says so.

A server that forgets everything could be asked for the same refund twice. So the transaction that returns the money carries a second, signed memo to the order's own address. The rebuilt wallet reads it from the chain, and the order stays closed. We tried the attack on testnet: refund, wipe the server, bring the order back, ask again. The server found its own mark and refused. The code is in [`src/server/refunds.js`](src/server/refunds.js).

**The chain is our backup.** A cheap host may wipe its disk at any time. The wallet then rebuilds itself from the viewing key, and the customer's open tab brings back the encrypted order with a ticket the server signed earlier, which fixes the address, the price and the document. The server finds the payment on the chain again and finishes the job. We tested it by deleting the server between two partial payments of one order, see [the live payments](#6-testing).

### Who can see what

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

### Who guarantees what

- **Zcash:** amount, addresses and memo are readable only by sender and receiver; a confirmed payment cannot be forged.
- **Our code in your browser:** hiding, encryption, and that the key goes only into the memo. The one exception is the button *Pay from our wallet*, which the server accepts only for our unchanged example. You can check this in [`public/app.js`](public/app.js) and in the network tab.
- **Our server, on trust:** that it erases the document after the review, keeps no log, and serves the same page code that is in this repository.
- **Overpay and the model provider, on trust:** how they treat the text they receive.

## 4. Installation

**Without keys or coins** you need only [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or newer, on any system:

```bash
git clone https://github.com/jegrud/Sybyr.git
cd Sybyr
npm install
```

For real payments, [Docker](#the-real-thing-with-docker) is the shortest way. Without it you also need the zecd wallet, see [below](#the-real-thing-without-docker).

There are two npm dependencies, both served by our own server: [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator), and [`pdfjs-dist`](https://github.com/mozilla/pdf.js), which is loaded only when someone opens a PDF. npm may also install `@napi-rs/canvas`, an optional part of pdf.js that we do not use.

## 5. Running the project

### Quick look, simulated

```bash
npm run dev
```

Open http://localhost:3100. The wallet and the AI are **simulated**, and the page says so; hiding, encryption and the server are real. To "pay", press *Copy* next to *Everything in one link*, paste the link into the terminal where `npm run dev` is running and press Enter. Stop the server with Ctrl+C.

### The real thing, with Docker

The shortest way, and the only one on macOS. You need Docker with Compose and an [Overpay developer key](https://overpay.com/account/api_keys) with a few cents of credit.

```bash
cp .env.example .env      # put the Overpay key after OVERPAY_TOKEN=, nothing else
docker compose up
```

Open http://127.0.0.1:3000. If that port is taken, start with `SYBYR_PORT=3030 docker compose up` and open that port instead. The first start builds the image, which takes a few minutes, and creates the wallets. Later starts take about 10 seconds and keep wallets and orders. `docker compose down -v` deletes everything, including the merchant's seed phrase.

The running containers hold only the viewing key. The seed phrase stays in the volume `merchant`, which no running container mounts, and the wallet's RPC port is not reachable from outside.

To pay from a test wallet inside Docker:

```bash
docker compose --profile customer up                        # in its own terminal
docker compose exec app npm run pay                         # an address for the faucet
docker compose exec app npm run pay -- "zcash:utest1..."    # pays the link from the page
```

### The real thing, without Docker

<details>
<summary>zecd on Linux or WSL, and all settings</summary>

You need:

- Linux or WSL on x86-64 or ARM64, for the zecd wallet. Node can run on Windows next to it.
- An [Overpay developer key](https://overpay.com/account/api_keys) with a few cents of credit. Set a spend limit on it.

Run the `scripts/wallet.sh` commands in a Linux or WSL terminal, inside the `Sybyr` folder. In WSL, a folder cloned in Windows is under `/mnt/c/...`, for example `cd "/mnt/c/Users/<you>/Desktop/Sybyr"`.

```bash
scripts/wallet.sh install          # downloads zecd and verifies its checksum
scripts/wallet.sh init merchant    # the wallet that receives payments
scripts/wallet.sh init shop        # a copy that sees payments but cannot spend
```

1. Start the wallet and leave it running: `scripts/wallet.sh run shop`
2. Copy `.env.example` to `.env`. Put in your Overpay key, and as `ZECD_PASSWORD` the content of `~/sybyr/wallets/rpc-password`, which the first start of the wallet creates. Show it with `cat ~/sybyr/wallets/rpc-password` in the Linux or WSL terminal.
3. Run `npm start` and open http://localhost:3000.
4. Pay with any testnet wallet that supports memos. Free coins: [faucet.testnet.valargroup.dev](https://faucet.testnet.valargroup.dev).

You can also pay from the command line with a second wallet:

```bash
scripts/wallet.sh init customer
scripts/wallet.sh run customer                      # in its own terminal
npm run pay                                         # shows an address for the faucet
npm run pay -- "zcash:utest1...?amount=...&memo=..."  # pays the link from the page
```

Optional settings in `.env`: `PRICE_KZT` (default 500), `REFUNDS_PER_DAY` (20), `MIN_CONFIRMATIONS` (1), `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR` (data), and the `TOPUP` group described in `.env.example`. Behind a proxy, `VISITOR_HEADER` names the header in which it reports the visitor's address; on a host without a lasting disk, `TICKET_SECRET` lets pages bring lost orders back. [`scripts/start-hosted.sh`](scripts/start-hosted.sh) sets both.

</details>

### A public demo on one server

<details>
<summary>How our live site runs on a free host that may wipe its disk</summary>

[`render.yaml`](render.yaml) and [`scripts/start-hosted.sh`](scripts/start-hosted.sh) run wallet and site in a single container, for example on Render's free plan. The server gets a viewing key and never the merchant's seed phrase. It also holds a second, tiny wallet with worthless test coins, which pays for the example when a visitor has no wallet and sends refunds. That wallet runs for a minute when the server starts and during a payment, works through one payment at a time, and has a daily limit, which starts over when the server restarts. Such a host puts a site to sleep after 15 minutes without visitors, so until the end of December 2026 the site opens its own page every ten minutes ([`src/server/awake.js`](src/server/awake.js)). It may also wipe its disk at any time: the wallet rebuilds itself from the chain in about a minute, orders are taken meanwhile with addresses prepared from the viewing key, an open page brings its order back, and finished reviews are lost, which the page says. An order whose tab was closed before the review is lost as well. It runs our live site, https://sybyr.onrender.com, where a real order took 66 seconds from start to review. In our test under the limits of that plan it used about 70 MB of memory at rest and 342 MB at most, while the demo wallet was paying.

</details>

## 6. Testing

```bash
npm test
```

Expected: all tests pass in about ten seconds, without keys, coins or network. They cover encryption, payments in parts, orders a wiped server has lost, refunds and attacks on them, calls to the AI that fail halfway, limits against floods, PDF files, automatic top-ups and the demo payment. Many began as a script that broke an earlier version.

One thing the tests cannot show: the order files on the server never hold a key or readable text, but the memo itself, with the key in it, stays in the server's wallet database, as in any wallet.

**How well personal data is hidden.** We wrote 12 invented contracts, 6 in Russian and 6 in Kazakh, and listed every personal value in them. The rules were developed on 8 of them; the other 4 were set aside first and not used for tuning.

| Contracts | Values hidden | Ordinary text hidden by mistake |
| --- | --- | --- |
| 8 used for development | 95 of 95 (100%) | 0% |
| 4 set aside, measured before anybody looked at the result | 46 of 47 (97.8%) | 0% |

The missed value was a name, «Андрееву Павлу». It is found now, so today's 47 of 47 no longer counts as a test on unseen contracts. Reviews by a teammate and by another AI found more values that stayed readable, such as a national ID with a hyphen or the special spaces of Word files. The rules now cover these too ([`test/redaction-phrases.test.js`](test/redaction-phrases.test.js)), and there will be others, which is why the customer checks the text before sending it.

English came later and did worse at first. Every list of values was again written before the first run ([`test/redaction-english.test.js`](test/redaction-english.test.js)):

| English contracts | Old rules | New rules, first look |
| --- | --- | --- |
| 4 used for development | 27 of 40 | 40 of 40 |
| 2 set aside by the author of the rules | 15 of 23 | 23 of 23 |
| 4 written by somebody who had not read the rules | not measured | 16 of 20 |

The last row is the honest one: rules do worse on what their author did not think of. The four misses, such as the name after "Dear", are fixed too.

**How well the free check works.** Before any payment the page also looks for common traps with fixed rules, in the browser and without AI ([`src/shared/quick-check.js`](src/shared/quick-check.js)). Somebody other than the author of the rules wrote an exam for it: 48 sentences with a trap and 40 fair ones, in Russian, Kazakh and English. The author saw only the totals.

| | Sentences with a trap flagged | False alarms on fair sentences |
| --- | --- | --- |
| First rules, which had learned whole phrases by heart | 5 of 48 | 2 of 40 |
| New rules, which look for who does what on which condition: first and only run | 40 of 48 (83%) | 1 of 40 |

**And by a stranger to the rules.** On December 20 a teammate who had not read them wrote 9 more contracts ([`test/fixtures/unseen-contracts`](test/fixtures/unseen-contracts)), fixed the lists of values and traps first, and ran both checks once:

| 9 unseen contracts | Found | Wrongly flagged |
| --- | --- | --- |
| Personal values hidden completely | 107 of 115 (93%), 5 more in part | 1 car model |
| Traps found by the free check | 23 of 45 (51%) | 0 of 35 fair clauses |

So outside the exam the free check found about half of the traps, most of them in rental and job contracts and few in loans. It is a first look, and the page says so; the paid review is there for the rest. After the fixes the same contracts give 115 of 115 values hidden and 34 of 45 traps, still without a false alarm; they are known contracts now, so this shows repair and not skill. On 20 sentences written after the last change, half of them traps, it found 6 of 10 and flagged none of the fair ones.

Today's rules give 40 of 48 and 0 of 40 on the exam. It is public now ([`eval/quick-check-exam.js`](eval/quick-check-exam.js), repeat it with `npm run eval:quick`), so later results no longer measure unseen sentences. The check shows where to look. What a clause can cost and how to change it is the work of the paid review.

**How well the review works.** We wrote 8 more contracts: 6 with 33 planted traps (job, loan, freelance, rental and course; Russian, Kazakh and English) and 2 fair ones. The list of traps was fixed before the first complete run, and the prompt was not changed afterwards.

| | Result |
| --- | --- |
| Planted traps found | 33 of 33 |
| High or medium warnings on the 2 fair contracts | 0 |
| Findings dropped for an invented quote | 0 |
| Cost of one review | 0.6 to 3.2 cents |

The contracts are in [`eval/contracts.js`](eval/contracts.js), the full table is in [`eval/results.md`](eval/results.md), and `npm run eval` repeats the exam for about 20 cents. We invented these contracts ourselves and their traps are clear-cut, so real contracts may be harder, and answers can differ from run to run.

**Live checks**, which use the real network:

| Command | What it proves | Cost |
| --- | --- | --- |
| `npm run check:overpay` | The Overpay key works | free |
| `npm run try:analysis -- samples/rental-en.txt en` | The real model reviews an invented rental contract with 7 planted traps ([English](samples/rental-en.txt), [Russian](samples/rental-ru.txt), [Kazakh](samples/rental-kk.txt)). It found all 7 in every run we recorded: three in Russian, two in English, one in Kazakh. A run took 10 to 25 seconds | about 3 cents |
| `npm run verify:chain` | The payments named here are on the chain and show no address or amount, asked from a public server without our keys | free |
| `npm run try:payment` | Encrypts a text, forgets the key, and waits for a testnet payment whose memo brings it back | 0.001 TAZ |
| `npm run try:topup` | The service pays for its AI on its own, with a second wallet of ours in the place of Overpay, and a restart in the middle does not make it pay twice | about 0.0015 TAZ, which stay ours |

**The core demonstration.** Run the real version, press *Use the example*, hide, encrypt and pay. Expected: the page notices the payment within seconds, the network confirms it in about a minute, the review appears well under a minute later, and if the review mentions a hidden value, the browser puts it back although the server never had it.

We did this on testnet on December 19, 2026. The links lead to a public block explorer, which is not ours: it knows that the payments took place, and shows no amount, address or memo.

| Paid from | Transaction |
| --- | --- |
| [Zingo PC](https://github.com/zingolabs/zingo-pc) 3.1.1, an ordinary wallet, over its Nym mixnet route | [`d016f66521ca280d…`](https://testnet.zcashexplorer.app/transactions/d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6) |
| Our own zecd test wallet, to the public site on Render | [`ad4c77e7b5b39b05…`](https://testnet.zcashexplorer.app/transactions/ad4c77e7b5b39b05d271a56973d3b00e624076b41552554fa317775655b00e4e) |
| Our own zecd test wallet, to the server running in Docker | [`a89f7f74868d581c…`](https://testnet.zcashexplorer.app/transactions/a89f7f74868d581c6e801b7b4482e45a804259ecbcbdbc352bd4c266f82de821) |
| Our own zecd test wallet, one order paid in two parts, with the server wiped in between | [`604d2bdfb5be43b2…`](https://testnet.zcashexplorer.app/transactions/604d2bdfb5be43b28a26ed483ac97431f9eed872342f56f85fde21495c279bb9) and [`67ce79af3d7aac81…`](https://testnet.zcashexplorer.app/transactions/67ce79af3d7aac817a765e34bfd4cdcbddb581cb441a883099bc03a4c31a76fd) |
| A refund with its mark, sent by the server in 12 seconds after 0.001 TAZ arrived for an order of 0.00162 TAZ | [`a0d1492a5bcfb3ba…`](https://testnet.zcashexplorer.app/transactions/a0d1492a5bcfb3ba7fa51b1bbfbf55f91c14cfe693a72b0e1ade9ff71e416780) |
| Our own zecd test wallet, received by the server with the wallet that cannot spend | [`bf851dd94c461ca3…`](https://testnet.zcashexplorer.app/transactions/bf851dd94c461ca3889e28ef223248f6dc2b0adc621d30b3b3d61251d4643155) |

In Zingo, choose *Wallet → Pay URI* and paste the link from *Everything in one link* on the page. Address, amount and memo fill themselves in. With Zingo, the payment was confirmed 56 seconds after the server first saw it, and the review was ready 14 seconds later.

## 7. Project limitations

**Incomplete**

- Files: .pdf with a text layer, .docx and plain text. Scans and photos are recognised as such, but not read.
- Refunds have to be asked for, less the network fee, and they need a wallet that can spend: the public demo sends them from its small test wallet, up to 0.005 TAZ each, and with Docker's default setup, whose wallet only watches, they are off. Money that arrives after a refund was asked for, or on an address whose order is gone, is not returned.
- A server that lost its disk does not remember that a customer deleted an order either. Whoever kept the ticket and the encrypted contract can bring the order back within a week; the AI call for it has the same name at Overpay and is not bought twice.
- Checked in current Chromium browsers only. Browsers from before 2023 cannot run the page. The Kazakh texts were written by one AI and corrected by another, and not yet reviewed by a native speaker.
- Docker was checked on x86-64 only. The wallet program also has an ARM64 build, which the image would use.
- It runs on testnet. Mainnet is blocked unless `ALLOW_MAINNET=yes` is set.

**Known risks**

- Hiding personal data is pattern matching. A rare name can be missed, which is why the customer sees the text before it is sent.
- Whoever runs the server could change the page code to leak keys. This is true of every web app that encrypts in the browser.
- There is no forward secrecy. The memos stay in the wallet, so whoever has its viewing key has the keys of all past orders. They open nothing once the document and the answer are erased, but a copy of the disk made earlier could be opened.
- Overpay keeps the orders placed with it, and its documentation says that long answers may be stored behind a link that needs no sign-in.
- One confirmation is accepted, which is reasonable for this price but not for large sums.
- AI can be wrong. The page says so and recommends a lawyer before an important signature.
- Smaller ones: the size of the ciphertext shows how long the contract is; a light server operator sees when our wallet fetches a transaction; the hidden data lives in one browser tab only; zecd 0.11.0-rc1 is a release candidate, the first version that can send since network upgrade NU8.

**Simulated:** `npm run dev`, the automated tests, and automatic top-ups on testnet. **Recorded:** the review of our own example while no model can be reached, marked with its date. Everything else in `npm start` uses the real wallet, network and model.

## 8. Business

One review sells for 500 ₸, about $1.08 at the rate of that day, and costs us about 3 cents of AI. Every review shows what it cost us at Overpay. The page shows the running totals, which start over when the demo host wipes its disk, and the number of orders paid on chain, which does not. Revenue on testnet is in test coins and has no value; the AI costs are real.

### It can pay for its own AI

With `TOPUP=on` and the `merchant` wallet, the server watches its Overpay credits. When they run low, it sends part of the ZEC it earned to the [allowance address](https://overpay.com/docs/guides/self-funding-agent) of the account, with nobody pressing anything. The code is in [`src/server/treasury.js`](src/server/treasury.js).

Code that spends money on its own should rather do too little than too much:

- It is off by default. The size of a top-up, the daily limit and the reserve that stays in the wallet are fixed in `.env`, and there is at most one top-up per hour.
- The intention is written to disk before the payment leaves. After a crash or a timeout, the wallet history decides whether the money went out, and until then nothing else is sent. Tests cover both outcomes.
- If the allowance address ever changes, it stops.

**What is proven and what is not.** Overpay accepts only real ZEC, so on testnet the server records what it would have sent, marks it as simulated, and sends nothing. No top-up with real ZEC has been made yet. The code itself was rehearsed with real test coins on December 20, with a second wallet of ours in the place of Overpay: `npm run try:topup` lets the credit run low, and the service paid 0.0014955 TAZ on its own ([`fa2bb4bd2422b6f2…`](https://testnet.zcashexplorer.app/transactions/fa2bb4bd2422b6f23d352a035bec41480083c37e58c73259a03adcfac99d1e82)), was restarted in the middle, did not pay twice, settled its books when the network confirmed the payment 46 seconds later, and then waited.

## 9. Existing work and AI assistance

- **Before the event:** nothing. The first commit is from December 19, 2026.
- **AI:** most of the code, tests and documentation were written by Claude (Anthropic) in Claude Code, which also ran the live checks described above, reviews every change and merges it. Gemini Neon in Google Antigravity reviewed the code and proved more than 20 faults with scripts in four rounds, almost all of which were then fixed, most of them with tests. Since December 20 it also writes code: the tests of the page itself, stricter reading of Word files, and later improvements of the page. It corrected the Kazakh texts and advised on the category. Two teammates reviewed the code and the site with Claude and found more faults, which are tests now as well. The team chose the direction, made the decisions, and owns the accounts and the repository.
- **Third-party code:** `qrcode-generator` (MIT) and `pdfjs-dist` (Apache-2.0). The typeface is [Onest](public/fonts/OFL.txt) (SIL Open Font License), served from our own site. zecd (Apache-2.0 or MIT) is a separate program and is not part of this repository.
- **Service:** ZEC exchange rate from CoinGecko, or from Kraken and [ExchangeRate-API](https://www.exchangerate-api.com) if it refuses. No customer data is sent there.

## 10. Repository map

| Path | Content |
| --- | --- |
| `public/` | The page: hiding, encryption, payment, report |
| `src/shared/` | Code used by both browser and server: envelope, payment link, hiding |
| `src/server/` | Orders, payment watcher, contract review, top-ups, Overpay and zecd clients |
| `scripts/` | Wallet setup, live checks, simulated server |
| `test/` | Automated tests |
| `eval/` | Contracts and results of the review exam |
