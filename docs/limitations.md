# Limitations in full

The short version is in [section 7 of the README](../README.md#7-project-limitations).

**Incomplete**

- Files: .pdf with a text layer, .docx and plain text. Scans and photos are recognised as such, but not read.
- Refunds have to be asked for, less the network fee, and they need a wallet that can spend: the public demo sends them from its small test wallet, up to 0.005 TAZ each, and with Docker's default setup, whose wallet only watches, they are off. Money that arrives after a refund was asked for, or on an address whose order is gone, is not returned.
- A server that lost its disk does not remember that a customer deleted an order either. Whoever kept the ticket and the encrypted contract can bring the order back within a week; the AI call for it has the same name at Overpay and is not bought twice.
- Checked in Chromium, and the whole path also in Firefox and in WebKit, the engine of Safari, with simulated payments; not on a real iPhone ([what passed](testing.md#other-browsers)). Browsers from before 2023 cannot run the page. The Kazakh texts were written by one AI and corrected by another, and not yet reviewed by a native speaker.
- Docker was checked on x86-64 only. The wallet program also has an ARM64 build, which the image would use.
- It runs on testnet. Mainnet is blocked unless `ALLOW_MAINNET=yes` is set.

**Known risks**

- Hiding personal data is pattern matching. A rare name can be missed, which is why the customer sees the text before it is sent.
- Whoever runs the server could change the page code to leak keys. This is true of every web app that encrypts in the browser.
- Forward secrecy only in part. The memos stay in the wallet, so whoever has its viewing key has the keys of all past orders. Since the [memory keys](memory-keys.md), an old copy of the disk or a recording of the upload no longer opens a contract with them, because that also needs a server key that lived only in memory. Not covered: the answer still opens with the memo alone while it is stored, up to a day after it is ready; a server taken over while it runs sees the keys in its memory; and a host that changes the page can change the key too.
- Overpay keeps the orders placed with it, and its documentation says that long answers may be stored behind a link that needs no sign-in.
- A backup service, where one is set, is a company we did not check: we do not know whether it keeps the texts it gets, or whether the model is the one it names. That is why it is asked only with permission, and never costs Overpay credit.
- One confirmation is accepted, which is reasonable for this price but not for large sums.
- AI can be wrong. The page says so and recommends a lawyer before an important signature.
- Smaller ones: the size of the ciphertext shows how long the contract is; a light server operator sees when our wallet fetches a transaction; the hidden data lives in one browser tab only; zecd 0.11.0-rc1 is a release candidate, the first version that can send since network upgrade NU8.

**Simulated:** `npm run dev`, the automated tests, and automatic top-ups on testnet. **Recorded:** the review of our own example while no model can be reached, marked with its date. Everything else in `npm start` uses the real wallet, network and model.
