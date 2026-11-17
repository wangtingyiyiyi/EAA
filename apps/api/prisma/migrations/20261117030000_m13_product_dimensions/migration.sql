-- D08/D09. Retain the existing table, IDs, relations and historical migration.
BEGIN;
LOCK TABLE products IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE existing_count bigint;
BEGIN
 SELECT count(*) INTO existing_count FROM products;
 IF existing_count <> 0 THEN
   RAISE EXCEPTION 'M1.3 D09: Product is nonempty (% records); stop for Main decision', existing_count;
 END IF;
END $$;
ALTER TABLE products
 ADD COLUMN category VARCHAR(32) NOT NULL,
 ADD COLUMN brand VARCHAR(50) NOT NULL,
 ADD COLUMN series VARCHAR(100) NOT NULL,
 ADD CONSTRAINT products_category_check CHECK (category IN ('ELECTRONICS','OFFICE_SUPPLIES','CONSUMABLES','FURNITURE')),
 ADD CONSTRAINT products_brand_nonblank CHECK (brand ~ '[^[:space:]]'),
 ADD CONSTRAINT products_series_nonblank CHECK (series ~ '[^[:space:]]');
COMMIT;
