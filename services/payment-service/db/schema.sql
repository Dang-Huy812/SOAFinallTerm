-- ==============================================================================
-- Schema & Dữ liệu Seed cho payment_db (payment-service)
-- Tuân thủ mục 8 & 9 của PROJECT_CONTEXT.md
-- ==============================================================================

-- Bảng tài khoản ví người dùng
CREATE TABLE IF NOT EXISTS accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT UNIQUE NOT NULL,
    balance BIGINT NOT NULL CHECK (balance >= 0)
);

-- Bảng lịch sử giao dịch ví
CREATE TABLE IF NOT EXISTS transactions (
    id BIGSERIAL PRIMARY KEY,
    account_id BIGINT NOT NULL REFERENCES accounts(id),
    type VARCHAR(20) NOT NULL CHECK (type IN ('PAYMENT', 'REFUND', 'TOPUP')),
    amount BIGINT NOT NULL CHECK (amount > 0),
    balance_after BIGINT NOT NULL,
    booking_id BIGINT NULL,
    idempotency_key VARCHAR(255) UNIQUE NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Các index phục vụ tra cứu nhanh
CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_account_id ON transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_transactions_idempotency_key ON transactions(idempotency_key);

-- ==============================================================================
-- Dữ liệu seed theo quy ước docs/seed-data.md:
-- User ID 1: ADMIN (0 VND)
-- User ID 2, 3: PARTNER (0 VND)
-- User ID 4: GUEST 1 (5.000.000 VND)
-- User ID 5: GUEST 2 (2.000.000 VND)
-- User ID 6: GUEST 3 (0 VND)
-- ==============================================================================
INSERT INTO accounts (user_id, balance)
VALUES 
    (4, 5000000),
    (5, 2000000),
    (6, 0)
ON CONFLICT (user_id) DO NOTHING;
