# Rasid — Tokenised MSME Receivables on Drunix

**Rasid** is a full-stack hackathon prototype for tokenising GSTN-verified MSME e-invoices on an **NPCI Drunix** network (NPCI's open-source, Hyperledger Fabric 2.5.x-compatible permissioned ledger), paired with a swappable **UPI 2.0 / IMPS Payment Adapter**, an atomic **Integer-Paise Waterfall Settlement Engine** (including sub-tier supplier child tokens), an **On-Chain Lender Reputation & Risk-Premium Engine**, and a formal **Arbitrator Dispute Resolution Workflow**.

---

## Key Capabilities

- **Double-Financing Guard (`IRN_GUARD_<sha256>`)**: Rejects duplicate IRN mint attempts on-chain regardless of whitespace or casing.
- **Privacy-Preserving Private Data Collection (`pdc_invoice_details`)**: Public ledger state holds only non-PII metadata (`id`, `irnHash`, `status`, `fundedPercentage`, `dueDate`, `disputeCase`). Full invoice line items, GSTINs, and settlement terms live in the Fabric PDC shared strictly with authorized MSPs.
- **Fractional Multi-Lender Funding & Over-Funding Guard**: Multiple lenders (`Lender1OrgMSP` · SIDBI and `Lender2OrgMSP` · Kotak) can fund slices at independent basis-point discount rates; the contract enforces exact integer-paise bounds against invoice face value.
- **Atomic BigInt Waterfall Reconciliation (0-Paise Drift)**: Uses BigInt Largest-Remainder (Hamilton) allocation in integer paise so partial or full repayments distribute pro-rata principal + discount to lenders, sub-tier child token payouts, and seller retention remainders with zero rounding discrepancy.
- **Sub-Tier Supplier Child Tokens (Stretch Goal)**: Accepted receivables can carve linked child tokens (`carveChildToken`) for Tier-2 MSME suppliers, settled atomically in the parent waterfall.
- **On-Chain Lender Reputation & Risk-Premium System**: Tracks slice funding volume, competitive rates, timely vs. post-maturity repayments, and dispute friction per lender MSP (`PLATINUM_PRIME`, `GOLD_PREFERRED`, `SILVER_STANDARD`, `WATCHLIST`) to dynamically compute single-slice allocation caps and basis-point risk spreads.
- **Formal Dispute Resolution & Arbitration Workflow (`ArbitratorOrgMSP`)**: Supports `DISPUTED` state transitions, cryptographic evidence logging (`submitDisputeEvidence`), formal arbitrator investigation (`openArbitrationInvestigation`), and binding rulings (`ruleOnDispute`: restore at full value, partial split adjustment in paise, or cancel to `CLOSED`), emitting chaincode events on every transition.
- **Swappable UPI / IMPS Payment Adapter**: `PaymentAdapter` interface with `MockUpiAdapter` (synthetic UTRs, configurable latency, injectable transient switch timeouts, idempotency deduplication, exponential-backoff retries, and UTR reconciliation) and an `NpciSandboxAdapter` partner stub.

---

## 90-Second Demo Scenario

1. **Seller (`SellerOrgMSP`) uploads an E-Invoice**: Verified via `MockEInvoiceVerifier`; canonical JSON is stored off-chain and only its SHA-256 `docHash` and `irnHash` are committed on-chain via `mintFromEInvoice` (`CREATED`).
2. **Buyer (`BuyerOrgMSP`) accepts the invoice**: Invokes `acceptInvoice` and offers the `ReceivableToken` for fractional multi-lender funding (`OFFERED`).
3. **Stretch Goal — Sub-Tier Supplier Child Token**: Seller carves a ₹50,000 linked child token (`carveChildToken`) for a Tier-2 raw-material supplier (*Kaveri Alloy Castings*) so the sub-supplier is paid automatically in the same waterfall.
4. **Two Lenders (`Lender1OrgMSP` & `Lender2OrgMSP`) fund slices**: Lender 1 (SIDBI Factoring Desk) funds a 60% slice at 150 bps; Lender 2 (Kotak Trade Receivables) funds the remaining 40% slice at 180 bps.
5. **Automatic Seller Payout**: Reaching 100% `FUNDED` triggers `RasidOrchestrator` to disburse the 90% upfront principal advance to the Seller via `PaymentAdapter.disbursePayout` (with idempotency key, exponential-backoff retries, and UTR verification) and invoke `markPaidOut(tokenId, utr)` (`PAID_OUT`).
6. **Buyer Repayment & Waterfall Split**: Buyer repays the invoice (`POST /repay`). The Orchestrator verifies the collection UTR, invokes `recordRepayment`, and settles each Lender (pro-rata principal + discount), the Tier-2 Child Token Sub-Supplier, and the Seller Remainder with **0 paise rounding drift**.

---

## Architecture Diagram

```mermaid
flowchart TB
  subgraph UI["React + Vite + Tailwind Role Workspace"]
    SellerUI["Seller Desk (SellerOrgMSP)"]
    BuyerUI["Buyer Desk (BuyerOrgMSP)"]
    LenderUI["Lender 1 & 2 Desks + Reputation Scorecards"]
    AuditUI["Exposure & Audit (Dispute Charts + ArbitratorOrgMSP Desk)"]
    FeedUI["Live Drunix Ledger & UTR Event Feed"]
  end

  subgraph Backend["Node.js + TypeScript Backend & Settlement Orchestrator"]
    API["Express REST API (/invoices, /accept, /fund, /repay, /exposure, /reputation, /dispute/*)"]
    Verifier["MockEInvoiceVerifier (PII Guardrail + SHA-256 docHash)"]
    Orch["RasidOrchestrator (Idempotency + Backoff Retry + UTR Reconcile)"]
    PayAdapter["PaymentAdapter Interface (MockUpiAdapter / NpciSandboxAdapter)"]
    OffChain[("PostgreSQL / Off-Chain Store (Full E-Invoices & UTR Logs)")]
  end

  subgraph Ledger["NPCI Drunix / Hyperledger Fabric 2.5.x Network"]
    CC["ReceivableTokenContract (TypeScript Chaincode)"]
    Rep["Lender Reputation & Risk-Premium Engine"]
    Arb["Arbitrator Dispute Resolution State Machine"]
    WorldState[("Public World State (id, irnHash, status, fundedPct, disputeCase)")]
    PDC[("Private Data Collection: pdc_invoice_details (Seller, Buyer, Lenders, Arbitrator)")]
  end

  SellerUI --> API
  BuyerUI --> API
  LenderUI --> API
  AuditUI --> API
  API --> Verifier
  Verifier --> OffChain
  API --> Orch
  Orch --> CC
  Orch --> PayAdapter
  PayAdapter --> OffChain
  CC --> Rep
  CC --> Arb
  CC --> WorldState
  CC --> PDC
  CC -.->|"Chaincode Events"| FeedUI
```

---

## ReceivableToken Chaincode & MSP Access Control

### Token States
`CREATED` → `ACCEPTED` → `OFFERED` → `FUNDED` → `PAID_OUT` → `REPAID` → `CLOSED` (with `DISPUTED` reachable from any non-closed state and resolvable via `ArbitratorOrgMSP`).

### MSP Roles
| MSP ID | Role | Authorized Transactions |
| :--- | :--- | :--- |
| `SellerOrgMSP` | MSME Supplier | `mintFromEInvoice`, `offerForFunding`, `carveChildToken`, `submitDisputeEvidence`, `raiseDispute`, `closeToken` |
| `BuyerOrgMSP` | Corporate Anchor Buyer | `acceptInvoice`, `recordRepayment`, `submitDisputeEvidence`, `raiseDispute`, `closeToken` |
| `Lender1OrgMSP` / `Lender2OrgMSP` | Institutional Lenders (SIDBI / Kotak) | `fundSlice`, `submitDisputeEvidence`, `raiseDispute` |
| `OperatorMSP` | Rasid Settlement Orchestrator | `markPaidOut`, `recordRepayment`, `closeToken` |
| `ArbitratorOrgMSP` | Independent Dispute Tribunal | `openArbitrationInvestigation`, `ruleOnDispute`, `submitDisputeEvidence` |
| `SubSupplierOrgMSP` | Tier-2 Sub-Supplier | Read access to `pdc_invoice_details` for linked child tokens |

### Emitted Ledger Events
`TokenMinted`, `InvoiceAccepted`, `TokenOffered`, `ChildTokenCarved`, `SliceFunded`, `TokenFullyFunded`, `SellerPaidOut`, `RepaymentRecorded`, `TokenClosed`, `DisputeRaised`, `DisputeEvidenceSubmitted`, `ArbitrationInvestigationOpened`, `DisputeRuled`, `LenderReputationUpdated`.

---

## REST API Endpoints

All API routes are mounted at both root (`/...`) and `/api/...`:

| Method & Path | Purpose |
| :--- | :--- |
| `GET /health` | Network, channel, chaincode, block height, and active payment adapter status |
| `GET /invoices?role=...` | Role-scoped list of tokens + PDC details (when MSP is authorized) + settlements |
| `POST /invoices` | Verify e-invoice off-chain (`MockEInvoiceVerifier`) and mint `ReceivableToken` |
| `POST /invoices/:id/accept` | Buyer accepts invoice and optionally offers it for funding (`OFFERED`) |
| `POST /invoices/:id/offer` | Seller lists an accepted token on the funding marketplace |
| `POST /invoices/:id/carve-child` | Carve a sub-tier child token out of seller retention margin |
| `POST /fund` | Lender funds a fractional slice; auto-pays Seller and invokes `markPaidOut` at 100% |
| `POST /repay` | Buyer repays; verifies collection UTR, runs waterfall, and settles all legs |
| `POST /invoices/:id/close` | Transitions `REPAID` → `CLOSED` |
| `POST /invoices/:id/dispute` | Transitions token to `DISPUTED` and opens a formal `DisputeCaseRecord` |
| `POST /invoices/:id/dispute/evidence` | Appends SHA-256 hashed counter-evidence to an active dispute case |
| `POST /invoices/:id/dispute/investigate` | `ArbitratorOrgMSP` transitions docket to `UNDER_INVESTIGATION` |
| `POST /invoices/:id/dispute/rule` | `ArbitratorOrgMSP` issues binding ruling (`DISPUTE_REJECTED_RESTORE`, `PARTIAL_SPLIT_ADJUSTMENT`, or `DISPUTE_UPHELD_CANCEL`) |
| `GET /exposure` | Lender exposure grouped by Buyer + Lender Reputation Profiles |
| `GET /reputation` | On-chain lender reliability scores, tiers, and risk-premium spreads |
| `GET /events` | Live chaincode event stream and off-chain UTR settlement audit trail |
| `POST /adapter` | Hot-swap `MockUpiAdapter` / `NpciSandboxAdapter` or arm transient UPI timeout retries |
| `POST /demo/reset` | Reset ledger and off-chain store to initial seed state |

---

## Mocked vs. Real Component Matrix & Guardrails

> **Privacy & PII Guardrail:** No real PAN, Aadhaar, GSTIN, or credentials are accepted or written on-chain. `MockEInvoiceVerifier` rejects real PAN/Aadhaar patterns and requires synthetic `MOCK`/`DEMO` identifiers.

| Subsystem / Component | Status in Prototype | Implementation Details |
| :--- | :--- | :--- |
| **`ReceivableToken` Chaincode & Waterfall Math** | **REAL** | Implemented in TypeScript (`chaincode/src/receivableToken.ts`). Enforces duplicate IRN guard, strict MSP role checks, over-funding guard, child token carving, lender reputation scoring, arbitration state machine, and BigInt Largest-Remainder integer-paise waterfall math. |
| **Drunix / Fabric 2.5 Network & PDC** | **PORTABLE + SIMULATED IN-PROCESS** | Includes full `docker-compose.yml` (defaulting to `hyperledger/fabric-peer:2.5.9` when `npci/drunix-peer:2.5.0` is absent) and `network/collections_config.json` (`pdc_invoice_details`), paired with `DrunixLedgerState` for deterministic zero-daemon execution. |
| **GSTN NIC E-Invoice Verification** | **MOCKED (`MockEInvoiceVerifier`)** | Simulates NIC IRP acknowledgment and signature checks, blocks real PAN/Aadhaar patterns, stores canonical JSON off-chain, and commits only SHA-256 `docHash` and `irnHash` on-chain. |
| **UPI 2.0 / IMPS Payment Switch** | **MOCKED (`MockUpiAdapter`) + STUB (`NpciSandboxAdapter`)** | `MockUpiAdapter` generates synthetic UTRs (`UPI…` / `IMPS…`), simulates switch latency and injectable transient timeouts (`U28`/`U69`), and exercises **real** idempotency key deduplication, exponential backoff retries, and UTR reconciliation. `NpciSandboxAdapter` provides the partner stub interface. |
| **Off-Chain Storage** | **REAL SCHEMA + IN-MEMORY REPO** | `network/postgres/init.sql` defines the PostgreSQL DDL for `offchain_einvoices`, `payment_idempotency_keys`, and `payment_settlements`, mirrored in-memory by `OffChainStore` for instant startup. |

---

## Project Structure

```text
├── chaincode/
│   ├── src/
│   │   ├── fabricShim.ts            # Portable Fabric 2.5 / Drunix Contract API & ledger engine
│   │   ├── receivableToken.ts       # ReceivableTokenContract, Waterfall, Reputation & Arbitration
│   │   └── types.ts                 # Public state, PDC, waterfall, reputation & dispute types
│   └── test/
│       └── receivableToken.test.ts  # 8 chaincode unit tests (guards, roles, math, arbitration)
├── network/
│   ├── bootstrap-drunix.sh          # Drunix / Fabric 2.5.9 image check & PDC validation
│   ├── collections_config.json      # Fabric Private Data Collection policy (pdc_invoice_details)
│   └── postgres/init.sql            # PostgreSQL DDL for off-chain e-invoices & UTR logs
├── scripts/
│   └── demo.sh                      # 90-second end-to-end CLI demo script
├── src/
│   ├── backend/
│   │   ├── adapters/
│   │   │   ├── eInvoiceVerifier.ts  # MockEInvoiceVerifier + PII guardrails
│   │   │   └── paymentAdapter.ts    # PaymentAdapter, MockUpiAdapter & NpciSandboxAdapter stub
│   │   ├── test/backend.test.ts     # 3 backend tests (guardrails, retries/idempotency, waterfall)
│   │   ├── offChainStore.ts         # Off-chain document & UTR settlement repository
│   │   ├── orchestrator.ts          # RasidOrchestrator (payout, repayment, dispute coordination)
│   │   └── seedData.ts              # Pre-seeded MSME invoices, disputes & multi-cycle history
│   ├── components/                  # Seller, Buyer, Lender, Reputation, Dispute Chart & Arbitrator UIs
│   ├── types/rasid.ts               # Shared frontend TypeScript contracts & paise/INR formatters
│   └── App.tsx                      # Role switcher workspace, 90s guided demo & live ledger feed
├── docker-compose.yml               # Multi-org Drunix/Fabric network, Postgres & Rasid app
├── Dockerfile                       # Production container build for Rasid
└── server.ts                        # Express REST API + Vite middleware entry point
```

---

## Quick Start & Verification

### Prerequisites
- Node.js 20+ (tested on Node 22)
- Optional: Docker & Docker Compose for running the containerized Fabric 2.5.9 / Drunix peers and PostgreSQL

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Run all 11 unit tests (8 chaincode tests + 3 backend/orchestrator tests)
npm test

# 3. Typecheck and build the production bundle
npm run lint
npm run build

# 4. Start the full-stack app (Express API + React Role Workspace) on http://localhost:3000
npm run dev

# 5. Run the 90-second End-to-End CLI Demo Scenario against http://localhost:3000
./scripts/demo.sh

# 6. Optional: Validate Drunix / Fabric 2.5.9 network & PDC config
./network/bootstrap-drunix.sh
```

### Running with Docker Compose
```bash
docker compose up --build
```
Set `DRUNIX_PEER_IMAGE` and `DRUNIX_ORDERER_IMAGE` if NPCI Drunix container images are available in your registry; otherwise `docker-compose.yml` falls back to stock `hyperledger/fabric-peer:2.5.9` and `hyperledger/fabric-orderer:2.5.9`.

---

## Hosting on Netlify (Static Git Auto-Deploy)

Rasid is configured to run seamlessly on **Netlify** as a self-contained static application with no persistent Node server required:

- **In-Browser Ledger Execution**: The `ReceivableToken` TypeScript chaincode, `RasidOrchestrator`, `MockEInvoiceVerifier`, and `MockUpiAdapter` use pure-TypeScript isomorphic cryptography (`chaincode/src/isoCrypto.ts`) and run directly inside the browser bundle (`VITE_RASID_RUNTIME=browser` in `netlify.toml`, with automatic fallback whenever `/api/health` is absent).
- **`localStorage` Persistence**: Every minted invoice, slice funding, waterfall repayment, lender reputation change, arbitration ruling, and UTR settlement receipt is automatically persisted under `rasid_drunix_ledger_snapshot_v1` in browser `localStorage`. Click **Reset Seed Data** in the top bar at any time to restore the initial 6 seeded invoices.

### Steps to Deploy via Git Auto-Deploy

1. Push this repository to **GitHub**, **GitLab**, or **Bitbucket**.
2. In the **Netlify Dashboard**, click **Add new site** → **Import an existing project** and connect your Git repository.
3. Netlify will automatically read `netlify.toml` from the repository root:
   - **Build command**: `npm run build`
   - **Publish directory**: `dist`
   - **Node version**: `22`
   - **Environment**: `VITE_RASID_RUNTIME=browser`
   - **SPA Redirect**: `/* → /index.html (200)`
4. Click **Deploy site**. Every subsequent push to your main branch will automatically rebuild and publish the updated static bundle.
