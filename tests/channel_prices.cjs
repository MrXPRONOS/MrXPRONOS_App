const {quote,median}=require('../scripts/channel_prices.cjs');
const assert=require('node:assert/strict');
const c={n:10000,owner:true,confirmed:true,cat:'Films',age:2,views:[800,950,1000,1200,1100]};
assert.equal(median([]),null);
assert.equal(median([6,4,1,2]),3);
assert.deepEqual([quote(c).low,quote(c).target,quote(c).ask],[20000,25000,30000]);
assert.equal(quote(c).ok,true);
for(const cat of ['Actu foot','Crypto'])assert.equal(quote({...c,cat}).target,cat==='Crypto'?40000:30000);
for(const change of [{owner:false},{confirmed:false},{reserve:true},{views:[400]},{review:true},{age:9},{views:[1,1,1,1,1]},{views:[999,999,1000,1001,90000]}])
  assert.equal(quote({...c,...change}).ok,false);
for(const change of [{n:0},{n:null},{cat:'Autre'},{views:[]},{views:[0,0]},{age:35}])
  assert.equal(quote({...c,...change}).target,null);
assert.equal(quote(c,{Films:5}).target,50000);
assert.ok(quote({...c,views:[100,100,100]}).target<quote(c).target);
assert.equal(quote({...c,views:[800,950,1000,1200,99999]}).target,25000);
const {comparison}=require('../scripts/channel_prices.cjs');
assert.deepEqual(comparison({...c,cat:'À classer'}),{measured:true,targets:[25000,30000,40000]});
assert.equal(comparison({...c,views:[]}).measured,false);
assert.equal(comparison({...c,views:[0,0]}).measured,false);
assert.equal(comparison({...c,n:null}),null);
assert.equal(comparison({...c,owner:false}),null);
