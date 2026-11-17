import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PrismaClient,targetConnection,preflight,assertEmpty,tableCounts,generate,dictionary,writeDataset,readSnapshot} from './database.mjs';
import {validateSnapshot,sqlCrossCheck} from './verify.mjs';
const connection=targetConnection('test');
const dataset=generate();
const small={...dataset,orders:dataset.orders.slice(0,20)};
const db=new PrismaClient({datasources:{db:{url:connection.url}},errorFormat:'minimal'});
const rollback=new Error('ROLLBACK_M13_FIXTURES');
const migration=readFileSync(new URL('../../apps/api/prisma/migrations/20261117030000_m13_product_dimensions/migration.sql',import.meta.url),'utf8');
const statements=[...migration.replace(/^--.*$/gm,'').matchAll(/\s*(DO \$\$[\s\S]*?\$\$;|[^;]+;)/g)].map(m=>m[1].trim()).filter(s=>s!=='BEGIN;'&&s!=='COMMIT;');

function canonical(data) {
 const regions=new Map(data.regions.map(r=>[String(r.id),r.code]));
 const customers=new Map(data.customers.map(c=>[String(c.id),c.code]));
 const products=new Map(data.products.map(p=>[String(p.id),p.code]));
 const orders=new Map(data.orders.map(o=>[String(o.id),o.orderNo]));
 return {regions:data.regions.map(r=>[r.code,r.name]),customers:data.customers.map(c=>[c.code,c.name,regions.get(String(c.regionId))]),
 products:data.products.map(p=>[p.code,p.name,p.category,p.brand,p.series]),
 orders:data.orders.map(o=>[o.orderNo,customers.get(String(o.customerId)),regions.get(String(o.regionId)),o.status,String(o.paidAmount),o.createdAt.toISOString(),o.paidAt.toISOString()]),
 items:data.items.map(i=>[orders.get(String(i.orderId)),products.get(String(i.productId)),i.quantity,String(i.unitPrice),String(i.lineAmount)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))};
}

test('M1.3 real PostgreSQL migration, constraints, atomicity, independent SQL and reproducibility',async t=>{
 const runCase=async (name,fn)=>{await fn();t.diagnostic(`PASS ${name}`);};
 try {
  const baseline=await preflight(db,connection.expected);assertEmpty(baseline.counts);
  const rollbackTx=async fn=>{
    await assert.rejects(db.$transaction(async tx=>{await fn(tx);throw rollback;},{timeout:60000}),e=>e===rollback);
    assert.deepEqual(await tableCounts(db),baseline.counts);
  };
  await runCase('D09 actual migration SQL rejects nonempty Product and rolls back; empty table preserves IDs and constraints',async()=>{
    await rollbackTx(async tx=>{
      // Isolated temporary fixture shadows products only for raw SQL. Public tables remain unchanged.
      await tx.$executeRawUnsafe('CREATE TEMP TABLE products(id BIGSERIAL PRIMARY KEY,code VARCHAR(50) UNIQUE NOT NULL,name VARCHAR(100) NOT NULL) ON COMMIT DROP');
      await tx.$executeRawUnsafe("INSERT INTO products(code,name) VALUES ('fixture-1','Fixture 1'),('fixture-2','Fixture 2')");
      await tx.$executeRawUnsafe('SAVEPOINT d09');
      let failure;
      try{for(const statement of statements)await tx.$executeRawUnsafe(statement);}catch(e){failure=e;}
      assert.ok(failure);assert.match(String(failure.message),/Product is nonempty \(2 records\)/);
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT d09');
      assert.equal((await tx.$queryRawUnsafe('SELECT count(*)::integer AS n FROM products'))[0].n,2);
      assert.equal((await tx.$queryRawUnsafe("SELECT count(*)::integer AS n FROM pg_attribute WHERE attrelid='products'::regclass AND attname='category'"))[0].n,0);
      await tx.$executeRawUnsafe('DELETE FROM products'); // only our temporary fixture
      const [{oid}]=await tx.$queryRawUnsafe("SELECT 'products'::regclass::oid::text AS oid");
      for(const statement of statements)await tx.$executeRawUnsafe(statement);
      assert.equal((await tx.$queryRawUnsafe("SELECT 'products'::regclass::oid::text AS oid"))[0].oid,oid);
      await tx.$executeRawUnsafe("INSERT INTO products(code,name,category,brand,series) VALUES ('valid','Valid','ELECTRONICS','Brand','Series')");
      for(const [field,value,state] of [
        ['category',"'电子设备'",'23514'],['category',"'OTHER'",'23514'],
        ['brand',"'   '",'23514'],['brand',"E'\\t\\n'",'23514'],['series',"''",'23514'],['series',"E'\\t'",'23514'],
        ['category','NULL','23502'],['brand','NULL','23502'],['series','NULL','23502'],
        ['category',"repeat('X',33)",'22001'],['brand',"repeat('X',51)",'22001'],['series',"repeat('X',101)",'22001'],
      ]) {
        await tx.$executeRawUnsafe('SAVEPOINT invalid_dimension');let error;
        try{await tx.$executeRawUnsafe(`UPDATE products SET ${field}=${value} WHERE code='valid'`);}catch(e){error=e;}
        assert.equal(error?.meta?.code,state,`${field} ${value}`);
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT invalid_dimension');
      }
    });
  });
  let first;
  await runCase('small dataset read-back, independent cents and SQL, all changes rolled back',async()=>{
    await rollbackTx(async tx=>{
      await writeDataset(tx,small);const snapshot=await readSnapshot(tx);
      const validated=validateSnapshot(snapshot,dataset.customers,dictionary);
      assert.equal(validated.counts.orders,20);await sqlCrossCheck(tx,snapshot,validated);
      first=canonical(snapshot);
    });
  });
  await runCase('same business data after DB-generated IDs change; existing data refused',async()=>{
    await rollbackTx(async tx=>{
      await writeDataset(tx,small);assert.deepEqual(canonical(await readSnapshot(tx)),first);
      await assert.rejects(writeDataset(tx,small),/Seed requires empty/);
    });
  });
  await runCase('late write failure rolls back dimension, customer, order and item writes',async()=>{
    const bad=structuredClone(small);bad.orders[0].items[0].quantity=0;
    await assert.rejects(db.$transaction(tx=>writeDataset(tx,bad),{timeout:60000}));
    assert.deepEqual(await tableCounts(db),baseline.counts);
  });
  await runCase('unresolved product reference cannot be silently omitted by INSERT joins',async()=>{
    const bad=structuredClone(small);bad.orders[0].items[0].product_code='MISSING';
    await assert.rejects(db.$transaction(tx=>writeDataset(tx,bad),{timeout:60000}),/Incomplete write sales_order_items/);
    assert.deepEqual(await tableCounts(db),baseline.counts);
  });
  await runCase('full dataset transactional rehearsal and independent SQL validation',async()=>{
    await rollbackTx(async tx=>{
      await writeDataset(tx,dataset);const snapshot=await readSnapshot(tx);
      const validated=validateSnapshot(snapshot,dataset.customers,dictionary);
      assert.equal(validated.counts.orders,dataset.orders.length);
      assert.equal(validated.counts.items,dataset.orders.reduce((n,o)=>n+o.items.length,0));
      await sqlCrossCheck(tx,snapshot,validated);
      t.diagnostic(`FULL REHEARSAL orders=${validated.counts.orders} items=${validated.counts.items} cents=${validated.total_cents}`);
    });
  });
  await runCase('read-only database transaction refuses accidental writes',async()=>{
    await assert.rejects(db.$transaction(async tx=>{
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`INSERT INTO regions(code,name) VALUES ('m13-readonly-test','M13 readonly test')`;
    }),e=>e.meta?.code==='25006');
    assert.deepEqual(await tableCounts(db),baseline.counts);
  });
 }finally{await db.$disconnect();}
});
