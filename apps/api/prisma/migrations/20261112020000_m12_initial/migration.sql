-- M1.2: initial five-table schema. No seed or cross-row triggers.
BEGIN;
CREATE TABLE regions (
 id BIGSERIAL PRIMARY KEY,
 code VARCHAR(50) NOT NULL,
 name VARCHAR(50) NOT NULL,
 CONSTRAINT regions_code_key UNIQUE (code),
 CONSTRAINT regions_name_key UNIQUE (name),
 CONSTRAINT regions_code_nonblank CHECK (length(btrim(code)) > 0),
 CONSTRAINT regions_name_nonblank CHECK (length(btrim(name)) > 0)
);
CREATE TABLE customers (
 id BIGSERIAL PRIMARY KEY,
 code VARCHAR(50) NOT NULL,
 name VARCHAR(100) NOT NULL,
 region_id BIGINT NOT NULL,
 CONSTRAINT customers_code_key UNIQUE (code),
 CONSTRAINT customers_code_nonblank CHECK (length(btrim(code)) > 0),
 CONSTRAINT customers_name_nonblank CHECK (length(btrim(name)) > 0),
 CONSTRAINT customers_region_id_fkey FOREIGN KEY (region_id) REFERENCES regions(id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE TABLE products (
 id BIGSERIAL PRIMARY KEY,
 code VARCHAR(50) NOT NULL,
 name VARCHAR(100) NOT NULL,
 CONSTRAINT products_code_key UNIQUE (code),
 CONSTRAINT products_code_nonblank CHECK (length(btrim(code)) > 0),
 CONSTRAINT products_name_nonblank CHECK (length(btrim(name)) > 0)
);
CREATE TABLE sales_orders (
 id BIGSERIAL PRIMARY KEY,
 order_no VARCHAR(50) NOT NULL,
 customer_id BIGINT NOT NULL,
 region_id BIGINT NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'PENDING_PAYMENT',
 paid_amount NUMERIC(12,2) NOT NULL,
 created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 paid_at TIMESTAMPTZ(3),
 CONSTRAINT sales_orders_order_no_key UNIQUE (order_no),
 CONSTRAINT sales_orders_order_no_nonblank CHECK (length(btrim(order_no)) > 0),
 CONSTRAINT sales_orders_status_check CHECK (status IN ('PENDING_PAYMENT','PAID','CANCELLED')),
 CONSTRAINT sales_orders_paid_amount_check CHECK (paid_amount >= 0 AND paid_amount <> 'NaN'::numeric),
 CONSTRAINT sales_orders_payment_check CHECK (
   (status = 'PAID' AND paid_at IS NOT NULL)
   OR (status IN ('PENDING_PAYMENT','CANCELLED') AND paid_at IS NULL AND paid_amount = 0)
 ),
 CONSTRAINT sales_orders_payment_time_check CHECK (paid_at IS NULL OR paid_at >= created_at),
 CONSTRAINT sales_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT sales_orders_region_id_fkey FOREIGN KEY (region_id) REFERENCES regions(id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE TABLE sales_order_items (
 id BIGSERIAL PRIMARY KEY,
 order_id BIGINT NOT NULL,
 product_id BIGINT NOT NULL,
 quantity INTEGER NOT NULL,
 unit_price NUMERIC(12,2) NOT NULL,
 line_amount NUMERIC(12,2) NOT NULL,
 CONSTRAINT sales_order_items_quantity_check CHECK (quantity > 0),
 CONSTRAINT sales_order_items_unit_price_check CHECK (unit_price >= 0 AND unit_price <> 'NaN'::numeric),
 CONSTRAINT sales_order_items_line_amount_check CHECK (line_amount >= 0 AND line_amount <> 'NaN'::numeric),
 CONSTRAINT sales_order_items_line_total_check CHECK (line_amount = quantity::numeric * unit_price),
 CONSTRAINT sales_order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES sales_orders(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT sales_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX idx_customers_region_id ON customers(region_id);
CREATE INDEX idx_sales_orders_customer_id ON sales_orders(customer_id);
CREATE INDEX idx_sales_orders_region_id ON sales_orders(region_id);
CREATE INDEX idx_sales_order_items_order_id ON sales_order_items(order_id);
CREATE INDEX idx_sales_order_items_product_id ON sales_order_items(product_id);
CREATE INDEX idx_sales_orders_paid_at_paid ON sales_orders(paid_at) WHERE status = 'PAID';
CREATE INDEX idx_sales_orders_region_paid_at_paid ON sales_orders(region_id,paid_at) WHERE status = 'PAID';
-- Ordinary CHECK/FK cannot enforce nonempty items or paid_amount = SUM(line_amount).
COMMIT;
