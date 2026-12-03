#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# Rasid Network Bootstrapper for NPCI Drunix / Hyperledger Fabric 2.5.x
# Automatically checks for NPCI Drunix container images and falls back to
# stock hyperledger/fabric-peer:2.5.9 + fabric-orderer:2.5.9 if unavailable.
# ---------------------------------------------------------------------------

CHANNEL_NAME="${FABRIC_CHANNEL_NAME:-rasid-msme-channel}"
CC_NAME="${FABRIC_CHAINCODE_NAME:-receivable_token}"
CC_VERSION="1.0"
CC_SEQUENCE="1"

echo "[Rasid Network] Checking for NPCI Drunix 2.5.x images..."
if docker image inspect npci/drunix-peer:2.5.0 >/dev/null 2>&1; then
  export DRUNIX_PEER_IMAGE="npci/drunix-peer:2.5.0"
  export DRUNIX_ORDERER_IMAGE="npci/drunix-orderer:2.5.0"
  echo "[Rasid Network] Found native NPCI Drunix images ($DRUNIX_PEER_IMAGE)"
else
  export DRUNIX_PEER_IMAGE="hyperledger/fabric-peer:2.5.9"
  export DRUNIX_ORDERER_IMAGE="hyperledger/fabric-orderer:2.5.9"
  echo "[Rasid Network] Native Drunix images not found locally -> using stock Fabric 2.5.9 fallback ($DRUNIX_PEER_IMAGE)"
fi

echo "[Rasid Network] Validating Private Data Collection config (network/collections_config.json)..."
node -e "const cfg = require('./network/collections_config.json'); if (!Array.isArray(cfg) || cfg[0].name !== 'pdc_invoice_details') process.exit(1); console.log('  -> PDC policy verified:', cfg[0].policy);"

echo "[Rasid Network] Network configuration and collections_config.json ready for channel '${CHANNEL_NAME}'."
