#!/bin/bash
# Wallet and site in one container, for hosts that run a single container and
# may wipe its disk at any time, such as Render's free plan. See render.yaml.
#
# Needs OVERPAY_TOKEN, SYBYR_UFVK (viewing key of the merchant wallet) and
# BIRTHDAY (block height at which that wallet was made). The merchant's spending
# key is never here, and the wallet is rebuilt from the chain after a restart.
#
# With DEMO_SEED, the seed phrase of a small testnet wallet, visitors without a
# wallet can have the example contract paid from it. See demo-payer.js.
set -euo pipefail
umask 077

for name in OVERPAY_TOKEN SYBYR_UFVK BIRTHDAY; do
  if [ -z "${!name:-}" ]; then echo "$name is not set" >&2; exit 78; fi
done

cd "$(dirname "$0")/.."
scripts/wallet.sh init shop
unset SYBYR_UFVK
# A wallet that has just started reads the chain and gives out no addresses for a
# minute. Customers get these meanwhile, so nobody waits for it.
export ADDRESS_FILE=$SYBYR_HOME/addresses.txt
scripts/wallet.sh addresses shop > "$ADDRESS_FILE" || echo "No addresses in advance, the wallet will make them" >&2
if [ -n "${DEMO_SEED:-}" ]; then
  SYBYR_SEED=$DEMO_SEED scripts/wallet.sh init customer
  export DEMO_PAYMENTS_PER_DAY=${DEMO_PAYMENTS_PER_DAY:-40}
  # `nice`: the page answers first, then the shop's wallet, then this one, whose
  # proofs would otherwise take the whole processor for half a minute.
  export DEMO_WALLET_COMMAND="nice -n 19 scripts/wallet.sh run customer"
  unset DEMO_SEED
fi

# The wallet has no use for the keys to the AI.
env -u OVERPAY_TOKEN -u BACKUP_AI_KEY nice -n 5 scripts/wallet.sh run shop &
WALLET_PID=$!

export ZECD_URL=http://127.0.0.1:18234 ZECD_USER=sybyr
# Signs what a customer's browser keeps, so a lost order can come back. Made from
# the token if it is not set, because it must stay the same after the disk is wiped. With
# its own value, a new token does not make the orders that are open right now unreadable.
TICKET_SECRET=${TICKET_SECRET:-$(printf 'sybyr-tickets:%s' "$OVERPAY_TOKEN" | sha256sum | cut -d' ' -f1)}
export TICKET_SECRET
until ZECD_PASSWORD=$(cat "$SYBYR_HOME/wallets/rpc-password" 2>/dev/null) && [ -n "$ZECD_PASSWORD" ]; do
  kill -0 "$WALLET_PID" 2>/dev/null || { echo "The wallet did not start" >&2; exit 1; }
  sleep 0.2
done
export ZECD_PASSWORD
until (: < /dev/tcp/127.0.0.1/18234) 2>/dev/null; do
  kill -0 "$WALLET_PID" 2>/dev/null || { echo "The wallet did not start" >&2; exit 1; }
  sleep 0.5
done

# Render's proxy overwrites this header, so a visitor cannot pretend to be others.
export HOST=0.0.0.0 VISITOR_HEADER=cf-connecting-ip TEMPORARY=yes
# While the project is being judged nobody should wait for a sleeping site.
export KEEP_AWAKE_UNTIL=${KEEP_AWAKE_UNTIL:-2026-12-31}
node src/server/index.js &
SITE_PID=$!

# If either of the two stops, the container stops, and the host starts it again.
trap 'kill "$SITE_PID" "$WALLET_PID" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
wait -n "$SITE_PID" "$WALLET_PID"
