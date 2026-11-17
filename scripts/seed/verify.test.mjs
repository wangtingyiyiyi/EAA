import test from 'node:test';
import assert from 'node:assert/strict';
import { dictionary, generate, targetConnection } from './database.mjs';
import { cents, validateSnapshot, comparison, windowAggregate, change } from './verify.mjs';
import { diagnostics } from './diagnostics.mjs';
const profiles=generate(true);
function fixture() {
  const regions=[['EC','华东'],['SC','华南'],['NC','华北'],['CC','华中'],['SW','西南']].map(([code,name],i)=>({id:BigInt(i+1),code,name}));
  const customers=profiles.map((p,i)=>({id:BigInt(i+1),code:p.code,name:p.name,regionId:regions.find(r=>r.code===p.region_code).id}));
  const products=dictionary.map((p,i)=>({...p,id:BigInt(i+1)}));
  // Hand calculation: 3*5299 + 2*5999 = 27895.00.
  const orders=[{id:1n,orderNo:'EC-001-202411-001',customerId:1n,regionId:1n,status:'PAID',paidAmount:'27895.00',createdAt:new Date('2024-11-01T00:00:00+08:00'),paidAt:new Date('2024-11-01T00:00:00+08:00')}];
  const items=[{id:1n,orderId:1n,productId:1n,quantity:3,unitPrice:'5299.00',lineAmount:'15897.00'},{id:2n,orderId:1n,productId:2n,quantity:2,unitPrice:'5999.00',lineAmount:'11998.00'}];
  return {regions,customers,products,orders,items};
}
test('independent hand-calculated multiline total, zero delay and lower bound',()=>{
  const result=validateSnapshot(fixture(),profiles,dictionary);assert.equal(result.total_cents,'2789500');
});
test('exact money refuses float-like or extra precision input',()=>{
  assert.equal(cents('0.10')*3n,30n);assert.equal(cents('9999999999.99'),999999999999n);
  for(const value of ['0.001','NaN','-1','1e2'])assert.throws(()=>cents(value));
});
for(const [name,mutate,pattern] of [
  ['wrong total',d=>d.orders[0].paidAmount='27895.01',/paidAmount.*expected=2789500.*actual=2789501/],
  ['wrong multiplication',d=>d.items[0].lineAmount='15897.01',/item.1.lineAmount/],
  ['wrong fixed price',d=>d.items[0].unitPrice='5299.01',/fixedPrice/],
  ['empty order',d=>d.items=[],/lines/],
  ['duplicate product',d=>d.items[1]={...d.items[0],id:2n},/productId.unique/],
  ['before start',d=>d.orders[0].createdAt=new Date('2024-10-31T23:59:59+08:00'),/window/],
  ['future paid',d=>d.orders[0].paidAt=new Date('2026-11-15T20:00:00+08:00'),/window/],
  ['reverse times',d=>d.orders[0].createdAt=new Date('2024-11-01T00:00:01+08:00'),/window/],
  ['over 48h',d=>d.orders[0].paidAt=new Date('2024-11-03T00:00:01+08:00'),/delay/],
  ['fractional second',d=>d.orders[0].paidAt=new Date('2024-11-01T00:00:00.001+08:00'),/paid.second/],
  ['region mismatch',d=>d.orders[0].regionId=2n,/customerRegion/],
  ['dangling item',d=>d.items[0].orderId=900n,/item.1.order/],
  ['invalid quantity',d=>d.items[0].quantity=6,/quantity/],
  ['altered product',d=>d.products[0].series='changed',/series/],
  ['wrong business month',d=>d.orders[0].orderNo='EC-001-202412-001',/identity/],
])test(`detects ${name} with location`,()=>{const d=fixture();mutate(d);assert.throws(()=>validateSnapshot(d,profiles,dictionary),pattern);});
test('48h inclusive and upper window minus one second',()=>{
  const d=fixture();d.orders[0].paidAt=new Date('2026-11-15T19:59:59+08:00');d.orders[0].createdAt=new Date(d.orders[0].paidAt-172800000);d.orders[0].orderNo='EC-001-202611-001';
  assert.equal(validateSnapshot(d,profiles,dictionary).total_cents,'2789500');
});
test('paid_at left closed/right open, not creation time, status filter, empty groups',()=>{
  const d=fixture();const start=new Date('2024-11-01T00:00:00+08:00'),end=new Date('2024-12-01T00:00:00+08:00');
  assert.equal(windowAggregate(d,start,end).cents,2789500n);
  d.orders[0].paidAt=end;assert.equal(windowAggregate(d,start,end).count,0);
  d.orders[0].paidAt=start;d.orders[0].status='CANCELLED';assert.equal(windowAggregate(d,start,end).cents,0n);
  assert.equal(windowAggregate(d,start,end,'SW').groups.size,0);
  assert.equal(windowAggregate(d,start,end,'SW').coverage,'covered');
  assert.equal(windowAggregate(d,new Date('2024-10-01T00:00:00+08:00'),end).coverage,'insufficient');
  assert.deepEqual(change(0n,0n),{current_cents:'0',previous_cents:'0',delta_cents:'0',rate:null,zero_base:'both_zero'});
  assert.equal(change(10n,0n).zero_base,'previous_zero');
});
test('same-progress month, leap day, year crossing and prior-period truncation',()=>{
  const w=comparison(new Date('2026-11-15T20:00:00+08:00'),'month');
  assert.equal(w.previousEnd.toISOString(),'2026-10-15T12:00:00.000Z');assert.equal(w.truncated,false);
  const leap=comparison(new Date('2024-03-31T12:00:00+08:00'),'month');
  assert.equal(leap.previousEnd.toISOString(),'2024-02-29T16:00:00.000Z');assert.equal(leap.truncated,true);
  const year=comparison(new Date('2026-01-15T20:00:00+08:00'),'month');assert.equal(year.previousStart.toISOString(),'2025-11-30T16:00:00.000Z');
  const q=comparison(new Date('2026-06-30T23:59:59+08:00'),'quarter');assert.equal(q.truncated,true);assert.equal(q.previousEnd.toISOString(),'2026-03-31T16:00:00.000Z');
});
test('month-end and quarter-end payment belongs to next period',()=>{
  const d=fixture();d.orders[0].paidAt=new Date('2026-04-01T00:00:00+08:00');
  assert.equal(windowAggregate(d,new Date('2026-01-01T00:00:00+08:00'),d.orders[0].paidAt).cents,0n);
  assert.equal(windowAggregate(d,d.orders[0].paidAt,new Date('2026-05-01T00:00:00+08:00')).cents,2789500n);
});
test('diagnostics never enforce soft targets; rankings retain zero regions',()=>{
  const data=fixture(),validated=validateSnapshot(data,profiles,dictionary),report=diagnostics(data,profiles,validated);
  assert.equal(report.regional_ranking.length,5);assert.equal(report.regional_ranking.filter(r=>r.cents==='0').length,4);
  assert.equal(report.amount_by_activity.HIGH.above,1);assert.equal(report.s05.rate,null);
  assert.equal(report.s05.decline,false);assert.equal(report.status.includes('no soft thresholds'),true);
  assert.ok(Math.abs(report.monthly['2026-11'].legal_time_weight_ratio-.4872827380952382)<1e-12);
});
test('unsafe targets rejected without connecting',()=>{
  assert.throws(()=>targetConnection('production'),/Explicit/);
  const old=process.env.DATABASE_URL;
  try{for(const url of ['postgresql://eaa:x@remote:55432/enterprise_analytics','postgresql://eaa:x@127.0.0.1:55432/production','postgresql://eaa:x@127.0.0.1:55432/enterprise_analytics?schema=other','postgresql://eaa:x@127.0.0.1:55432/enterprise_analytics?host=remote']){process.env.DATABASE_URL=url;assert.throws(()=>targetConnection('development'),/Refusing/);}}
  finally{if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;}
});
