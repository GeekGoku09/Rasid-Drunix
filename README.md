# Rasid — Tokenised MSME Receivables on Drunix

**Rasid** is a hackathon prototype for tokenising GSTN-verified MSME e-invoices on an **NPCI Drunix** network (NPCI's open-source, Hyperledger Fabric 2.5.x-compatible permissioned ledger), paired with a swappable **UPI 2.0 / IMPS Payment Adapter** and an atomic **Integer-Paise Waterfall Settlement Engine** (including sub-tier supplier child tokens).

---

## 90-Second Demo Scenario

1. **Seller (`SellerOrgMSP`) uploads an E-Invoice**: Verified via `MockEInvoiceVerifier`; canonical JSON is stored off-chain and only its SHA-256 `docHash` and `irnHash` are committed on-chain via `mintFromEInvoice`. Duplicate IRNs are rejected by the on-chain double-financing guard.
2. **Buyer (`BuyerOrgMSP`) accepts the invoice**: Invokes `acceptInvoice` and offers the `ReceivableToken` for fractional multi-lender funding (`OFFERED`).
3. **Stretch Goal — Sub-Tier Supplier Child Token**: Seller carves a linked child token (`carveChildToken`) from the accepted receivable for a Tier-2 raw-material supplier (*Kaveri Alloy Castings*) so the sub-supplier is paid automatically in the same waterfall.
4. **Two Lenders (`Lender1OrgMSP` & `Lender2OrgMSP`) fund slices**: Lender 1 (SIDBI Factoring Desk) funds a 60% slice at 150 bps; Lender 2 (Kotak Trade Receivables) funds the remaining 40% slice at 180 bps.
5. **Automatic Seller Payout**: Reaching 100% `FUNDED` triggers the Orchestrator to disburse the 90% upfront principal advance to the Seller via `PaymentAdapter.disbursePayout` (with idempotency key, exponential-backoff retries, and UTR reconciliation) and invoke `markPaidOut(tokenId, utr)` (`PAID_OUT`).
6. **Buyer Repayment & Waterfall Split**: Buyer repays the invoice (`POST /repay`). The Orchestrator verifies the collection UTR, invokes `recordRepayment` on the chaincode, and pays each Lender (pro-rata principal + discount), the Tier-2 Child Token Sub-Supplier, and the Seller Remainder with **0 paise rounding drift**.

---

## Architecture Diagram

```mermaid
flowchart TB
  subgraph UI["React + Vite + Tailwind Role Workspace"]
    SellerUI["Seller Desk (SellerOrgMSP)"]
    BuyerUI["Buyer Desk (BuyerOrgMSP)"]
    LenderUI["Lender 1 & 2 Desks (Lender1/2OrgMSP)"]
    FeedUI["Live Drunix Ledger & UTR Event Feed"]
  end

  subgraph Backend["Node.js + TypeScript Backend & Settlement Orchestrator"]
    API["REST API (/invoices, /accept, /fund, /repay, /exposure)"]
    Verifier["MockEInvoiceVerifier (PII Guardrail + SHA-256 docHash)"]
    Orch["RasidOrchestrator (Idempotency + Backoff Retry + UTR Reconcile)"]
    PayAdapter["PaymentAdapter Interface (MockUpiAdapter / NpciSandboxAdapter)"]
    OffChain[("PostgreSQL / Off-Chain Store (Full E-Invoices & UTR Logs)")]
  end

  subgraph Ledger["NPCI Drunix / Hyperledger Fabric 2.5.x Network"]
    CC["ReceivableTokenContract (TypeScript Chaincode)"]
    WorldState[("Public World State (id, irnHash, status, fundedPct, dueDate)")]
    PDC[("Private Data Collection: pdc_invoice_details (Seller, Buyer, Lenders)")]
  end

  SellerUI --> API
  BuyerUI --> API
  LenderUI --> API
  API --> Verifier
  Verifier --> OffChain
  API --> Orch
  Orch --> CC
  Orch --> PayAdapter
  PayAdapter --> OffChain
  CC --> WorldState
  CC --> PDC
  CC -.->|"Chaincode Events"| FeedUI
```

---

## Mocked vs. Real Component Matrix

| Subsystem / Component | Status in Prototype | Implementation Details |
| :--- | :--- | :--- |
| **`ReceivableToken` Chaincode & Waterfall Math** | **REAL** | Implemented in TypeScript (`chaincode/src/receivableToken.ts`). Enforces duplicate IRN guard (`IRN_GUARD_<hash>`), strict MSP role checks, over-funding guard, child token carving (`carveChildToken`), and BigInt Largest-Remainder integer-paise waterfall math. |
| **Drunix / Fabric 2.5 Network & PDC** | **PORTABLE + SIMULATED IN-PROCESS** | Includes full `docker-compose.yml` (with automatic fallback from `npci/drunix-peer:2.5.0` to `hyperledger/fabric-peer:2.5.9`) and `network/collections_config.json` (`pdc_invoice_details`), plus an in-process `DrunixLedgerState` gateway engine so the browser UI and CLI tests run deterministically without external Docker daemons. |
| **GSTN NIC E-Invoice Verification** | **MOCKED (`MockEInvoiceVerifier`)** | Simulates NIC IRP acknowledgment and signature checks, enforces synthetic `MOCK`/`DEMO` GSTIN guardrails (blocking real PAN/Aadhaar patterns), stores full JSON off-chain, and writes only SHA-256 `docHash` and `irnHash` on-chain. |
| **UPI 2.0 / IMPS Payment Switch** | **MOCKED (`MockUpiAdapter`) + STUB (`NpciSandboxAdapter`)** | `MockUpiAdapter` generates synthetic UTRs (`UPI…` / `IMPS…`), simulates switch latency and injectable transient timeouts (`U28`/`U69`), and exercises **real** idempotency key deduplication, exponential backoff retries, and UTR reconciliation. `NpciSandboxAdapter` provides the stub interface for live NPCI partner credentials. |
| **Off-Chain Storage** | **REAL SCHEMA + IN-MEMORY REPO** | `network/postgres/init.sql` defines the PostgreSQL DDL for `offchain_einvoices`, `payment_idempotency_keys`, and `payment_settlements`, mirrored in-memory by `OffChainStore` for zero-dependency execution. |

---

## Quick Start & Commands

```bash
# 1. Run Chaincode + Backend Unit Tests (9 tests covering duplicate mint, over-funding, role violations, waterfall math, child tokens, retries)
npm test

# 2. Run the 90-second End-to-End CLI Demo Scenario
./scripts/demo.sh

# 3. Validate Drunix / Fabric 2.5.9 Network & Private Data Collection config
./network/bootstrap-drunix.sh

# 4. Start the Full-Stack Application on http://localhost:3000
npm run dev
```
