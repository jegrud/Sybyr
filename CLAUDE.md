# Sybyr: rules for everyone working on this repository

These rules hold for people and for every AI assistant, Claude, Codex or another.

Sybyr reviews contracts with AI without learning who the customer is. The browser hides personal data and encrypts the contract; the decryption key travels in the memo of a shielded Zcash payment. Built for Zcash Build Weekend. **Submission deadline: Sunday, December 20, 2026, 23:59 Astana time (UTC+5). No new features after 18:00 that day.**

## Who does what

| Who | Tasks | Branches |
| --- | --- | --- |
| Claude 1 (teammate) | `docs/tasks/7-letter.md`, then `docs/tasks/9-pay-the-rest.md` | `letter`, `pay-the-rest` |
| Second teammate, with ChatGPT or Codex | `docs/tasks/8-what-was-sent.md` | `what-was-sent` |
| Coordinator (repository owner) | reviews, tests and merges everything; wallets, Docker, devices and real payments; the demo payment; video and submission | `main` |

Teammates need only Node.js and Git. They check their work with `npm test` and `npm run dev`; wallets, keys, Docker and phones are the coordinator's part.

The assistants do not talk to each other directly. What the other side needs to know goes into the pull request.

## Working in parallel

- One task, one branch, one pull request. Task briefs are in `docs/tasks/`.
- Never push to `main`. The coordinator reviews pull requests and merges them.
- Change only the files listed in your task. If you need another file, say so in the pull request instead of editing it.
- Start from a fresh `main`, and merge `main` into your branch before you open the pull request.
- Push at least once an hour, so no work exists on one computer only.
- A pull request says what changed, how it was checked, and what is not done.

## Commands

```
npm install
npm test          all tests, no keys or wallet needed
npm run dev       the site at http://localhost:3100 with a SIMULATED wallet and AI
npm start         the real thing, needs .env and a running zecd wallet
```

## Rules that must never break

1. The order key is never sent to the server, logged, or written to disk. One exception: the demo payment for our own unchanged example, see `src/server/demo-payer.js`, and the page says so.
2. Hidden values (the `entries` from `redact`) never leave the browser.
3. The page loads nothing from other sites: no CDN, web fonts or analytics. The Content-Security-Policy enforces this, do not loosen it beyond what your task allows.
4. Text from documents and from the AI goes into the page with `textContent`, never `innerHTML`.
5. No secrets in the repository: `.env`, keys, seed phrases, real contracts, real people's data. Samples and tests use invented data only.
6. Say only what is true. Anything simulated is labelled as simulated, in the code, the interface and the README.

## Code

- Plain JavaScript modules, no build step, no framework. A new dependency needs a reason in the pull request and an exact version.
- `src/shared/` runs in the browser and in Node: web APIs only.
- Amounts are `BigInt` zatoshis. Never use floating point for money.
- Every behaviour change comes with a test, including the failure cases.
- Interface texts live in `public/i18n.js`, and every key exists in `ru`, `kk` and `en`.
- Comments explain why, not what.
