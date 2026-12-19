# Task 4: the judge's path, checked by someone who did not build it

**Why:** judges follow the README on their own computer and cannot ask us. Whatever stops you will stop them. Do the parts in this order, each in its own pull request.

## Part A: install from the README alone

**Branch:** `readme-check`

1. Clone into a new empty folder and follow `README.md` word by word, first "Quick look, simulated", then "The real thing, on testnet" in WSL or Linux. Do not use what you know from earlier work.
2. Write down every place where you had to guess, look something up, or fix something, with the exact command and message.
3. Correct `README.md` and `scripts/wallet.sh` so that the next person does not stumble there. Behaviour of other files stays as it is; report problems in them in the pull request.
4. For the real AI answer you need your own Overpay key. Without one, stop at "Paid. The AI is reading the contract" and say so.

## Part B: a second ordinary wallet, and other browsers

No branch, only a report in the pull request of part A.

- Pay one order from a testnet wallet that is not Zingo PC, for example Zkool or the testnet build of Vizor. Report the wallet and its version, whether the link or the QR code filled in address, amount and memo, and whether the review arrived. A person presses the final send button.
- Open the page in Firefox and on a real phone. Go through hiding, the QR code and opening a PDF.

## Part C: a Kazakh example

**Branch:** `kazakh-example`

- "Use the example" always loads a Russian contract. Add `samples/rental-kk.txt`, an invented rental contract in Kazakh with the same 7 traps as `samples/rental-ru.txt`, and load it when the page is in Kazakh.
- You may change `samples/`, `test/`, and in `public/app.js` only the handler of `use-example`.
- A person who speaks Kazakh well reads the new contract and all `kk` texts in `public/i18n.js` and corrects them. Say in the pull request who checked what, and what nobody checked.

## Part D: two leftovers in hiding

**Branch:** `redaction-2`, files as in task 2. Do not tune the rules to the 4 holdout contracts.

- Showing «Сериков» also shows «Алмас» in «Сериков Алмас». Only the word the customer clicked should become visible.
- After merging, the words in `CONTRACT_WORD` in `src/shared/redact.js` keep roles such as «Жалға Беруші» from being taken for names. Try more real-life openings of contracts and add what is missing, with tests.
