/**
 * SQLite schema. Money is always INTEGER paise; percentages are INTEGER basis points.
 * CHECK constraints are a second line of defence behind service-layer validation.
 * This is the version-1 schema; later changes live in migrations.ts.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  shopkeeper_language TEXT NOT NULL,
  default_customer_language TEXT NOT NULL,
  max_discount_bps INTEGER NOT NULL CHECK (max_discount_bps BETWEEN 0 AND 5000),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  names_json TEXT NOT NULL DEFAULT '{}',
  category TEXT NOT NULL,
  colour TEXT NOT NULL,
  size TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  stock INTEGER NOT NULL CHECK (stock >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (category, colour, size)
);

CREATE TABLE IF NOT EXISTS conversation_sessions (
  id TEXT PRIMARY KEY,
  customer_token_hash TEXT NOT NULL,
  customer_language TEXT NOT NULL,
  shopkeeper_language TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'ordered', 'closed')),
  cart_json TEXT NOT NULL DEFAULT '[]',
  focus_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES conversation_sessions(id),
  speaker TEXT NOT NULL CHECK (speaker IN ('customer', 'shopkeeper', 'assistant')),
  original_text TEXT NOT NULL,
  original_language TEXT NOT NULL,
  for_customer_json TEXT,
  for_shopkeeper_json TEXT,
  intent TEXT,
  product_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON conversation_messages(session_id, id);

CREATE TABLE IF NOT EXISTS discount_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES conversation_sessions(id),
  requested_bps INTEGER CHECK (requested_bps IS NULL OR requested_bps BETWEEN 1 AND 10000),
  approved_bps INTEGER CHECK (approved_bps IS NULL OR approved_bps BETWEEN 1 AND 10000),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'used')),
  subtotal_paise_at_request INTEGER NOT NULL CHECK (subtotal_paise_at_request >= 0),
  max_discount_bps_at_decision INTEGER,
  decided_at TEXT,
  decided_by TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  CHECK (status NOT IN ('approved', 'used') OR approved_bps IS NOT NULL),
  CHECK (approved_bps IS NULL OR approved_bps <= max_discount_bps_at_decision)
);
CREATE INDEX IF NOT EXISTS idx_discounts_status ON discount_requests(status);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  session_id TEXT REFERENCES conversation_sessions(id),
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'completed', 'cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status = 'unpaid'),
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (discount_bps BETWEEN 0 AND 10000),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  discount_request_id INTEGER UNIQUE REFERENCES discount_requests(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (total_paise = subtotal_paise - discount_paise)
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  colour TEXT NOT NULL,
  size TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
  line_total_paise INTEGER NOT NULL,
  CHECK (line_total_paise = unit_price_paise * quantity)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
`;
