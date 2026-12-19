# Task 9: pay the rest

**Branch:** `pay-the-rest` · **Who:** Claude 1, after task 7 · **Why:** today somebody who sends too little has to send the full price again and loses the first payment. A real shop would ask for the difference.

## Result

Several payments with the right memo add up. While the sum is below the price, the page says how much arrived and shows a new amount, link and QR code for the rest.

## Requirements

- `src/server/payments.js`: the order is paid when the **confirmed** outputs with the right memo on the right address reach the price together. Each output counts once, also when the wallet reports it again after a restart or a small reorganisation. Outputs without our memo, or with the key of another order, never count.
- `GET /api/orders/:id` gains `receivedZatoshis`, confirmed and unconfirmed together, as a string.
- The page shows what arrived and what is missing. The link for the rest uses the same address and the same memo. Amounts are BigInt zatoshis.
- Overpaying stays accepted. Nothing is refunded, and the page does not promise it.
- The totals of the service count what really arrived, not the price.

## Files you may change

`src/server/payments.js`, `src/server/worker.js`, `src/server/app.js` (only `readOrder`), `public/app.js` (only the payment step), `public/i18n.js` (only `state_underpaid` and new keys that start with `rest`), `README.md` (only the sentence about underpayments in the limitations), `scripts/dev-server.js` if needed, and `test/`.

## Check before the pull request

Tests: two and three partial payments, the same output reported twice, a restart between the payments, one confirmed and one unconfirmed part, a part with a foreign key. By hand in `npm run dev`: lower the `amount` in the link before pasting it into the terminal, then pay the link for the rest.
