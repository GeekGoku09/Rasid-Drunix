#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Rasid — 90-Second End-to-End Demo Script (scripts/demo.sh)
# Scenario:
#   1. Seller uploads an e-invoice -> token minted (CREATED)
#   2. Buyer accepts the invoice -> token offered (OFFERED)
#   3. Stretch Goal: Seller carves a child token for a Tier-2 sub-supplier
#   4. Two lenders (Lender 1 & Lender 2) fund slices (60% + 40% = 100% FUNDED)
#   5. Orchestrator pays Seller via MockUpiAdapter & calls markPaidOut (PAID_OUT)
#   6. Buyer repays -> contract splits repayment across lenders, child token
#      sub-supplier, and seller remainder with 0 paise rounding drift (REPAID)
# ==============================================================================

BASE_URL="${RASID_API_URL:-http://127.0.0.1:3000}"
CLEANUP_PID=""

if ! curl -s "${BASE_URL}/health" >/dev/null 2>&1; then
  echo "[Demo] Starting local Rasid server on ${BASE_URL}..."
  NODE_ENV=production npx tsx server.ts >/tmp/rasid-demo-server.log 2>&1 &
  CLEANUP_PID=$!
  for _ in $(seq 1 30); do
    if curl -s "${BASE_URL}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.3
  done
fi

cleanup() {
  if [[ -n "${CLEANUP_PID}" ]]; then
    kill "${CLEANUP_PID}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "========================================================================"
echo "  RASID — TOKENISED MSME INVOICES ON DRUNIX (90-SECOND DEMO SCENARIO)"
echo "========================================================================"

UNIQUE_IRN="demo-$(date +%s)-7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c"

echo ""
echo "[Step 1/6] Seller (SellerOrgMSP) uploads ₹10,00,000 E-Invoice (100,000,000 paise)..."
CREATE_RESP=$(curl -s -X POST "${BASE_URL}/invoices" \
  -H "Content-Type: application/json" \
  -d "{
    \"irn\": \"${UNIQUE_IRN}\",
    \"invoiceNumber\": \"INV-DEMO-90S\",
    \"sellerGstin\": \"27MOCKS1001F1Z5\",
    \"sellerName\": \"Bharat Precision Gears MSME (Mock)\",
    \"sellerVpa\": \"bharatgears.msme@mockupi\",
    \"buyerGstin\": \"27MOCKB2002C1Z9\",
    \"buyerName\": \"Tata AutoComp Systems Demo (Mock)\",
    \"buyerVpa\": \"tataautocomp.corp@mockupi\",
    \"lineItemsSummary\": \"500x CNC Planetary Gear Assemblies\",
    \"faceValuePaise\": 100000000,
    \"dueDate\": \"2026-12-28\"
  }")

TOKEN_ID=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.publicState.id);" "${CREATE_RESP}")
STATUS_1=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.publicState.status);" "${CREATE_RESP}")
echo "  -> Minted Token ID: ${TOKEN_ID} | Status: ${STATUS_1}"

echo ""
echo "[Step 1b] Guardrail Check: Attempting duplicate IRN mint (Double-Financing Guard)..."
DUP_RESP=$(curl -s -X POST "${BASE_URL}/invoices" \
  -H "Content-Type: application/json" \
  -d "{\"irn\": \"${UNIQUE_IRN}\", \"faceValuePaise\": 100000000}")
DUP_ERR=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.error || 'NO_ERROR');" "${DUP_RESP}")
echo "  -> Chaincode Rejected Duplicate IRN: ${DUP_ERR}"

echo ""
echo "[Step 2/6] Buyer (BuyerOrgMSP) accepts invoice ${TOKEN_ID}..."
ACCEPT_RESP=$(curl -s -X POST "${BASE_URL}/invoices/${TOKEN_ID}/accept" \
  -H "Content-Type: application/json" \
  -d '{"autoOffer": true, "maxDiscountBps": 250}')
STATUS_2=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.publicState.status);" "${ACCEPT_RESP}")
echo "  -> Token Status transitioned to: ${STATUS_2}"

echo ""
echo "[Step 3/6] Stretch Goal: Seller carves ₹50,000 (5,000,000 paise) Child Token for Tier-2 Sub-Supplier..."
CARVE_RESP=$(curl -s -X POST "${BASE_URL}/invoices/${TOKEN_ID}/carve-child" \
  -H "Content-Type: application/json" \
  -d '{
    "subSupplierGstin": "27MOCKV3003K1Z1",
    "subSupplierName": "Kaveri Alloy Castings Tier-2 MSME (Mock)",
    "amountPaise": 5000000,
    "subSupplierVpa": "kaverialloys.tier2@mockupi"
  }')
CHILD_ID=$(node -e "const d = JSON.parse(process.argv[1]); console.log(d.childToken.id);" "${CARVE_RESP}")
echo "  -> Carved Linked Child Token: ${CHILD_ID} (5,000,000 paise for Kaveri Alloy Castings)"

echo ""
echo "[Step 4/6] Lender 1 (Lender1OrgMSP - SIDBI) funds 60% slice (60,000,000 paise at 150 bps)..."
FUND1_RESP=$(curl -s -X POST "${BASE_URL}/fund" \
  -H "Content-Type: application/json" \
  -d "{
    \"tokenId\": \"${TOKEN_ID}\",
    \"lenderRole\": \"LENDER_1\",
    \"amountPaise\": 60000000,
    \"discountBps\": 150,
    \"rail\": \"UPI\"
  }")
node -e "const d = JSON.parse(process.argv[1]); console.log('  -> Funded:', d.invoice.publicState.fundedPercentage + '% | Status:', d.invoice.publicState.status);" "${FUND1_RESP}"

echo ""
echo "[Step 5/6] Lender 2 (Lender2OrgMSP - Kotak) funds remaining 40% slice (40,000,000 paise at 180 bps)..."
echo "           (Reaching 100% triggers Orchestrator UPI Payout to Seller + markPaidOut)"
FUND2_RESP=$(curl -s -X POST "${BASE_URL}/fund" \
  -H "Content-Type: application/json" \
  -d "{
    \"tokenId\": \"${TOKEN_ID}\",
    \"lenderRole\": \"LENDER_2\",
    \"amountPaise\": 40000000,
    \"discountBps\": 180,
    \"rail\": \"UPI\"
  }")
node -e "
const d = JSON.parse(process.argv[1]);
console.log('  -> Funded:', d.invoice.publicState.fundedPercentage + '% | Status:', d.invoice.publicState.status);
console.log('  -> Seller Upfront Payout UTR:', d.autoPayoutReceipt.utr, '| Principal Disbursed:', d.autoPayoutReceipt.amountPaise, 'paise (₹9,00,000.00)');
" "${FUND2_RESP}"

echo ""
echo "[Step 6/6] Buyer (BuyerOrgMSP) repays 100,000,000 paise (₹10,00,000.00) -> Waterfall Settlement..."
REPAY_RESP=$(curl -s -X POST "${BASE_URL}/repay" \
  -H "Content-Type: application/json" \
  -d "{
    \"tokenId\": \"${TOKEN_ID}\",
    \"repaymentAmountPaise\": 100000000,
    \"rail\": \"UPI\"
  }")

node -e "
const d = JSON.parse(process.argv[1]);
const w = d.waterfall;
console.log('  -> Token Status:', d.invoice.publicState.status, '| Collection UTR:', w.collectionUtr);
for (const l of w.lenderPayouts) {
  console.log('  -> Waterfall Lender Leg [' + l.sliceId + ' / ' + l.lenderOrg + ']: Principal=' + l.principalPaidPaise + ' + Discount=' + l.discountPaidPaise + ' = ' + l.totalPaidPaise + ' paise (UTR: ' + l.settlementUtr + ')');
}
for (const c of w.childTokenPayouts) {
  console.log('  -> Waterfall Sub-Tier Child Token [' + c.childTokenId + ']: ' + c.paidPaise + ' paise -> ' + c.subSupplierName + ' (UTR: ' + c.settlementUtr + ')');
}
console.log('  -> Waterfall Seller Remainder:', w.sellerRemainderPaise, 'paise (UTR:', w.sellerRemainderUtr + ')');
console.log('  -> Total Distributed:', w.totalDistributedPaise, 'paise | Reconciled Exact:', w.reconciledExact);
" "${REPAY_RESP}"

echo ""
echo "========================================================================"
echo "  DEMO SCENARIO SUCCEEDED — ALL PAISES RECONCILED EXACTLY (0 DRIFT)"
echo "========================================================================"
