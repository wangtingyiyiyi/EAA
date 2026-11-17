import { cents, month, quarter, comparison, windowAggregate, change } from './verify.mjs';
const START=new Date('2024-11-01T00:00:00+08:00'), AS_OF=new Date('2026-11-15T20:00:00+08:00');
function count(values) { const result={}; for(const v of values) result[v]=(result[v]||0)+1; return result; }
function distribution(values, theoretical) { const counts=count(values); return {theoretical,actual:Object.fromEntries(Object.keys(theoretical).map(k=>[k,{count:counts[k]||0,proportion:values.length?(counts[k]||0)/values.length:null}]))}; }
function summary(values) { const a=[...values].sort((a,b)=>a-b); const q=p=>{if(!a.length)return null;const h=(a.length-1)*p;return a[Math.floor(h)]+(a[Math.ceil(h)]-a[Math.floor(h)])*(h-Math.floor(h));}; return {n:a.length,mean:a.length?a.reduce((a,b)=>a+b,0)/a.length:null,min:a[0]??null,p10:q(.1),p50:q(.5),p90:q(.9),max:a.at(-1)??null}; }
function amountSummary(values, lower, upper) {
  // Exact sums and comparisons in BigInt cents; conversion only for displayed diagnostic means/quantiles.
  const total=values.reduce((a,b)=>a+b,0n), n=values.length;
  const below=values.filter(v=>v<BigInt(lower)*100n).length, above=values.filter(v=>v>BigInt(upper)*100n).length;
  const sorted=[...values].sort((a,b)=>a<b?-1:a>b?1:0);
  const percentile=p=>{if(!n)return null;const h=(n-1)*p;return Number(sorted[Math.floor(h)])/100+(Number(sorted[Math.ceil(h)]-sorted[Math.floor(h)])/100)*(h-Math.floor(h));};
  return {n,mean_cny:n?Number(total)/100/n:null,p10_cny:percentile(.1),p50_cny:percentile(.5),p90_cny:percentile(.9),
    soft_target_cny:[lower,upper],below: n?below/n:null,within:n?(n-below-above)/n:null,above:n?above/n:null};
}
function monthTimeWeights(year,m) {
  const days=new Date(Date.UTC(year,m,0)).getUTCDate(); let weekdays=0;
  for(let d=1;d<=days;d++){const day=new Date(Date.UTC(year,m-1,d)).getUTCDay();if(day!==0&&day!==6) weekdays++;}
  const hours=[[0,6,.001875*6],[6,9,.045],[9,12,.34],[12,14,.1275],[14,18,.3825],[18,22,.09],[22,24,.001875*2]];
  let ratio=0; const masses={weekday:0,work_hours:0}; const slots={};
  for(let d=1;d<=days;d++) {
    const date=new Date(Date.UTC(year,m-1,d)-8*3600000), day=new Date(Date.UTC(year,m-1,d)).getUTCDay();
    const weekday=day!==0&&day!==6, dw=weekday?.85/weekdays:.15/(days-weekdays);
    for(const [a,b,w] of hours) {
      const start=date.getTime()+a*3600000,end=date.getTime()+b*3600000;
      const seconds=Math.max(0,Math.min(end,AS_OF.getTime())-Math.max(start,START.getTime()))/1000;
      const mass=dw*w*seconds/((b-a)*3600); ratio+=mass;
      if(weekday)masses.weekday+=mass; if(a>=9&&b<=18)masses.work_hours+=mass;
      slots[`${a}-${b}`]=(slots[`${a}-${b}`]||0)+mass;
    }
  }
  return {ratio,...masses,slots};
}
export function diagnostics(data,profiles,validated) {
  const profileMap=new Map(profiles.map(p=>[p.code,p]));
  const customerMap=new Map(data.customers.map(c=>[String(c.id),{...c,...profileMap.get(c.code)}]));
  const productMap=new Map(data.products.map(p=>[String(p.id),p]));
  const orders=new Map(data.orders.map(o=>[String(o.id),o]));
  const linesByOrder=count(data.items.map(i=>String(i.orderId)));
  const result={status:'REPORTED / 待 Main 审阅; no soft thresholds',quantile:'R7 linear interpolation (n-1)*p',
    frequency:{theoretical:{distribution:'U(0.8,1.2)',mean:1},actual:summary(profiles.map(c=>c.frequency))},
    orders_by_activity:{},amount_by_activity:{},quantity_tiers:{},preference:{}};
  const season=[.9,.75,1.1,1,1,1,.95,.95,1.05,.9,1.1,1.2], rates={LOW:.5,MEDIUM:2,HIGH:5};
  const months={}; let y=2024,m=11;
  while(y<2026||(y===2026&&m<=11)) {months[`${y}-${String(m).padStart(2,'0')}`]=monthTimeWeights(y,m);if(m===12){y++;m=1;}else m++;}
  let expectedTotal=0,expectedWeekday=0,expectedWork=0; const expectedSlots={};
  const monthlyExpected={};
  for(const [activity,weights] of Object.entries({LOW:[.75,.2,.05],MEDIUM:[.6,.3,.1],HIGH:[.45,.4,.15]})) {
    const customers=profiles.filter(c=>c.activity===activity), selected=data.orders.filter(o=>customerMap.get(String(o.customerId)).activity===activity);
    let expected=0;
    for(const customer of customers) for(const [key,t] of Object.entries(months)) {
      const base=rates[activity]*customer.frequency*season[Number(key.slice(5))-1];
      const n=base*t.ratio; expected+=n; monthlyExpected[key]=(monthlyExpected[key]||0)+n;
      expectedTotal+=n;expectedWeekday+=base*t.weekday;expectedWork+=base*t.work_hours;
      for(const [slot,mass] of Object.entries(t.slots))expectedSlots[slot]=(expectedSlots[slot]||0)+base*mass;
    }
    result.orders_by_activity[activity]={customers:customers.length,base_monthly_lambda:rates[activity],expected_orders:expected,actual_orders:selected.length,
      per_customer:summary(customers.map(c=>selected.filter(o=>customerMap.get(String(o.customerId)).code===c.code).length))};
    const targets={LOW:[300,2000],MEDIUM:[1000,4000],HIGH:[3000,8000]}[activity];
    result.amount_by_activity[activity]=amountSummary(selected.map(o=>cents(o.paidAmount)),...targets);
    const items=data.items.filter(i=>customerMap.get(String(orders.get(String(i.orderId)).customerId)).activity===activity);
    const tiers=items.map(i=>{const cat=productMap.get(String(i.productId)).category;const bounds={ELECTRONICS:[1,3],FURNITURE:[1,3],OFFICE_SUPPLIES:[5,15],CONSUMABLES:[10,25]}[cat];return i.quantity<=bounds[0]?'small':i.quantity<=bounds[1]?'medium':'large';});
    result.quantity_tiers[activity]=distribution(tiers,Object.fromEntries(['small','medium','large'].map((k,i)=>[k,weights[i]])));
  }
  result.order_lines=distribution(data.orders.map(o=>linesByOrder[String(o.id)]),{1:.2,2:.3,3:.25,4:.15,5:.1});
  for(const category of ['ELECTRONICS','OFFICE_SUPPLIES','CONSUMABLES','FURNITURE']) {
    const items=data.items.filter(i=>customerMap.get(String(orders.get(String(i.orderId)).customerId)).category===category);
    result.preference[category]=distribution(items.map(i=>productMap.get(String(i.productId)).category),Object.fromEntries(['ELECTRONICS','OFFICE_SUPPLIES','CONSUMABLES','FURNITURE'].map(k=>[k,k===category?.6:.4/3])));
  }
  const delayBins=[[0,3600,.5],[3600,21600,.25],[21600,86400,.2],[86400,172801,.05]];
  const actualDelays=[],conditional=[0,0,0,0];let truncated=0;
  const times={weekday:0,work_hours:0,slots:{}};
  for(const o of data.orders) {
    const elapsed=(o.paidAt-START)/1000, maximum=Math.min(172800,elapsed), delay=(o.paidAt-o.createdAt)/1000;
    if(maximum<172800)truncated++;
    const masses=delayBins.map(([lo,hi,w])=>w*Math.max(0,Math.min(hi,maximum+1)-lo)/(hi-lo)),total=masses.reduce((a,b)=>a+b,0);
    masses.forEach((w,i)=>conditional[i]+=w/total);actualDelays.push(delayBins.findIndex(([lo,hi])=>delay>=lo&&delay<hi));
    const local=new Date(o.paidAt.getTime()+8*3600000),day=local.getUTCDay(),hour=local.getUTCHours();
    if(day!==0&&day!==6)times.weekday++;if(hour>=9&&hour<18)times.work_hours++;
    const [a,b]=[[0,6],[6,9],[9,12],[12,14],[14,18],[18,22],[22,24]].find(([a,b])=>hour>=a&&hour<b);
    times.slots[`${a}-${b}`]=(times.slots[`${a}-${b}`]||0)+1;
  }
  result.payment_delay={...distribution(actualDelays,{0:.5,1:.25,2:.2,3:.05}),left_boundary_conditioned_orders:truncated,
    conditional_expected_counts:conditional,seconds:summary(data.orders.map(o=>(o.paidAt-o.createdAt)/1000))};
  const n=data.orders.length;
  result.paid_time={theoretical_full_month:{weekday:.85,work_hours:.85,slots:{'0-6':.01125,'6-9':.045,'9-12':.34,'12-14':.1275,'14-18':.3825,'18-22':.09,'22-24':.00375}},
    theoretical_with_partial_month:{weekday:expectedWeekday/expectedTotal,work_hours:expectedWork/expectedTotal,slots:Object.fromEntries(Object.entries(expectedSlots).map(([k,v])=>[k,v/expectedTotal]))},
    actual:{n,weekday:n?times.weekday/n:null,work_hours:n?times.work_hours/n:null,slots:Object.fromEntries(Object.entries(times.slots).map(([k,v])=>[k,{count:v,proportion:n?v/n:null}]))}};
  result.monthly=Object.fromEntries(Object.entries(months).map(([key,t])=>[key,{legal_time_weight_ratio:t.ratio,expected_orders:monthlyExpected[key],orders:data.orders.filter(o=>month(o.paidAt)===key).length,cents:(validated.aggregate.month.get(key)||0n).toString()}]));
  result.quarterly=Object.fromEntries([...validated.aggregate.quarter].map(([key,value])=>[key,{orders:data.orders.filter(o=>quarter(o.paidAt)===key).length,cents:value.toString()}]));
  result.regional_ranking=data.regions.map(r=>({region:r.code,name:r.name,cents:(validated.aggregate.region.get(r.code)||0n).toString()})).sort((a,b)=>BigInt(a.cents)>BigInt(b.cents)?-1:BigInt(a.cents)<BigInt(b.cents)?1:a.region.localeCompare(b.region));
  result.s01={window:[START.toISOString(),AS_OF.toISOString()],orders:n,cents:validated.total_cents};
  result.s02={};
  for(const kind of ['month','quarter']) {
    const w=comparison(AS_OF,kind),current=windowAggregate(data,w.start,w.end),previous=windowAggregate(data,w.previousStart,w.previousEnd);
    result.s02[kind]={windows:w,...change(current.cents,previous.cents),coverage:'covered',comparison:'same elapsed calendar days and time'};
  }
  const w=comparison(AS_OF,'quarter');
  const current=windowAggregate(data,w.start,w.end,'EC'),previous=windowAggregate(data,w.previousStart,w.previousEnd,'EC');
  result.s05={windows:w,...change(current.cents,previous.cents),decline:current.cents<previous.cents,
    current_orders:current.count,previous_orders:previous.count,interpretation:'客户与商品为不同拆解视角；不相加，不表示真实因果',decompositions:{}};
  for(const dimension of ['customer','product']) {
    const a=windowAggregate(data,w.start,w.end,'EC',dimension).groups,b=windowAggregate(data,w.previousStart,w.previousEnd,'EC',dimension).groups;
    const keys=[...new Set([...a.keys(),...b.keys()])].sort();
    const rows=keys.map(key=>({key,...change(a.get(key)||0n,b.get(key)||0n)}));
    const total=rows.reduce((n,r)=>n+BigInt(r.delta_cents),0n);
    if(total!==current.cents-previous.cents)throw new Error(`S05 ${dimension} conservation failed`);
    result.s05.decompositions[dimension]=rows.sort((a,b)=>BigInt(a.delta_cents)<BigInt(b.delta_cents)?-1:BigInt(a.delta_cents)>BigInt(b.delta_cents)?1:a.key.localeCompare(b.key));
  }
  const q3=windowAggregate(data,new Date('2026-07-01T00:00:00+08:00'),new Date('2026-10-01T00:00:00+08:00'),'EC');
  const q2=windowAggregate(data,new Date('2026-04-01T00:00:00+08:00'),new Date('2026-07-01T00:00:00+08:00'),'EC');
  result.s05.last_complete_quarter={windows:['2026Q3','2026Q2'],...change(q3.cents,q2.cents),decline:q3.cents<q2.cents};
  result.empty_result={window:[AS_OF.toISOString(),'2026-12-01T00:00:00+08:00'],...change(0n,0n),orders:0,coverage:'outside generated coverage; not a business growth comparison'};
  return result;
}
