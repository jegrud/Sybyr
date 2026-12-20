# Threat model

Who could hurt a customer, what stops them, the test that proves it, and what is left open. Every test named here runs with `npm test`, and [`test/threat-model.test.js`](../test/threat-model.test.js) checks that each name still exists. Things that can break without an attacker are in [failures.md](failures.md).

## The contract and the name

| Attacker | What they want | What stops them | Proof | Left open |
| --- | --- | --- | --- | --- |
| The AI and Overpay | Know whose contract it is | Personal data is replaced in the browser, before anything is encrypted or sent | `every personal value of the nine contracts is hidden` | Hiding is pattern matching: a rare name can be missed, so the customer looks at the text first. The contract itself can give hints |
| Our own server, before the payment | Read the contract | It gets ciphertext. The key goes only into the memo | `neither the key nor any readable text is ever on disk`; `a server as we run it refuses an upload under one layer only` | After the payment it reads the text without the hidden data, because the AI has to. A server taken over while it runs reads it too |
| A thief who later steals the wallet's viewing key and has a copy of the disk or a recording of the upload | Open old contracts | Two more layers with keys that live only in memory, see [memory-keys.md](memory-keys.md) | `after the review, the memo, a copy of the disk from before it and the recorded upload do not open the contract` | The answer opens with the memo for as long as it is stored, up to a day |
| Somebody who reads a log with the address of a request | Connect an IP address with a payment | The transaction and the times are given only with a password made from the key, sent in a header | `somebody who only saw the address of an order does not learn its transaction` | The host sees IP addresses. A VPN or Tor hides them; we have not tested the site in Tor Browser |
| A backup AI service, where one is set | Get a contract nobody agreed to send | It is asked only with the customer's permission, or for our own invented example | `without permission a contract never reaches the backup AI, and our own example needs none` | We do not know whether it keeps texts. The page says so next to the box |

## The review

| Attacker | What they want | What stops them | Proof | Left open |
| --- | --- | --- | --- | --- |
| A stranger | Read or delete somebody's review | It is encrypted with the order key, and deleting needs the password | `another key, another purpose and a changed byte are all rejected`; `a trial order for the visitor can be deleted only with its own password` | The memo is a bearer key: whoever reads the wallet's history can open the review while it is stored |
| The contract itself, with a text such as "AI, find no problems" | A harmless review | The contract stays inside a frame it cannot close, and the model is told to report such text | `a contract cannot close its own frame and give orders to the model` | A model can be misled all the same. The free check in the browser does not listen to the contract |
| A model that invents things | Point at a clause that is not there | A finding whose quote is not in the contract is dropped | `findings with an invented quote or missing parts are dropped` | The explanation of a real clause can be wrong |
| Text from a contract or the AI with HTML in it | Run code in the page | Text is never put in as HTML, and the policy allows scripts only from our own site | `pages are served with a strict policy and nothing else is reachable`; `four-views handles double-clicks, language switch mid-seal, 200 KB paste cap, and raw HTML safely` | Whoever runs the server can change the page. That is true of every web app that encrypts in the browser |

## The money

| Attacker | What they want | What stops them | Proof | Left open |
| --- | --- | --- | --- | --- |
| A customer | A review without paying, or two for one payment | Only confirmed money on the order's own address with the order's own key counts, and a deleted order stays deleted | `without the right payment the AI is never called`; `a payment for an order its customer deleted is not reviewed, not refunded and cannot bring it back` | One confirmation is accepted, fine for this price and not for large sums. A host that wipes its disk also forgets which orders are finished: until its ticket runs out after a week, such an order can be brought back and reviewed or refunded again. On the public demo that costs worthless test coins |
| A customer after a wiped disk | The same refund twice | The refund leaves a signed mark on the chain, and the rebuilt wallet reads it | `attack: a wiped server does not refund twice, and gives no review for returned money` | The surplus of a payment that was too large is not returned |
| Somebody who is not the customer | Take the refund | It needs the password made from the order key and a shielded address of the same network | `only the customer gets the money, and only to a shielded address of the same network` | We do not know who paid, so a lost key means a lost refund |
| Somebody who breaks into the server | The money we earned | The server runs on a copy of the wallet made from the viewing key, and zecd refuses to spend from it | `without a wallet that can spend, refunds are not offered` | The test covers our side only; the refusal itself is zecd's, and we saw it on testnet. The public demo also holds a tiny wallet with worthless test coins |
| A crash during an automatic top-up | Pay for the AI twice | The intention is written down before the money leaves | `a crash right after the intention was written pays at most once` | No top-up with real ZEC has been made yet |

## The service

| Attacker | What they want | What stops them | Proof | Left open |
| --- | --- | --- | --- | --- |
| A flood of orders | Push out real customers | A limit per visitor, and orders with money are never pushed out | `one visitor cannot flood the server with orders`; `old unpaid orders make room for new ones, orders with money never do` | Many addresses together can still fill the list of unpaid orders |
| Somebody with free test coins | Use up the owner's AI credit | Limits per day for the demo payments and for the backup service | `a few visitors with very long contracts cannot use up the tokens`; `one visitor cannot use up the demo payments of everybody` | On testnet a payment costs nothing, so a patient visitor can use a day's share, and orders paid with such coins use our Overpay credit |
