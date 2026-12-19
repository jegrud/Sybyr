# The real Sybyr on Zcash testnet: the zecd wallet and the server in one image.
# compose.yaml runs it as separate containers. See "With Docker" in README.md.

# Official image, pinned by version and digest (multi-arch: amd64 and arm64).
FROM node:22.24.0-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS base

# zecd comes from scripts/wallet.sh, which refuses a download whose checksum
# differs from the one written in the script.
FROM base AS zecd
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*
COPY scripts/wallet.sh /tmp/wallet.sh
RUN ZECD=/opt/zecd/zecd bash /tmp/wallet.sh install

FROM base
# zecd checks the certificate of the light server against the system's list,
# which the slim image does not have.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# Optional packages are only for rendering PDFs in Node, which the server never does.
RUN npm ci --omit=optional --ignore-scripts && npm cache clean --force
COPY public public
COPY src src
COPY samples samples
COPY scripts scripts
COPY --from=zecd /opt/zecd/zecd /usr/local/bin/zecd
# Named volumes take the owner of the folder they are first mounted on, so
# these belong to the unprivileged user. /app/.env points to a file that the
# app container writes into memory at start, with the wallet's RPC password:
# then `npm start` and `npm run pay` find it as they do outside Docker.
RUN mkdir -p /sybyr/wallets/shop /sybyr/wallets/customer /data /run/sybyr \
  && chown -R node:node /sybyr /data /run/sybyr \
  && ln -s /run/sybyr/env /app/.env
ENV SYBYR_HOME=/sybyr ZECD=/usr/local/bin/zecd DATA_DIR=/data
USER node
