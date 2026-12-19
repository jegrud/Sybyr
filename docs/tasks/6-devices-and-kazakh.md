# Task 6: real devices, another wallet, and the Kazakh texts

**Who:** the coordinator and the repository owner. · **Why:** judges will open the site on devices and wallets we have not tried. We want to meet the problems before they do. This is work for people; Claude helps with preparing and writing down. We do not collect reviews from outsiders.

## Part A: the team's own phones and browsers

Each teammate goes through the public https site once on their own phone, and once in Firefox or Safari:

1. Use the example, hide a word by hand, show one again, open a PDF.
2. Go as far as the payment. Pay once from a testnet wallet that is not Zingo PC, for example Zkool or the testnet build of Vizor. A person presses the send button.
3. Find the memo in the wallet history and open the review with it in another browser.
4. Switch the language at every step.

Write down the device, browser and wallet with versions, and every place where something was unclear, cut off, or wrong, with a screenshot. No real contracts in screenshots.

Result: `docs/device-test.md` on the branch `device-test`, with a table of what was tried and what was found. Say what was not tried. Small mistakes in `public/styles.css` may be corrected in the same pull request.

## Part B: somebody who speaks Kazakh well

Reads `samples/rental-kk.txt` and all `kk` texts in `public/i18n.js`, and corrects them. Branch `kazakh-texts`. The pull request says who checked it, by role and not by name.
