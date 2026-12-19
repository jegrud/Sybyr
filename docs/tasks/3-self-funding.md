# Task 3: the service pays for its own AI

**Branch:** `self-funding` · **Why:** the Overpay Challenge gives bonus points to a project that earns enough to fund its own inference.

## Result

When the Overpay credits run low, the server sends part of the ZEC it earned to the account's Overpay allowance address. It can never send more than the configured limits, and it is off by default.

## Facts

- Guide: https://overpay.com/docs/guides/self-funding-agent
- `GET /api/v1/merchant_credits/allowance_address` returns `{ coin, address, payment_uri, required_confirmations, balance_cents }`. The address never changes, and whatever arrives there is credited.
- zecd sends with `sendtoaddress "address" "amount"`. If that call times out, the payment may still have gone out: look in `listtransactions` before ever sending again.
- Overpay credits accept only real ZEC. On testnet nothing can be credited.

## Requirements

- New file `src/server/treasury.js` with the decision logic separated from the sending, so that it can be tested without a wallet.
- Settings in `.env`, documented in `.env.example`: on or off (default off), the balance that triggers a top-up, the amount of one top-up, the most per day, and the reserve that always stays in the wallet.
- Survives a crash at any moment without paying twice: write the intention to disk before sending, and settle an unclear result from the wallet history before doing anything else.
- The allowance address is checked: shielded, right network, and equal to the one seen the first time. If it ever differs, stop and report.
- On testnet it only records what it would have sent, clearly marked as simulated.
- `GET /api/info` gains the totals the page needs: credits left, number and sum of top-ups, and whether they are simulated. The page itself is not part of this task.

## Files you may change

- `src/server/treasury.js` (new), `src/server/index.js`, `src/server/overpay.js`, `src/server/zecd.js`
- `src/server/app.js`: only the `info` function and the parameters it needs
- `.env.example` and `test/`

## Check before the pull request

Tests for: below and above the trigger, the daily limit, the reserve, a timeout whose payment did go out, a timeout whose payment did not, a crash between the two writes, a changed address, and testnet. **No real ZEC is sent during development.**
