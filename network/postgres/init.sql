-- Off-Chain PostgreSQL Schema for Rasid (No PII on-chain; documents stored off-chain)

CREATE TABLE IF NOT EXISTS offchain_einvoices (
  doc_hash VARCHAR(64) PRIMARY KEY,
  irn VARCHAR(128) UNIQUE NOT NULL,
  irn_hash VARCHAR(64) NOT NULL,
  token_id VARCHAR(64) NOT NULL,
  invoice_number VARCHAR(64) NOT NULL,
  seller_gstin VARCHAR(20) NOT NULL,
  seller_name VARCHAR(255) NOT NULL,
  buyer_gstin VARCHAR(20) NOT NULL,
  buyer_name VARCHAR(255) NOT NULL,
  face_value_paise BIGINT NOT NULL,
  due_date DATE NOT NULL,
  raw_json_payload JSONB NOT NULL,
  nic_signature_verified BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_idempotency_keys (
  idempotency_key VARCHAR(128) PRIMARY KEY,
  rail VARCHAR(16) NOT NULL,
  direction VARCHAR(16) NOT NULL,
  token_id VARCHAR(64) NOT NULL,
  amount_paise BIGINT NOT NULL,
  utr VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  response_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_settlements (
  utr VARCHAR(64) PRIMARY KEY,
  idempotency_key VARCHAR(128) NOT NULL REFERENCES payment_idempotency_keys(idempotency_key),
  token_id VARCHAR(64) NOT NULL,
  leg_type VARCHAR(32) NOT NULL, -- SELLER_PAYOUT | BUYER_COLLECTION | LENDER_SETTLEMENT | CHILD_SUPPLIER_SETTLEMENT | SELLER_REMAINDER
  payer_vpa VARCHAR(128) NOT NULL,
  payee_vpa VARCHAR(128) NOT NULL,
  amount_paise BIGINT NOT NULL,
  rail VARCHAR(16) NOT NULL,
  adapter_name VARCHAR(64) NOT NULL,
  reconciled BOOLEAN NOT NULL DEFAULT TRUE,
  latency_ms INT NOT NULL DEFAULT 0,
  retry_count INT NOT NULL DEFAULT 0,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
