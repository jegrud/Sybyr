#!/bin/bash
# Runs the zecd wallets Sybyr needs on Zcash testnet (Linux or WSL).
#
#   scripts/wallet.sh init merchant   create the wallet that receives payments
#   scripts/wallet.sh run  merchant   start it, RPC on 127.0.0.1:18232
#   scripts/wallet.sh init customer   optional second wallet, to pay in tests
#   scripts/wallet.sh run  customer   start it, RPC on 127.0.0.1:18233
#
# Needs zecd 0.11.0-rc1 or later: since NU8, payments sent by older versions are
# rejected by the network. https://github.com/zecrocks/zecd/releases
#
# Everything is kept in $SYBYR_HOME (default ~/sybyr), outside the repository.
set -euo pipefail
umask 077

SYBYR_HOME=${SYBYR_HOME:-$HOME/sybyr}
ZECD=${ZECD:-$SYBYR_HOME/bin/zecd}
ACTION=${1:-}
WALLET=${2:-}

case "$WALLET" in
  merchant) PORT=18232 ;;
  customer) PORT=18233 ;;
  *) echo "usage: $0 init|run merchant|customer" >&2; exit 2 ;;
esac

DATA=$SYBYR_HOME/wallets/$WALLET
SEED=$SYBYR_HOME/wallets/$WALLET.seed.txt
PASSWORD_FILE=$SYBYR_HOME/wallets/rpc-password
COMMON=(--datadir "$DATA" --testnet --server zecrocks)
mkdir -p "$DATA"

case "$ACTION" in
  init)
    if [ -s "$SEED" ]; then echo "$WALLET already exists, left unchanged"; exit 0; fi
    # The seed phrase is printed once, so it goes straight to a private file.
    "$ZECD" "${COMMON[@]}" init --wallet default > "$SEED"
    echo "$WALLET created. Seed phrase saved to $SEED (do not share it)"
    ;;
  run)
    # Both wallets share one random password. `ln` keeps the first one written.
    if [ ! -s "$PASSWORD_FILE" ]; then
      head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$PASSWORD_FILE.$$"
      ln "$PASSWORD_FILE.$$" "$PASSWORD_FILE" 2>/dev/null || true
      rm -f "$PASSWORD_FILE.$$"
    fi
    ZECD_RPC_PASSWORD=$(cat "$PASSWORD_FILE")
    export ZECD_RPC_PASSWORD
    exec "$ZECD" "${COMMON[@]}" --rpcuser sybyr --rpcbind 127.0.0.1 --rpcport "$PORT"
    ;;
  *) echo "usage: $0 init|run merchant|customer" >&2; exit 2 ;;
esac
