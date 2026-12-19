# Task 6: real contracts and real people

**Why:** everything we measured so far uses contracts we invented. Judges give the highest score for usefulness only with convincing examples. Other teams have good code too; tests with real people are rare. This is mostly work for a person. Claude helps with preparing, counting and writing.

## Part A: ordinary wallets and devices (the rest of task 4, part B)

- Pay one order from a testnet wallet that is not Zingo PC, for example Zkool or the testnet build of Vizor. Report its name and version, whether the link or the QR code filled in address, amount and memo, and whether the review arrived. A person presses the send button.
- After the payment, find the memo in the wallet history and open the review with it in another browser.
- Open the page in Firefox and on a real phone: hiding, QR code, opening a PDF.

## Part B: 5 to 10 people

Each person tries Sybyr with a contract they really have or had: rental, job, internship, loan, course, phone contract.

1. Ask for permission first: the text goes to an AI service without the hidden data, and we publish only numbers and, if the person agrees, one sentence without a name.
2. The person checks the black bars before anything is sent. Nobody else needs to see the contract.
3. Write down for each person, without names, employers or addresses:
   - kind and language of the contract, number of pages;
   - personal values that were **not** hidden and had to be hidden by hand (the kind only, never the value);
   - how many findings the person calls useful, obvious, or wrong;
   - whether anything important was missed, in the person's opinion;
   - one sentence: would you pay 500 ₸ for this, and why or why not.

**Real contracts never go into the repository, into a chat with an AI, or to us.** Only the table above does.

Result: `docs/user-test.md` on the branch `user-test`, with the table and a short honest summary, including what people did not like. Do not leave out bad answers: a judge trusts a table with a few of them more than a perfect one.

## Part C: somebody who speaks Kazakh well

Reads `samples/rental-kk.txt` and all `kk` texts in `public/i18n.js`, and corrects them. Branch `kazakh-texts`. The pull request says who checked it, by role and not by name.
