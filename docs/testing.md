# Testing and measurements

The short version is in [the README](../README.md#6-testing). This page has every table we measured, the live checks, and the payments on testnet. The numbers are copied from the README as they were on December 20, 2026.

## Automated tests

```bash
npm test
```

Expected: all tests pass in 10 to 45 seconds, depending on the computer, without keys, coins or network. They cover encryption, payments in parts, orders a wiped server has lost, refunds and attacks on them, calls to the AI that fail halfway, limits against floods, PDF files, automatic top-ups and the demo payment. Many began as a script that broke an earlier version.

One thing the tests cannot show: the order files on the server never hold a key or readable text, but the memo itself, with the key in it, stays in the server's wallet database, as in any wallet. What the tests do show is that this memo, an old copy of the order files and a recorded upload together do not open a contract once it was reviewed ([memory-keys.md](memory-keys.md), `test/memory-keys.test.js`).

## Hiding personal data

**How well personal data is hidden.** We wrote 12 invented contracts, 6 in Russian and 6 in Kazakh, and listed every personal value in them. The rules were developed on 8 of them; the other 4 were set aside first and not used for tuning.

| Contracts | Values hidden | Ordinary text hidden by mistake |
| --- | --- | --- |
| 8 used for development | 95 of 95 (100%) | 0% |
| 4 set aside, measured before anybody looked at the result | 46 of 47 (97.8%) | 0% |

The missed value was a name, «Андрееву Павлу». It is found now, so today's 47 of 47 no longer counts as a test on unseen contracts. Reviews by a teammate and by another AI found more values that stayed readable, such as a national ID with a hyphen or the special spaces of Word files. The rules now cover these too ([`test/redaction-phrases.test.js`](../test/redaction-phrases.test.js)), and there will be others, which is why the customer checks the text before sending it.

English came later and did worse at first. Every list of values was again written before the first run ([`test/redaction-english.test.js`](../test/redaction-english.test.js)):

| English contracts | Old rules | New rules, first look |
| --- | --- | --- |
| 4 used for development | 27 of 40 | 40 of 40 |
| 2 set aside by the author of the rules | 15 of 23 | 23 of 23 |
| 4 written by somebody who had not read the rules | not measured | 16 of 20 |

The last row is the honest one: rules do worse on what their author did not think of. The four misses, such as the name after "Dear", are fixed too.

**A second look at names.** On December 20 we wrote 8 more short invented texts with rare names, addresses and numbers, in Russian, Kazakh and English ([`test/fixtures/redaction-second-look`](../test/fixtures/redaction-second-look)). For each we listed first what must be hidden and which contract words next to a name must stay. Four texts were used for the changes and four were kept aside and run once at the end.

| 8 new texts | Values hidden | Contract words kept |
| --- | --- | --- |
| 4 used for the changes, before | 24 of 25 | 12 of 13 |
| 4 used for the changes, after | 25 of 25 | 13 of 13 |
| 4 kept aside, old rules and new rules | 28 of 28 | 14 of 14 |

The kept-aside texts turned out too easy: the old rules already passed them. Two faults were fixed. The name "Аяулым" was read as a patronymic because it holds the letters "улы", so the role word in front ("Работника") was hidden in the whole text while the real patronymic stayed visible. And "Адрес Поручителя: Костанайская обл." hid the region as a name; this second fault was seen on the kept-aside texts and fixed after that run. A flat number written before the street in English ("Unit 9C, 3 Saryarka Avenue") was left visible at first and is hidden now. Still not right: the BIN of a company is hidden although it is public.

Ten more short phrases with Kazakh and Russian addresses (ш/а, ш.а., шағын ауданы, даңғылы, мкр.) and rare names hid every value and kept every contract word, except one gap: a flat or house number with a Kazakh case ending, as in "7-пәтерде тұрады", stayed visible. It is hidden now, and words such as "Пәтерде" or "5-тармағында" stay.

A third sweep of 18 lines (rare names, IIN and BIN written with spaces, Kazakh and Russian addresses) hid 28 of 30 values and kept all 25 contract words. One real gap: after a middle initial of two Latin letters, as Kazakh patronymics are often written ("Aigerim Zh. Sadykova"), the surname stayed visible. Looking closer, "Иван Ж. Петров" and "Арендатор А. Петров" (one initial before the surname, as in signature lines) were missed too. All three are hidden now ([`test/redaction-initials.test.js`](../test/redaction-initials.test.js)), and abbreviations such as "Ст." and "Ch. 5" stay. The other miss is the word "оглы" after an Azerbaijani patronymic, which stays visible; the name itself is hidden.

## The free check for traps

**How well the free check works.** Before any payment the page also looks for common traps with fixed rules, in the browser and without AI ([`src/shared/quick-check.js`](../src/shared/quick-check.js)). Somebody other than the author of the rules wrote an exam for it: 48 sentences with a trap and 40 fair ones, in Russian, Kazakh and English. The author saw only the totals.

| | Sentences with a trap flagged | False alarms on fair sentences |
| --- | --- | --- |
| First rules, which had learned whole phrases by heart | 5 of 48 | 2 of 40 |
| New rules, which look for who does what on which condition: first and only run | 40 of 48 (83%) | 1 of 40 |

**And by a stranger to the rules.** On December 20 a teammate who had not read them wrote 9 more contracts ([`test/fixtures/unseen-contracts`](../test/fixtures/unseen-contracts)), fixed the lists of values and traps first, and ran both checks once:

| 9 unseen contracts | Found | Wrongly flagged |
| --- | --- | --- |
| Personal values hidden completely | 107 of 115 (93%), 5 more in part | 1 car model |
| Traps found by the free check | 23 of 45 (51%) | 0 of 35 fair clauses |

So outside the exam the free check found about half of the traps, most of them in rental and job contracts and few in loans. It is a first look, and the page says so; the paid review is there for the rest. After the fixes the same contracts give 115 of 115 values hidden and 34 of 45 traps, still without a false alarm; they are known contracts now, so this shows repair and not skill. On 20 sentences written after the last change, half of them traps, it found 6 of 10 and flagged none of the fair ones.

**A second look.** On December 20 we wrote 12 more invented contracts ([`test/fixtures/second-look`](../test/fixtures/second-look)): four in Russian, four in Kazakh and four in English, for loans, installments, courses, rent, a job and freelance work. Each has 4 or 5 traps and as many fair clauses that look like traps, and both lists were committed before the first run. Six contracts were used to improve the rules; the other six were kept aside and run once at the end.

| 12 new contracts | Traps found before | Traps found after | False alarms before | False alarms after |
| --- | --- | --- | --- | --- |
| 6 used for the changes | 14 of 25 | 21 of 25 | 1 of 25 | 0 of 25 |
| 6 kept aside, run once | 15 of 24 | 18 of 24 | 1 of 24 | 1 of 24 |

The one false alarm on the kept-aside six (a teacher replaced after a three-day warning) was there before the changes too. It was fixed after that run, so those six are no longer unseen. The rules now look at meaning in a few more places: who learns about a debt, a ban on working for others after the contract ends, paying every month left after leaving early, deductions without proof of fault, and a penalty capped at a share of the fee. The 9 unseen contracts above now give 35 of 45 traps, and the exam still gives 40 of 48 and 0 of 40. Later on December 20 the four traps the rules still missed got their own rules and explanation texts: a lender that may debit any account without asking, rights to the work that pass before payment, a warranty lost after a late payment and a ban on studying elsewhere. Two misses of the kept-aside run were repaired too (a car in Kazakh, a whole loan due within 24 hours). Now the six used for the changes give 25 of 25 and the kept-aside six 24 of 24, both without a false alarm; the kept-aside six are known contracts now, so read that as repair, not skill. A monthly card debit that stops only by a letter brought to the office is caught too. Two last rules, being on call day and night and lessons lost when ill, close the kept-aside six. Twelve more loan sentences in three languages, each trap next to a fair look-alike ([`test/fixtures/loan-sentences.json`](../test/fixtures/loan-sentences.json)), were written after reading the rules: 11 of 12 traps were found at first, the miss was daily interest under 1%, and now all 12 are found with no false alarm.

**A blind look.** Later on December 20, after all the changes above, we wrote 6 more invented contracts ([`test/fixtures/blind-look`](../test/fixtures/blind-look)): a microloan and a room in Russian, a car on installments and a paid internship in Kazakh, a gym and translation work in English. Each has 4 traps and 4 fair look-alikes, and the lists, with the personal values to hide, were committed before the first run. Three were used for changes, three were run once after them.

| 6 more contracts | Traps found before | Traps found after | False alarms before | False alarms after |
| --- | --- | --- | --- | --- |
| 3 used for the changes | 9 of 12 | 12 of 12 | 0 of 12 | 0 of 12 |
| 3 kept aside, run once | 10 of 12 | 10 of 12 | 0 of 12 | 0 of 12 |

The three changes (a fee of 5% or more for a loan extension of two weeks or less, money paid kept after termination in Kazakh, opening hours or classes changed at the club's will) did not move the kept-aside three, so about 10 in 12 traps on unseen contracts of this kind is the honest number today. The two misses, training costs plus a 500,000 tenge fine for leaving within two years (Kazakh) and a translation deemed accepted after 2 days while the client may still hold back payment (English), were repaired after that one run, so the kept-aside three now give 12 of 12 and are known contracts; the 10 of 12 above stays the unseen number. All 19 personal values in the six contracts are hidden.

Today's rules give 40 of 48 and 0 of 40 on the exam. It is public now ([`eval/quick-check-exam.js`](../eval/quick-check-exam.js), repeat it with `npm run eval:quick`), so later results no longer measure unseen sentences. The check shows where to look. What a clause can cost and how to change it is the work of the paid review.

## The paid AI review

**How well the review works.** We wrote 8 more contracts: 6 with 33 planted traps (job, loan, freelance, rental and course; Russian, Kazakh and English) and 2 fair ones. The list of traps was fixed before the first complete run, and the prompt was not changed afterwards.

| | Result |
| --- | --- |
| Planted traps found | 33 of 33 |
| High or medium warnings on the 2 fair contracts | 0 |
| Findings dropped for an invented quote | 0 |
| Cost of one review | 0.6 to 3.2 cents |

The contracts are in [`eval/contracts.js`](../eval/contracts.js), the full table is in [`eval/results.md`](../eval/results.md), and `npm run eval` repeats the exam for about 20 cents. We invented these contracts ourselves and their traps are clear-cut, so real contracts may be harder, and answers can differ from run to run.

**And on contracts it was not made for.** The 27 invented contracts that examine the free check have lists of traps and of fair clauses, fixed before any run. The first 9 were written by a teammate who had not read our rules. On December 20 the paid review got all of them, with personal data hidden first, as in the browser. The first run showed a weakness: it found every trap, but also picked at fair clauses, sometimes only to say that they were fine. The prompt was changed twice, and both exams were run once after each change. First it was told to judge a clause by what it says itself; then it got a short list of usual clauses that need no finding:

| 27 contracts | First run | Judge the clause itself | And a list of usual clauses |
| --- | --- | --- | --- |
| Traps found | 118 of 118 | 117 of 118 | 118 of 118 |
| Fair clauses called dangerous or questionable | 53 of 108 | 37 of 108 | 27 of 108, 1 of them dangerous |
| The older exam above | 33 of 33 on December 19 | 33 of 33 | 33 of 33 |

Only the first run was on contracts the prompt had never met. The list was written after reading what was flagged, so the last column shows repair and not skill.

So the paid review misses very little and is still strict: a quarter of the fair clauses get a question mark. The lists and every flagged clause are in [`eval/unseen.md`](../eval/unseen.md); `npm run eval:unseen` repeats it for about 70 cents.

## Other browsers

On December 20 a Playwright script, installed outside this repository, walked the whole path against `npm run dev` in Firefox and in WebKit, the engine of Safari, at 1280 and at 375 pixels wide. The payment was the simulated one: the script pasted the payment link into the `npm run dev` process.

| Browser | Version | Passed | Not passed or not checked |
| --- | --- | --- | --- |
| Firefox | 162.0.1 | 17 of 17 steps at each width | Firefox warns once that it "reordered microtasks"; it is a warning, not an error, and nothing on the page changes |
| WebKit | 27.2 (Playwright build for Windows) | 17 of 17 steps at each width | not Safari itself, not on an iPhone or a Mac |

The steps: Kazakh, Russian and English with nothing wider than the window and no empty text; opening a .txt, a .docx and a .pdf; the example with 8 values hidden; encryption and *See what was sent to the server* with all 4 checks green; payment and review; the letter; *Show to someone else* with names, opened in a new tab; comparing versions; the memo in a clean window; *Erase from the server*; *Try to cheat us* with every request unfolded, 8 attempts blocked; *Attack it yourself*. The console showed no errors in Firefox. In WebKit the only errors were the 403, 404 and 409 answers to the attacks, and a stylesheet that the screenshot tool itself injects, which our Content-Security-Policy refuses; without screenshots it does not appear.

## Live checks

**Live checks**, which use the real network:

| Command | What it proves | Cost |
| --- | --- | --- |
| `npm run check:overpay` | The Overpay key works | free |
| `npm run try:analysis -- samples/rental-en.txt en` | The real model reviews an invented rental contract with 7 planted traps ([English](../samples/rental-en.txt), [Russian](../samples/rental-ru.txt), [Kazakh](../samples/rental-kk.txt)). It found all 7 in every run we recorded: three in Russian, two in English, one in Kazakh. A run took 10 to 25 seconds | about 3 cents |
| `npm run verify:chain` | The payments named here are on the chain and show no address or amount, asked from a public server without our keys | free |
| `npm run try:payment` | Encrypts a text, forgets the key, and waits for a testnet payment whose memo brings it back | 0.001 TAZ |
| `npm run try:topup` | The service pays for its AI on its own, with a second wallet of ours in the place of Overpay, and a restart in the middle does not make it pay twice | about 0.0015 TAZ, which stay ours |

## Payments on testnet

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
