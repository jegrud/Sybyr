# Task 7: a ready letter to the other side

**Branch:** `letter` · **Who:** Claude 1 · **Why:** the review tells people what is wrong. The next step, asking the landlord or employer to change it, is the hard one. Nobody else in this event helps with it.

## Result

Under the finished review there is a section "Write to the other side". The customer ticks the findings they want to raise, and the page shows a polite letter that asks for these changes, ready to copy or save.

## Requirements

- Everything happens in the browser, from the findings already on the page. No new request to the server or the AI, and no cost.
- High findings are ticked at the start, the others are not.
- The letter is in the language of the contract, not of the page: a Kazakh tenant may read the review in Russian and still write to the landlord in Kazakh. Offer a switch between ru, kk and en, set by the language of the quotes.
- For each ticked finding: the quoted clause and the suggested wording, numbered. A friendly opening, no threats, no laws cited, a closing line that asks for a reply.
- The hidden data is put back in, as in the review. When a review was opened with a memo, placeholders stay, and the page says what to fill in.
- Buttons: copy, and save as a .txt file. The file name contains no personal data.
- A long clause or 12 ticked findings must not break the layout on a phone.

## Files you may change

- `public/letter.js` (new): a pure function that builds the text, and the section itself
- `public/app.js`: one import and one call after the review is rendered, nothing else
- `public/i18n.js`: new keys that start with `letter`
- `public/styles.css`: new rules for the section
- `test/letter.test.js` (new)

## Check before the pull request

Tests for the text in all three languages, with one, several and no ticked findings, and with placeholders. By hand in `npm run dev` at phone width, in all three languages, with an empty console. Say in the pull request that the Kazakh letter was not read by a Kazakh speaker.
