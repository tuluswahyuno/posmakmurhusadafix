-- Voucher lama (sebelum sistem kasir, mis. Februari - November 2026) yang dicatat manual di Excel.
-- Hanya daftar status ambil per anggota per bulan; TIDAK bisa dipakai membayar di kasir.
CREATE TABLE IF NOT EXISTS legacy_vouchers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  member_id INT UNSIGNED NULL,
  holder_name VARCHAR(150) NOT NULL,
  sort_no INT NOT NULL DEFAULT 0,
  period CHAR(7) NOT NULL,
  status ENUM('BELUM','SUDAH','TIDAK') NOT NULL,
  note VARCHAR(50) NULL,
  taken_at DATETIME NULL,
  taken_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_legacy_holder_period (holder_name, period),
  KEY idx_legacy_member (member_id),
  KEY idx_legacy_status (status, period),
  CONSTRAINT fk_legacy_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE SET NULL,
  CONSTRAINT fk_legacy_user FOREIGN KEY (taken_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
