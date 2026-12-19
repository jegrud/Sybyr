// Confirms that the Overpay key in .env works. Reading the balance is free.
// The key itself is never printed.

import { OverpayClient } from '../src/server/overpay.js';

try {
  const client = new OverpayClient({ token: process.env.OVERPAY_TOKEN?.trim() });
  const cents = await client.balanceCents();
  console.log(`Overpay key works. Balance: $${(cents / 100).toFixed(2)}`);
} catch (error) {
  console.error(`Overpay check failed: ${error.message} (${error.code ?? error.name})`);
  process.exitCode = 1;
}
