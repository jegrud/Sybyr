#!/bin/bash
# Runs the zecd wallets Sybyr needs on Zcash testnet (Linux or WSL).
#
#   scripts/wallet.sh install         download zecd and verify its checksum
#   scripts/wallet.sh init merchant   create the wallet that receives payments
#   scripts/wallet.sh run  merchant   start it, RPC on 127.0.0.1:18232
#   scripts/wallet.sh init shop       a copy of the merchant wallet that can see
#                                     payments and read memos, but not spend
#   scripts/wallet.sh run  shop       start it, RPC on 127.0.0.1:18234
#   scripts/wallet.sh addresses shop  1000 fresh addresses, without a running wallet
#   scripts/wallet.sh init customer   optional second wallet, to pay in tests
#   scripts/wallet.sh run  customer   start it, RPC on 127.0.0.1:18233
#
# zecd has to be 0.11.0-rc1 or later: since NU8, payments sent by older versions
# are rejected by the network. https://github.com/zecrocks/zecd/releases
#
# The server is safest with `shop`: it holds only a viewing key, so breaking into
# the server does not give access to the money, and the merchant's seed phrase
# can live on another computer. Only automatic top-ups need `merchant`.
#
# Everything is kept in $SYBYR_HOME (default ~/sybyr), outside the repository.
set -euo pipefail
umask 077

SYBYR_HOME=${SYBYR_HOME:-$HOME/sybyr}
ZECD=${ZECD:-$SYBYR_HOME/bin/zecd}
ACTION=${1:-}
WALLET=${2:-}

usage() { echo "usage: $0 install | init|run|addresses merchant|shop|customer" >&2; exit 2; }

install_zecd() {
  local version=0.11.0-rc1 arch sum name work
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) arch=amd64 sum=ec47faf897bc0a0319e21d823424e368c3a3a4f1fa345ba6cde7a33cc1c348d9 ;;
    Linux-aarch64) arch=arm64 sum=8fefeb87f0843532b403f14fc9bebf259c5a97389bb1e019e8760ab3b66e9e33 ;;
    *) echo "zecd has no ready build for $(uname -sm). Use Linux or WSL." >&2; exit 1 ;;
  esac
  name=zecd-$version-linux-$arch
  work=$(mktemp -d)
  # Expanded now: the variable is gone by the time the script exits.
  trap "rm -rf '$work'" EXIT
  echo "Downloading $name (66 MB)..."
  curl -fSL --retry 3 --progress-bar -o "$work/zecd.tar.gz" \
    "https://github.com/zecrocks/zecd/releases/download/v$version/$name.tar.gz"
  # The expected checksum is written here, so a swapped download is refused.
  echo "$sum  $work/zecd.tar.gz" | sha256sum --check --quiet
  tar -xzf "$work/zecd.tar.gz" -C "$work"
  mkdir -p "$(dirname "$ZECD")"
  install -m 0755 "$work/$name/zecd" "$ZECD"
  echo "Installed $("$ZECD" --version) to $ZECD"
}

if [ "$ACTION" = install ]; then install_zecd; exit; fi

case "$WALLET" in
  merchant) PORT=18232 ;;
  customer) PORT=18233 ;;
  shop) PORT=18234 ;;
  *) usage ;;
esac

DATA=$SYBYR_HOME/wallets/$WALLET
SEED=$SYBYR_HOME/wallets/$WALLET.seed.txt
PASSWORD_FILE=$SYBYR_HOME/wallets/rpc-password
COMMON=(--datadir "$DATA" --testnet --server zecrocks)
mkdir -p "$DATA"

# The viewing key comes from the merchant wallet on this computer, or from
# SYBYR_UFVK when that wallet lives elsewhere. It shows all payments, so it is
# not printed. Without the block height at which the merchant wallet was made
# (BIRTHDAY), zecd would scan years of blocks first.
init_shop() {
  local ready=$DATA/ready merchant=$SYBYR_HOME/wallets/merchant key birthday=${BIRTHDAY:-}
  if [ -e "$ready" ]; then echo "shop already exists, left unchanged"; return; fi
  if [ -z "$birthday" ] && [ -z "${SYBYR_UFVK:-}" ]; then
    birthday=$(sed -nE 's/^birthday *= *([0-9]+) *$/\1/p' "$merchant/default/keys.toml")
  fi
  key=${SYBYR_UFVK:-$("$ZECD" --datadir "$merchant" --testnet --server zecrocks \
    export-ufvk --wallet default)}
  "$ZECD" "${COMMON[@]}" init --wallet default --ufvk "$key" ${birthday:+--birthday "$birthday"} > /dev/null
  touch "$ready"
  echo "shop created. It can see payments to the merchant wallet, but not spend them"
}

if [ "$ACTION $WALLET" = "init shop" ]; then init_shop; exit; fi

case "$ACTION" in
  init)
    if [ -s "$SEED" ]; then echo "$WALLET already exists, left unchanged"; exit 0; fi
    if [ -n "${SYBYR_SEED:-}" ]; then
      # Restores a wallet from its seed phrase, starting at the block BIRTHDAY.
      ZECD_MNEMONIC=$SYBYR_SEED "$ZECD" "${COMMON[@]}" init --wallet default --restore \
        ${BIRTHDAY:+--birthday "$BIRTHDAY"} > /dev/null
      echo "restored from SYBYR_SEED" > "$SEED"
      echo "$WALLET restored"
      exit 0
    fi
    # The seed phrase is printed once, so it goes straight to a private file.
    "$ZECD" "${COMMON[@]}" init --wallet default > "$SEED.new"
    mv "$SEED.new" "$SEED"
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
  addresses)
    # Numbered from the time of day on, far above the numbers the running wallet
    # gives out, so no address is ever made twice.
    "$ZECD" "${COMMON[@]}" derive-address --index "$(date +%s)000" --count 1000 2>/dev/null | grep -E '^utest1[a-z0-9]+$'
    ;;
  *) usage ;;
esac
