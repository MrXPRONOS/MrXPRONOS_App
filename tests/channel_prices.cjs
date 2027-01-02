const {quote,median}=require('../scripts/channel_prices.cjs');
const assert=require('node:assert/strict');
const c={n:10000,owner:true,confirmed:true,cat:'Films',age:2,views:[800,950,1000,1200,1100]};
assert.equal(median([]),null);
assert.equal(median([6,4,1,2]),3);
assert.deepEqual([quote(c).low,quote(c).target,quote(c).ask],[50000,62500,75000]);
assert.equal(quote(c).ok,true);
for(const cat of ['Actu foot','Crypto'])assert.equal(quote({...c,cat}).target,87500);
for(const change of [{owner:false},{confirmed:false},{reserve:true},{views:[400]},{review:true},{age:9},{views:[1,1,1,1,1]},{views:[999,999,1000,1001,90000]}])
  assert.equal(quote({...c,...change}).ok,false);
for(const change of [{n:0},{n:null},{cat:'Autre'},{views:[]},{views:[0,0]},{age:35}])
  assert.equal(quote({...c,...change}).target,null);
assert.equal(quote(c,{Films:6000}).target,75000);
assert.ok(quote({...c,views:[100,100,100]}).target<quote(c).target);
assert.equal(quote({...c,views:[800,950,1000,1200,99999]}).target,62500);
const {comparison}=require('../scripts/channel_prices.cjs');
assert.deepEqual(comparison({...c,cat:'À classer'}),{measured:true,targets:[62500,87500,87500]});
assert.equal(comparison({...c,views:[]}).measured,false);
assert.equal(comparison({...c,views:[0,0]}).measured,false);
assert.equal(comparison({...c,n:null}),null);
assert.equal(comparison({...c,owner:false}),null);

for(const [cat,minimum] of [['Films',5000],['Actu foot',7000],['Crypto',7000]]){
  const standard=quote({...c,n:1000,cat,views:Array(10).fill(100)});
  assert.deepEqual([standard.low,standard.target,standard.ask],[minimum,minimum*1.25,minimum*1.5]);
  for(const n of [1,800,999,1000,1001,1500,10000]){
    for(const age of [1,8,15,29]){
      for(const views of [[1],[100],[5000],[],[0]]){
        const q=quote({...c,n,cat,age,views});
        assert.equal(q.low,minimum*n/1000);
        if(views[0])assert.ok(q.ask>=q.target && q.target>=q.low);
        else assert.ok(!q.ok && q.ask===null && q.target===null);
      }
    }
  }
  assert.equal(quote({...c,n:1000,cat},{[cat]:1}).low,minimum);
}
