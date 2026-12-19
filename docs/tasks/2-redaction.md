# Task 2: hide personal data more reliably, and measure it

**Branch:** `redaction` · **Start after** task 1 is in a pull request. · **Why:** privacy is the promise of this product, and a missed name breaks it.

## Result

A test set of invented contracts with a measured result: how many personal values are hidden, and how much ordinary text is hidden by mistake. The README will quote these numbers, so they must be honest.

## Requirements

- At least 12 invented contracts in `test/fixtures/contracts/`: rental, employment, loan and services; about half Russian, half Kazakh. Next to each one, a JSON file listing every personal value in it. Include the awkward cases: names without a patronymic («Сериков Алмас»), names in capitals («ИВАНОВ СЕРГЕЙ»), Kazakh case endings, `ЖСН` and `БСН`, identity card numbers, IBANs with and without spaces, phones in different formats, addresses in both languages.
- A test that runs `redact` over all of them and prints the share of hidden values per kind. It fails if the share drops below the level you reached.
- Keep part of the set aside: write the rules against 8 contracts, and report the result on the remaining 4 as well. Do not tune the rules to those 4.
- Improve the rules in `src/shared/redact.js`. Names without a patronymic are the most important gap. Ideas: a list of common Kazakh and Russian first names; words near «в лице», «именуемый», «атынан», «бұдан әрі».
- Contract terms must stay readable: amounts, dates, deadlines, percentages, and words such as «Арендатор» or «Жалға алушы».
- `restore(redact(text))` still returns the original text exactly, and a 60,000-character document is processed in under a second.

## Files you may change

- `src/shared/redact.js`
- `test/redact.test.js` and new files in `test/`

The functions `redact` and `restore` keep their names, parameters and return values: the page depends on them.

## Also, by a person and not by AI

Someone who speaks Kazakh well reads the `kk` texts in `public/i18n.js` and corrects them. Put this into its own small pull request from the branch `kazakh-texts`.
