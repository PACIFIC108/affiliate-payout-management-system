-- PostgreSQL-oriented production schema. Monetary values are integer paise.
CREATE TYPE sale_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE withdrawal_status AS ENUM ('initiated', 'processing', 'paid', 'cancelled', 'rejected', 'failed');

CREATE TABLE sales (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  brand TEXT NOT NULL,
  status sale_status NOT NULL DEFAULT 'pending',
  earning_paise BIGINT NOT NULL CHECK (earning_paise > 0),
  advance_paid_paise BIGINT NOT NULL DEFAULT 0 CHECK (advance_paid_paise >= 0),
  advance_paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reconciled_at TIMESTAMPTZ
);
CREATE INDEX sales_pending_idx ON sales (status) WHERE status = 'pending';
CREATE INDEX sales_user_idx ON sales (user_id);

CREATE TABLE withdrawals (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  status withdrawal_status NOT NULL DEFAULT 'initiated',
  idempotency_key TEXT NOT NULL UNIQUE,
  initiated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  terminal_at TIMESTAMPTZ
);
CREATE INDEX withdrawals_user_initiated_idx ON withdrawals (user_id, initiated_at DESC);

CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  sale_id UUID REFERENCES sales(id),
  withdrawal_id UUID REFERENCES withdrawals(id),
  entry_type TEXT NOT NULL,
  amount_paise BIGINT NOT NULL,
  affects_withdrawable BOOLEAN NOT NULL DEFAULT TRUE,
  reference TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_user_idx ON ledger_entries (user_id, created_at);
