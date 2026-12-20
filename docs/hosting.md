# Hosting: Docker, the wallet, and the public demo

The short version is in [the README](../README.md#5-running-the-project). This page has every way to run the real thing.

## The real thing, with Docker

The shortest way, and the only one on macOS. You need Docker with Compose and an [Overpay developer key](https://overpay.com/account/api_keys) with a few cents of credit.

```bash
cp .env.example .env      # put the Overpay key after OVERPAY_TOKEN=, nothing else
docker compose up
```

Open http://127.0.0.1:3000. If that port is taken, start with `SYBYR_PORT=3030 docker compose up` and open that port instead. The first start builds the image, which takes a few minutes, and creates the wallets. Later starts take about 10 seconds and keep wallets and orders. `docker compose down -v` deletes everything, including the merchant's seed phrase.

The running containers hold only the viewing key. The seed phrase stays in the volume `merchant`, which no running container mounts, and the wallet's RPC port is not reachable from outside.

To pay from a test wallet inside Docker:

```bash
docker compose --profile customer up                        # in its own terminal
docker compose exec app npm run pay                         # an address for the faucet
docker compose exec app npm run pay -- "zcash:utest1..."    # pays the link from the page
```

## The real thing, without Docker

You need:

- Linux or WSL on x86-64 or ARM64, for the zecd wallet. Node can run on Windows next to it.
- An [Overpay developer key](https://overpay.com/account/api_keys) with a few cents of credit. Set a spend limit on it.

Run the `scripts/wallet.sh` commands in a Linux or WSL terminal, inside the `Sybyr` folder. In WSL, a folder cloned in Windows is under `/mnt/c/...`, for example `cd "/mnt/c/Users/<you>/Desktop/Sybyr"`.

```bash
scripts/wallet.sh install          # downloads zecd and verifies its checksum
scripts/wallet.sh init merchant    # the wallet that receives payments
scripts/wallet.sh init shop        # a copy that sees payments but cannot spend
```

1. Start the wallet and leave it running: `scripts/wallet.sh run shop`
2. Copy `.env.example` to `.env`. Put in your Overpay key, and as `ZECD_PASSWORD` the content of `~/sybyr/wallets/rpc-password`, which the first start of the wallet creates. Show it with `cat ~/sybyr/wallets/rpc-password` in the Linux or WSL terminal.
3. Run `npm start` and open http://localhost:3000.
4. Pay with any testnet wallet that supports memos. Free coins: [faucet.testnet.valargroup.dev](https://faucet.testnet.valargroup.dev).

You can also pay from the command line with a second wallet:

```bash
scripts/wallet.sh init customer
scripts/wallet.sh run customer                      # in its own terminal
npm run pay                                         # shows an address for the faucet
npm run pay -- "zcash:utest1...?amount=...&memo=..."  # pays the link from the page
```

Optional settings in `.env`: `PRICE_KZT` (default 500), `REFUNDS_PER_DAY` (20), `MIN_CONFIRMATIONS` (1), `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR` (data), the `BACKUP_AI` group, which names a service to ask when Overpay refuses every model, and the `TOPUP` group, both described in `.env.example`. Behind a proxy, `VISITOR_HEADER` names the header in which it reports the visitor's address; on a host without a lasting disk, `TICKET_SECRET` lets pages bring lost orders back. [`scripts/start-hosted.sh`](../scripts/start-hosted.sh) sets both.

## A public demo on one server

[`render.yaml`](../render.yaml) and [`scripts/start-hosted.sh`](../scripts/start-hosted.sh) run wallet and site in a single container, for example on Render's free plan. The server gets a viewing key and never the merchant's seed phrase. It also holds a second, tiny wallet with worthless test coins, which pays for the example when a visitor has no wallet and sends refunds. That wallet runs for a minute when the server starts and during a payment, works through one payment at a time, and has a daily limit, which starts over when the server restarts. Such a host puts a site to sleep after 15 minutes without visitors, so until the end of December 2026 the site opens its own page every ten minutes ([`src/server/awake.js`](../src/server/awake.js)). It may also wipe its disk at any time: the wallet rebuilds itself from the chain in about a minute, orders are taken meanwhile with addresses prepared from the viewing key, an open page brings its order back, and finished reviews are lost, which the page says. An order whose tab was closed before the review is lost as well. It runs our live site, https://sybyr.onrender.com, where a real order took 66 seconds from start to review. In our test under the limits of that plan it used about 70 MB of memory at rest and 342 MB at most, while the demo wallet was paying.

## Repository map

| Path | Content |
| --- | --- |
| `public/` | The page: hiding, encryption, payment, report |
| `src/shared/` | Code used by both browser and server: envelope, payment link, hiding |
| `src/server/` | Orders, payment watcher, contract review, top-ups, Overpay and zecd clients |
| `scripts/` | Wallet setup, live checks, simulated server |
| `test/` | Automated tests |
| `eval/` | Contracts and results of the review exam |
