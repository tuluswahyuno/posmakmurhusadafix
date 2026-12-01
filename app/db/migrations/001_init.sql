-- Skema awal Husada Mart
CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  username VARCHAR(50) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  role ENUM('ADMIN','KASIR') NOT NULL DEFAULT 'KASIR',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB;

CREATE TABLE members (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  member_no INT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  employment_status VARCHAR(50) NULL,
  phone VARCHAR(30) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  joined_at DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_members_no (member_no),
  KEY idx_members_name (name)
) ENGINE=InnoDB;

CREATE TABLE categories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB;

CREATE TABLE units (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(30) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_units_name (name)
) ENGINE=InnoDB;

CREATE TABLE suppliers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  phone VARCHAR(30) NULL,
  address VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_suppliers_name (name)
) ENGINE=InnoDB;

CREATE TABLE products (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(20) NOT NULL,
  name VARCHAR(100) NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  unit_id INT UNSIGNED NOT NULL,
  cost_price DECIMAL(15,2) NOT NULL DEFAULT 0,
  sell_price BIGINT NOT NULL,
  stock INT NOT NULL DEFAULT 0,
  min_stock INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_products_sku (sku),
  UNIQUE KEY uq_products_name (name),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id),
  CONSTRAINT fk_products_unit FOREIGN KEY (unit_id) REFERENCES units(id),
  CONSTRAINT chk_products_sell CHECK (sell_price > 0),
  CONSTRAINT chk_products_cost CHECK (cost_price >= 0),
  CONSTRAINT chk_products_min CHECK (min_stock >= 0)
) ENGINE=InnoDB;

CREATE TABLE product_barcodes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  barcode VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_barcode (barcode),
  CONSTRAINT fk_barcodes_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE price_histories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  field ENUM('COST','SELL') NOT NULL,
  old_value DECIMAL(15,2) NOT NULL,
  new_value DECIMAL(15,2) NOT NULL,
  reason VARCHAR(255) NULL,
  user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ph_product (product_id, created_at),
  CONSTRAINT fk_ph_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_ph_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE document_sequences (
  prefix VARCHAR(10) NOT NULL,
  seq_date DATE NOT NULL,
  last_no INT UNSIGNED NOT NULL,
  PRIMARY KEY (prefix, seq_date)
) ENGINE=InnoDB;

CREATE TABLE sales (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(30) NOT NULL,
  member_id INT UNSIGNED NULL,
  user_id INT UNSIGNED NOT NULL,
  status ENUM('SELESAI','VOID') NOT NULL DEFAULT 'SELESAI',
  subtotal BIGINT NOT NULL,
  cost_total DECIMAL(17,2) NOT NULL,
  voucher_count INT NOT NULL DEFAULT 0,
  voucher_face_value BIGINT NOT NULL DEFAULT 0,
  voucher_applied BIGINT NOT NULL DEFAULT 0,
  voucher_forfeited BIGINT NOT NULL DEFAULT 0,
  pay_method ENUM('TUNAI','QRIS','NONE') NOT NULL,
  amount_due BIGINT NOT NULL,
  amount_paid BIGINT NOT NULL DEFAULT 0,
  change_amount BIGINT NOT NULL DEFAULT 0,
  payment_ref VARCHAR(100) NULL,
  void_reason VARCHAR(255) NULL,
  voided_by INT UNSIGNED NULL,
  voided_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sales_invoice (invoice_no),
  KEY idx_sales_created (created_at, status),
  KEY idx_sales_user (user_id, created_at),
  KEY idx_sales_member (member_id),
  CONSTRAINT fk_sales_member FOREIGN KEY (member_id) REFERENCES members(id),
  CONSTRAINT fk_sales_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_sales_voider FOREIGN KEY (voided_by) REFERENCES users(id),
  CONSTRAINT chk_sales_balance CHECK (subtotal = voucher_applied + amount_due),
  CONSTRAINT chk_sales_voucher CHECK (voucher_face_value = voucher_applied + voucher_forfeited),
  CONSTRAINT chk_sales_paid CHECK (amount_paid - change_amount = amount_due)
) ENGINE=InnoDB;

CREATE TABLE sale_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sale_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  product_name VARCHAR(100) NOT NULL,
  qty INT NOT NULL,
  sell_price BIGINT NOT NULL,
  cost_price DECIMAL(15,2) NOT NULL,
  subtotal BIGINT NOT NULL,
  KEY idx_si_product (product_id),
  CONSTRAINT fk_si_sale FOREIGN KEY (sale_id) REFERENCES sales(id),
  CONSTRAINT fk_si_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_si_qty CHECK (qty > 0)
) ENGINE=InnoDB;

CREATE TABLE vouchers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL,
  member_id INT UNSIGNED NOT NULL,
  period CHAR(7) NOT NULL,
  face_value BIGINT NOT NULL,
  issued_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  status ENUM('AKTIF','TERPAKAI','KEDALUWARSA') NOT NULL DEFAULT 'AKTIF',
  sale_id INT UNSIGNED NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_vouchers_code (code),
  UNIQUE KEY uq_vouchers_member_period (member_id, period),
  KEY idx_vouchers_lookup (member_id, status, expires_at),
  KEY idx_vouchers_sale (sale_id),
  CONSTRAINT fk_vouchers_member FOREIGN KEY (member_id) REFERENCES members(id),
  CONSTRAINT fk_vouchers_sale FOREIGN KEY (sale_id) REFERENCES sales(id),
  CONSTRAINT chk_vouchers_value CHECK (face_value > 0)
) ENGINE=InnoDB;

CREATE TABLE voucher_runs (
  period CHAR(7) PRIMARY KEY,
  issued_count INT NOT NULL,
  run_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE purchases (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  purchase_no VARCHAR(30) NOT NULL,
  supplier_id INT UNSIGNED NULL,
  supplier_invoice VARCHAR(60) NULL,
  purchase_date DATE NOT NULL,
  total BIGINT NOT NULL,
  notes VARCHAR(255) NULL,
  status ENUM('SELESAI','BATAL') NOT NULL DEFAULT 'SELESAI',
  user_id INT UNSIGNED NOT NULL,
  cancel_reason VARCHAR(255) NULL,
  cancelled_by INT UNSIGNED NULL,
  cancelled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_purchases_no (purchase_no),
  KEY idx_purchases_date (purchase_date, status),
  CONSTRAINT fk_purchases_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_purchases_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_purchases_canceller FOREIGN KEY (cancelled_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE purchase_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  purchase_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty INT NOT NULL,
  cost_price BIGINT NOT NULL,
  subtotal BIGINT NOT NULL,
  CONSTRAINT fk_pi_purchase FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  CONSTRAINT fk_pi_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_pi_qty CHECK (qty > 0),
  CONSTRAINT chk_pi_cost CHECK (cost_price >= 0)
) ENGINE=InnoDB;

CREATE TABLE stock_adjustments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  adj_no VARCHAR(30) NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty_change INT NOT NULL,
  cost_price DECIMAL(15,2) NOT NULL,
  reason ENUM('RUSAK','HILANG','KEDALUWARSA','PEMAKAIAN_SENDIRI','KOREKSI','LAINNYA') NOT NULL,
  note VARCHAR(255) NULL,
  user_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_adj_no (adj_no),
  KEY idx_adj_created (created_at),
  CONSTRAINT fk_adj_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_adj_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT chk_adj_qty CHECK (qty_change <> 0)
) ENGINE=InnoDB;

CREATE TABLE stock_opnames (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  opname_no VARCHAR(30) NOT NULL,
  notes VARCHAR(255) NULL,
  user_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_opname_no (opname_no),
  CONSTRAINT fk_opname_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE stock_opname_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  opname_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  system_qty INT NOT NULL,
  physical_qty INT NOT NULL,
  diff_qty INT NOT NULL,
  cost_price DECIMAL(15,2) NOT NULL,
  CONSTRAINT fk_soi_opname FOREIGN KEY (opname_id) REFERENCES stock_opnames(id),
  CONSTRAINT fk_soi_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_soi_physical CHECK (physical_qty >= 0)
) ENGINE=InnoDB;

CREATE TABLE stock_movements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  type ENUM('AWAL','JUAL','BELI','PENYESUAIAN','OPNAME','VOID','BATAL_BELI') NOT NULL,
  ref_no VARCHAR(30) NULL,
  qty_in INT NOT NULL DEFAULT 0,
  qty_out INT NOT NULL DEFAULT 0,
  balance_after INT NOT NULL,
  cost_price DECIMAL(15,2) NOT NULL,
  note VARCHAR(255) NULL,
  user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sm_product (product_id, id),
  KEY idx_sm_created (created_at),
  CONSTRAINT fk_sm_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_sm_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT chk_sm_qty CHECK (qty_in >= 0 AND qty_out >= 0 AND (qty_in > 0 OR qty_out > 0))
) ENGINE=InnoDB;

CREATE TABLE settings (
  `key` VARCHAR(50) PRIMARY KEY,
  `value` TEXT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  action VARCHAR(50) NOT NULL,
  entity VARCHAR(50) NULL,
  entity_id VARCHAR(50) NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  ip VARCHAR(45) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_created (created_at),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

INSERT INTO settings (`key`, `value`) VALUES
  ('store_name', 'Husada Mart'),
  ('store_address', 'Jl. R. Ngt. Tjitrosantjoko No. 10, Gemolong, Sragen'),
  ('store_phone', ''),
  ('receipt_footer', 'Terima kasih telah berbelanja di Husada Mart'),
  ('paper_width', '58'),
  ('voucher_value', '50000'),
  ('voucher_start_period', '2026-12'),
  ('allow_negative_stock', '0');

INSERT INTO categories (name) VALUES ('Umum');
INSERT INTO units (name) VALUES ('PCS');
