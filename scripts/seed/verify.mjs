// Independent read-back: no imports from generate.py or its amount functions.
// Profiles are Seed configuration (the frozen Customer schema has no profile columns).
import { Prisma, readSnapshot } from './database.mjs';
const START = new Date('2024-11-01T00:00:00+08:00');
const AS_OF = new Date('2026-11-15T20:00:00+08:00');
const REGIONS = [['EC','华东',60],['SC','华南',45],['NC','华北',40],['CC','华中',30],['SW','西南',25]];
const CATEGORIES = ['ELECTRONICS','OFFICE_SUPPLIES','CONSUMABLES','FURNITURE'];
export function cents(value) {
  const text = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error(`Invalid exact CNY amount: ${text}`);
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole)*100n + BigInt(fraction.padEnd(2,'0'));
}
export function assertEqual(actual, expected, location) {
  if (actual !== expected) throw new Error(`${location}: expected=${String(expected)}, actual=${String(actual)}`);
}
function check(condition, location, expected, actual) {
  if (!condition) throw new Error(`${location}: expected=${expected}, actual=${actual}`);
}
export function localDate(date) { return new Date(date.getTime()+8*3600000).toISOString(); }
export function month(date) { return localDate(date).slice(0,7); }
export function quarter(date) { const s=localDate(date); return `${s.slice(0,4)}-Q${Math.floor((Number(s.slice(5,7))-1)/3)+1}`; }
function add(map, key, n) { map.set(key, (map.get(key)||0n)+n); }
function unique(rows, field, location) { assertEqual(new Set(rows.map(r=>String(r[field]))).size, rows.length, `${location}.${field}.unique`); }
export function validateSnapshot(data, profiles, dictionary) {
  const {regions,customers,products,orders,items}=data;
  for (const [rows, name] of [[regions,'regions'],[customers,'customers'],[products,'products'],[orders,'orders'],[items,'items']]) {
    unique(rows,'id',name);
    if (name!=='items') unique(rows, name==='orders'?'orderNo':'code', name);
  }
  assertEqual(regions.length,5,'regions.count'); assertEqual(customers.length,200,'customers.count'); assertEqual(products.length,50,'products.count');
  const regionMap=new Map(regions.map(r=>[String(r.id),r]));
  const regionCodes=new Map(regions.map(r=>[r.code,r]));
  const customerMap=new Map(customers.map(c=>[String(c.id),c]));
  const productMap=new Map(products.map(p=>[String(p.id),p]));
  const orderMap=new Map(orders.map(o=>[String(o.id),o]));
  const profileMap=new Map(profiles.map(c=>[c.code,c]));
  assertEqual(profiles.length,200,'profile.config.count'); unique(profiles,'code','profiles');
  for (const [code,name,count] of REGIONS) {
    assertEqual(regionCodes.get(code)?.name,name,`region.${code}.name`);
    assertEqual(customers.filter(c=>String(c.regionId)===String(regionCodes.get(code)?.id)).length,count,`region.${code}.quota`);
    for(let seq=1;seq<=count;seq++) {
      const customer=customers.find(c=>c.code===`${code}-${String(seq).padStart(3,'0')}`);
      assertEqual(customer?.name,`${name}企业客户${String(seq).padStart(3,'0')}`,`customer.${code}.${seq}.identity`);
      assertEqual(String(customer.regionId),String(regionCodes.get(code).id),`customer.${customer.code}.region`);
    }
  }
  for(const [field,counts] of [['activity',{HIGH:40,MEDIUM:100,LOW:60}],['category',{ELECTRONICS:60,OFFICE_SUPPLIES:70,CONSUMABLES:45,FURNITURE:25}]]) {
    for(const [key,count] of Object.entries(counts)) assertEqual(profiles.filter(c=>c[field]===key).length,count,`profiles.${field}.${key}`);
  }
  for(const c of customers) { const p=profileMap.get(c.code); check(p&&p.frequency>=.8&&p.frequency<=1.2,`customer.${c.code}.profile`,'valid profile',JSON.stringify(p)); }
  for(const p of products) {
    const expected=dictionary.find(d=>d.code===p.code);
    check(expected,`product.${p.code}`,'dictionary member','missing');
    for(const field of ['name','category','brand','series']) assertEqual(p[field],expected[field],`product.${p.code}.${field}`);
  }
  for(const [field,count] of [['category',4],['brand',8],['series',16]]) assertEqual(new Set(products.map(p=>p[field])).size,count,`products.${field}.count`);
  const itemGroups=new Map();
  for(const item of items) {
    const oid=String(item.orderId), pid=String(item.productId);
    check(orderMap.has(oid),`item.${item.id}.order`,'existing FK',oid);
    const p=productMap.get(pid); check(p,`item.${item.id}.product`,'existing FK',pid);
    const limit={ELECTRONICS:5,OFFICE_SUPPLIES:30,CONSUMABLES:50,FURNITURE:5}[p.category];
    check(Number.isInteger(item.quantity)&&item.quantity>=1&&item.quantity<=limit,`item.${item.id}.quantity`,`1..${limit}`,item.quantity);
    const price=cents(item.unitPrice), amount=cents(item.lineAmount);
    assertEqual(price,cents(dictionary.find(d=>d.code===p.code).price),`item.${item.id}.fixedPrice`);
    assertEqual(amount,BigInt(item.quantity)*price,`item.${item.id}.lineAmount`);
    if(!itemGroups.has(oid)) itemGroups.set(oid,[]); itemGroups.get(oid).push(item);
  }
  const aggregate={global:new Map(),region:new Map(),customer:new Map(),product:new Map(),month:new Map(),quarter:new Map()};
  const sequence=new Map();
  for(const order of orders) {
    const at=`order.${order.orderNo}`;
    const customer=customerMap.get(String(order.customerId)); check(customer,`${at}.customer`,'existing FK',order.customerId);
    check(regionMap.has(String(order.regionId)),`${at}.region`,'existing FK',order.regionId);
    assertEqual(String(order.regionId),String(customer.regionId),`${at}.customerRegion`);
    assertEqual(order.status,'PAID',`${at}.status`);
    check(order.paidAt instanceof Date&&!Number.isNaN(order.paidAt.getTime()),`${at}.paidAt`,'timestamp',order.paidAt);
    check(order.createdAt>=START&&order.createdAt<=order.paidAt&&order.paidAt<AS_OF,`${at}.window`,`${START.toISOString()} <= created <= paid < ${AS_OF.toISOString()}`,`${order.createdAt.toISOString()},${order.paidAt.toISOString()}`);
    assertEqual(order.createdAt.getMilliseconds(),0,`${at}.created.second`); assertEqual(order.paidAt.getMilliseconds(),0,`${at}.paid.second`);
    check(order.paidAt-order.createdAt<=172800000,`${at}.delay`,'<=48h',(order.paidAt-order.createdAt)/1000);
    const ym=month(order.paidAt).replace('-',''); const prefix=`${customer.code}-${ym}-`;
    check(order.orderNo.startsWith(prefix)&&/^\d{3,}$/.test(order.orderNo.slice(prefix.length)),`${at}.identity`,prefix+'NNN',order.orderNo);
    const key=`${customer.code}|${ym}`; if(!sequence.has(key)) sequence.set(key,[]); sequence.get(key).push(Number(order.orderNo.slice(prefix.length)));
    const lines=itemGroups.get(String(order.id))||[];
    check(lines.length>=1&&lines.length<=5,`${at}.lines`,'1..5',lines.length); unique(lines,'productId',at);
    const sum=lines.reduce((n,i)=>n+cents(i.lineAmount),0n);
    assertEqual(cents(order.paidAmount),sum,`${at}.paidAmount`);
    const region=regionMap.get(String(order.regionId)).code;
    for(const [dimension,key] of [['global','ALL'],['region',region],['customer',customer.code],['month',month(order.paidAt)],['quarter',quarter(order.paidAt)]]) add(aggregate[dimension],key,sum);
    for(const line of lines) add(aggregate.product,productMap.get(String(line.productId)).code,cents(line.lineAmount));
  }
  for(const [key,seq] of sequence) seq.sort((a,b)=>a-b).forEach((s,i)=>assertEqual(s,i+1,`orderSequence.${key}`));
  const total=aggregate.global.get('ALL')||0n;
  for(const [dimension,group] of Object.entries(aggregate)) assertEqual([...group.values()].reduce((a,b)=>a+b,0n),total,`conservation.${dimension}`);
  return {aggregate,counts:{regions:regions.length,customers:customers.length,products:products.length,orders:orders.length,items:items.length},total_cents:total.toString()};
}

export function comparison(asOf, kind) {
  const parts=localDate(asOf); const year=Number(parts.slice(0,4)), m=Number(parts.slice(5,7))-1;
  const index=kind==='month'?m:Math.floor(m/3)*3;
  const start=new Date(Date.UTC(year,index,1)-8*3600000);
  const previousStart=new Date(Date.UTC(year,index-(kind==='month'?1:3),1)-8*3600000);
  const requestedEnd=new Date(previousStart.getTime()+asOf.getTime()-start.getTime());
  const previousEnd=new Date(Math.min(start.getTime(),requestedEnd.getTime()));
  return {start,end:asOf,previousStart,previousEnd,truncated:requestedEnd>start};
}
export function windowAggregate(data, start, end, region=null, dimension=null) {
  const groups=new Map(), customerById=new Map(data.customers.map(c=>[String(c.id),c.code]));
  const productById=new Map(data.products.map(p=>[String(p.id),p.code]));
  const regionId=region===null?null:String(data.regions.find(r=>r.code===region)?.id);
  const selected=data.orders.filter(o=>o.status==='PAID'&&o.paidAt>=start&&o.paidAt<end&&(regionId===null||String(o.regionId)===regionId));
  if(dimension==='product') {
    const ids=new Set(selected.map(o=>String(o.id)));
    for(const item of data.items) if(ids.has(String(item.orderId))) add(groups,productById.get(String(item.productId)),cents(item.lineAmount));
  } else for(const order of selected) add(groups,dimension==='customer'?customerById.get(String(order.customerId)):'ALL',cents(order.paidAmount));
  return {coverage:start>=START&&end<=AS_OF?'covered':'insufficient',count:selected.length,cents:selected.reduce((n,o)=>n+cents(o.paidAmount),0n),groups};
}
export function change(current,previous) {
  return {current_cents:current.toString(),previous_cents:previous.toString(),delta_cents:(current-previous).toString(),
    rate:previous===0n?null:Number(current-previous)/Number(previous),
    zero_base:previous===0n?(current===0n?'both_zero':'previous_zero'):null};
}

export async function sqlCrossCheck(tx, data, validated) {
  const checks=[];
  for(const [dimension,expression] of [
    ['global',Prisma.sql`'ALL'`],['region',Prisma.sql`r.code`],['customer',Prisma.sql`c.code`],
    ['month',Prisma.sql`to_char(o.paid_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM')`],
    ['quarter',Prisma.sql`to_char(o.paid_at AT TIME ZONE 'Asia/Shanghai','YYYY-"Q"Q')`],
  ]) {
    const rows=await tx.$queryRaw`SELECT ${expression} AS key,(sum(o.paid_amount)*100)::bigint AS cents
      FROM sales_orders o JOIN regions r ON r.id=o.region_id JOIN customers c ON c.id=o.customer_id
      WHERE o.status='PAID' AND o.paid_at>=${START} AND o.paid_at<${AS_OF} GROUP BY 1 ORDER BY 1`;
    const actual=new Map(rows.map(r=>[r.key,BigInt(r.cents)]));
    assertEqual(actual.size,validated.aggregate[dimension].size,`sql.${dimension}.groups`);
    for(const [key,n] of validated.aggregate[dimension]) assertEqual(actual.get(key),n,`sql.${dimension}.${key}`);
    checks.push(`${dimension}: ${rows.length} groups PASS`);
  }
  const productRows=await tx.$queryRaw`SELECT p.code AS key,(sum(i.line_amount)*100)::bigint AS cents
    FROM sales_order_items i JOIN sales_orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id
    WHERE o.status='PAID' AND o.paid_at>=${START} AND o.paid_at<${AS_OF} GROUP BY p.code ORDER BY p.code`;
  assertEqual(productRows.length,validated.aggregate.product.size,'sql.product.groups');
  for(const row of productRows) assertEqual(BigInt(row.cents),validated.aggregate.product.get(row.key),`sql.product.${row.key}`);
  checks.push(`product: ${productRows.length} groups PASS`);
  const windows=[];
  for(const kind of ['month','quarter']) { const w=comparison(AS_OF,kind); windows.push([`${kind}.current`,w.start,w.end,null],[`${kind}.previous`,w.previousStart,w.previousEnd,null],['EC.'+kind+'.current',w.start,w.end,'EC'],['EC.'+kind+'.previous',w.previousStart,w.previousEnd,'EC']); }
  windows.push(['empty',AS_OF,new Date('2026-12-01T00:00:00+08:00'),null]);
  for(const [label,start,end,region] of windows) {
    const expected=windowAggregate(data,start,end,region);
    const [row]=await tx.$queryRaw`SELECT count(*)::integer AS count,(coalesce(sum(o.paid_amount),0)*100)::bigint AS cents
      FROM sales_orders o JOIN regions r ON r.id=o.region_id WHERE o.status='PAID'
      AND o.paid_at>=${start} AND o.paid_at<${end} AND (${region}::text IS NULL OR r.code=${region})`;
    assertEqual(row.count,expected.count,`sql.window.${label}.count`); assertEqual(BigInt(row.cents),expected.cents,`sql.window.${label}.cents`);
    for(const dimension of ['customer','product']) {
      const rows=dimension==='customer'?await tx.$queryRaw`SELECT c.code AS key,(sum(o.paid_amount)*100)::bigint AS cents
        FROM sales_orders o JOIN customers c ON c.id=o.customer_id JOIN regions r ON r.id=o.region_id
        WHERE o.status='PAID' AND o.paid_at>=${start} AND o.paid_at<${end} AND (${region}::text IS NULL OR r.code=${region}) GROUP BY c.code`
        :await tx.$queryRaw`SELECT p.code AS key,(sum(i.line_amount)*100)::bigint AS cents
        FROM sales_order_items i JOIN sales_orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id JOIN regions r ON r.id=o.region_id
        WHERE o.status='PAID' AND o.paid_at>=${start} AND o.paid_at<${end} AND (${region}::text IS NULL OR r.code=${region}) GROUP BY p.code`;
      const groups=windowAggregate(data,start,end,region,dimension).groups;
      assertEqual(rows.length,groups.size,`sql.window.${label}.${dimension}.size`);
      for(const row of rows) assertEqual(BigInt(row.cents),groups.get(row.key),`sql.window.${label}.${dimension}.${row.key}`);
    }
    checks.push(`${label}: ${expected.count} orders, ${expected.cents} cents PASS`);
  }
  const columns=await tx.$queryRaw`SELECT column_name,data_type,character_maximum_length,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name IN ('category','brand','series')`;
  assertEqual(columns.length,3,'schema.product.dimensions');
  for(const col of columns) { assertEqual(col.data_type,'character varying',`schema.${col.column_name}.type`); assertEqual(col.character_maximum_length,{category:32,brand:50,series:100}[col.column_name],`schema.${col.column_name}.length`); assertEqual(col.is_nullable,'NO',`schema.${col.column_name}.nullable`); assertEqual(col.column_default,null,`schema.${col.column_name}.default`); }
  const constraints=await tx.$queryRaw`SELECT conname FROM pg_constraint WHERE conrelid='public.products'::regclass AND conname IN ('products_category_check','products_brand_nonblank','products_series_nonblank') AND contype='c' AND convalidated`;
  assertEqual(constraints.length,3,'schema.product.dimension.checks');
  checks.push('Product VARCHAR/NOT NULL/no-default/CHECK catalog PASS');
  return checks;
}

export async function verify(db, profiles, dictionary) {
  return db.$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const data=await readSnapshot(tx);
    const result=validateSnapshot(data,profiles,dictionary);
    const sql=await sqlCrossCheck(tx,data,result);
    return {data,result,sql};
  },{isolationLevel:'RepeatableRead',timeout:60000});
}
