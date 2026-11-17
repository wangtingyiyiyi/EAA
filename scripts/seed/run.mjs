import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../lib.mjs';
import { PrismaClient, targetConnection, preflight, generate, dictionary, writeDataset, readSnapshot } from './database.mjs';
import { verify, validateSnapshot } from './verify.mjs';
import { diagnostics } from './diagnostics.mjs';

const [action,...args]=process.argv.slice(2);
const target=args.find(a=>a.startsWith('--target='))?.slice(9);
if(!['preflight','migrate','apply','verify'].includes(action)||args.some(a=>!/^--target=(development|test)$/.test(a))||args.length!==1) {
  throw new Error('Usage: node scripts/seed/run.mjs preflight|migrate|apply|verify --target=development|test');
}
const connection=targetConnection(target);
// Complete synchronous Python subprocesses before opening Prisma native connections.
const dataset=action==='apply'?generate():null;
const profiles=action==='verify'?generate(true):dataset?.customers;
const db=new PrismaClient({datasources:{db:{url:connection.url}},errorFormat:'minimal'});
const output=path.join(root,'.local/m13',target); mkdirSync(output,{recursive:true});
function save(name,value){writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n');}
let phase='preflight';
try {
  const before=await preflight(db,connection.expected);
  save(`${action}-preflight.json`,before); console.log(JSON.stringify(before));
  if(action==='migrate') {
    phase='migration';
    const pending=!before.migrations.some(m=>m.migration_name==='20261117030000_m13_product_dimensions'&&m.finished_at&&!m.rolled_back_at);
    if(pending&&before.counts.products!==0)throw new Error(`D09 Product nonempty: ${before.counts.products}; Main decision required`);
    await db.$disconnect();
    const migration=spawnSync('pnpm',['--filter','@eaa/api','exec','prisma','migrate','deploy'],{cwd:root,env:{...connection.env,DATABASE_URL:connection.url},stdio:'inherit'});
    if(migration.error)throw migration.error; if(migration.status!==0)throw new Error('Migration failed; inspect state before retry');
  }
  if(action==='apply') {
    phase='write';
    const result=await db.$transaction(async tx=>{
      await writeDataset(tx,dataset);
      // Refuse to commit an incomplete or inconsistent dataset. Post-commit verification reads again.
      validateSnapshot(await readSnapshot(tx),dataset.customers,dictionary);
      return {regions:dataset.regions.length,customers:dataset.customers.length,products:dataset.products.length,orders:dataset.orders.length,items:dataset.orders.reduce((n,o)=>n+o.items.length,0)};
    },{isolationLevel:'Serializable',timeout:120000});
    save('profiles.json',dataset.customers);
    save('generation.json',{python:dataset.python,seed:dataset.seed,start:dataset.start,demo_as_of:dataset.demo_as_of,month_ratios:dataset.month_ratios,expected_orders:dataset.expected_orders,counts:result});
    console.log('COMMITTED',JSON.stringify(result));
  }
  if(action==='apply'||action==='verify') {
    phase='verification';
    // Actual financial facts come from read-only DB queries; profiles are fixed Seed configuration.
    const {data,result,sql}=await verify(db,profiles,dictionary);
    const report={status:'PASS',counts:result.counts,total_cents:result.total_cents,sql_cross_checks:sql,checked_at:new Date().toISOString(),database:connection.expected};
    save('validation.json',report);phase='diagnostics';save('diagnostics.json',diagnostics(data,profiles,result));
    console.log('VALIDATION',JSON.stringify(report));console.log('Reports:',output);
  }
} catch(error) {
  const message=String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[REDACTED_CONNECTION]');
  const failure={status:'FAIL',phase,code:error.code||null,message,database:connection.expected,checked_at:new Date().toISOString()};
  save(`${action}-failure.json`,failure);
  if(phase==='verification')save('validation.json',failure);
  console.error('STOP',JSON.stringify(failure));
  process.exitCode=1;
} finally {await db.$disconnect();}
