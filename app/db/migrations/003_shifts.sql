-- Shift kasir: buka dengan modal laci, tutup dengan hitung uang fisik
CREATE TABLE shifts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shift_no VARCHAR(30) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  status ENUM('BUKA','TUTUP') NOT NULL DEFAULT 'BUKA',
  opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  opening_cash BIGINT NOT NULL,
  opening_detail JSON NULL,
  opening_note VARCHAR(255) NULL,
  closed_at DATETIME NULL,
  closed_by INT UNSIGNED NULL,
  closing_detail JSON NULL,
  closing_note VARCHAR(255) NULL,
  -- ringkasan dibekukan saat tutup shift
  trx_count INT NULL,
  void_count INT NULL,
  cash_sales BIGINT NULL,
  qris_sales BIGINT NULL,
  voucher_sales BIGINT NULL,
  total_sales BIGINT NULL,
  expected_cash BIGINT NULL,
  counted_cash BIGINT NULL,
  difference BIGINT NULL,
  -- hanya boleh 1 shift terbuka per kasir
  open_user_id INT UNSIGNED AS (IF(status = 'BUKA', user_id, NULL)) STORED,
  UNIQUE KEY uq_shifts_no (shift_no),
  UNIQUE KEY uq_shifts_one_open (open_user_id),
  KEY idx_shifts_user (user_id, opened_at),
  KEY idx_shifts_opened (opened_at),
  CONSTRAINT fk_shifts_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_shifts_closer FOREIGN KEY (closed_by) REFERENCES users(id),
  CONSTRAINT chk_shifts_opening CHECK (opening_cash >= 0)
) ENGINE=InnoDB;

ALTER TABLE sales ADD COLUMN shift_id INT UNSIGNED NULL AFTER user_id,
  ADD KEY idx_sales_shift (shift_id),
  ADD CONSTRAINT fk_sales_shift FOREIGN KEY (shift_id) REFERENCES shifts(id);
