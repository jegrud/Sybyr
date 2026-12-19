# Task 5: run everything with one command, and test every push

**Why:** the zecd wallet has no build for macOS or plain Windows, so some judges cannot run the real version at all. With Docker they can. Automatic tests show that the code in the repository works, not only on our computers.

## Part A: Docker

**Branch:** `docker`

Result: on a computer with Docker, on x86-64 and on ARM64 (Apple silicon), these steps are enough to get the real site on testnet:

```bash
cp .env.example .env        # put in the Overpay key, nothing else
docker compose up
```

Requirements:

- zecd comes from `scripts/wallet.sh install`, which checks the pinned checksum. Do not download it in another way and do not use an unofficial image.
- The first start creates the `merchant` wallet and from it the watch-only `shop` wallet (`scripts/wallet.sh init shop`). Only `shop` runs and serves the app, so the running containers cannot spend. The next starts keep both. Wallet, seed phrase, RPC password and orders live in named volumes, never in an image and never in the repository.
- The wallet's RPC port is reachable for the app only, not from the computer or the network outside. The app is published on `127.0.0.1:3000`.
- The seed phrase is never printed to the log.
- The app waits until the wallet answers, and both stop cleanly with Ctrl+C.
- Containers do not run as root. Base images are official and pinned to a version.
- `docker compose --profile customer up` also starts the test customer wallet, so that `npm run pay` can be used from inside the app container.
- With an empty `OVERPAY_TOKEN` the message says clearly what is missing.

Files: `Dockerfile`, `compose.yaml`, `.dockerignore`, one new section "With Docker" in `README.md`. If `scripts/wallet.sh` or `src/server/index.js` need a small change, for example an address to bind to, make it and explain it in the pull request.

Check: a fresh clone, `docker compose up`, one real testnet payment and a review. Then `docker compose down` and `up` again: the wallet is the same one. The app's log says that it cannot spend. Search the images and the logs for the seed phrase and the key.

## Part B: tests on GitHub

**Branch:** `ci`

- `.github/workflows/test.yml`: on every push and pull request, `npm ci --ignore-scripts` and `npm test` with Node 22 and the newest Node, on Linux and Windows. Also `bash -n scripts/wallet.sh` on Linux.
- Read-only permissions, no secrets, actions pinned to a commit, a time limit of 10 minutes.
- If a test turns out to depend on the speed of the machine, make it robust instead of removing it.
