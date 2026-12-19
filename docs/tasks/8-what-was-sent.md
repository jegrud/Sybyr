# Task 8: "See what was sent"

**Branch:** `what-was-sent` · **Who:** second teammate · **Why:** we say that the server cannot read the contract before the payment. A judge should not have to believe us or open the developer tools: the page can show it.

## Result

On the payment step there is a closed section "See what was sent to the server". Opened, it shows the real request that left the browser, next to what stayed.

| Sent | Stayed in the browser |
| --- | --- |
| order id | the key, shown as dots with a button to reveal it |
| language of the answer | the contract before hiding |
| encrypted contract: size and its first and last characters | the list of hidden values: how many of each kind, not the values |

## Requirements

- It shows the data that was really sent: keep the body of the request in memory when the order is created. Never rebuild or invent it for display.
- A button "Check it yourself" encrypts nothing new: it takes the ciphertext that was sent, tries to decrypt it with a random wrong key and shows that this fails, then decrypts it with the right key and shows the first line of the text. Use `unseal` from `src/shared/envelope.js`, do not write cryptography.
- The key is never put into the address bar, a log, or a request.
- After reloading the page the section may be missing, because the request is no longer in memory. Then it is hidden, not empty.
- Plain words for somebody who does not know what ciphertext is, in ru, kk and en.

## Files you may change

- `public/evidence.js` (new): everything for this section
- `public/app.js`: one import, one line where the order is created, one call where the payment step is rendered
- `public/i18n.js`: new keys that start with `sent`
- `public/styles.css`: new rules for the section
- `test/evidence.test.js` (new)

## Check before the pull request

Tests for the summary of hidden values and for both decryptions. By hand in `npm run dev`: compare the shown request with the one in the network tab, character for character. Phone width, three languages, empty console.
