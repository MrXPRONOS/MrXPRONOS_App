// Same model in the private report and its offline editor. Amounts in XOF.
const baseRates = {Films:2.5, 'Actu foot':3, Crypto:4};
const fmt = n=>n==null?'—':n.toLocaleString('fr-FR',{maximumFractionDigits:1});
function median(a){
  const s=a.slice().sort((a,b)=>a-b), n=s.length;
  return n?(s[(n-1)>>1]+s[n>>1])/2:null;
}
function quote(c,rates=baseRates){
  const n=c.n,v=median(c.views),k=c.views.length,rate=rates[c.cat];
  const reach=n>0&&v!=null?v/n:null;
  const flags=[];
  if(c.owner!==true) flags.push('Propriété à confirmer');
  if(!Object.hasOwn(baseRates,c.cat))flags.push('Choisir la catégorie');
  if(!Number.isSafeInteger(n)||n<=0) flags.push('Abonnés à vérifier');
  if(c.error)flags.push('Relevé incomplet');
  if(!k)flags.push('Aucune vue mesurable sur la période');
  else if(k<5)flags.push('Moins de 5 posts mesurés');
  if(c.age==null||c.age>7) flags.push('Activité récente à vérifier');
  if(reach!==null&&reach<.02)flags.push('Portée inférieure à 2 %');
  if(reach>1)flags.push('Vues supérieures aux abonnés');
  if(v>0&&k>=5&&Math.max(...c.views)>5*v) flags.push('Pic de vues à examiner');
  if(c.review) flags.push('Vérifier le thème');
  if(c.reserve)flags.push('Canal à part');
  if(!c.confirmed)flags.push('Droits et transfert à vérifier');
  const empty={v,k,reach,flags,ask:null,target:null,low:null,ok:false};
  if(!Object.hasOwn(baseRates,c.cat)||!Number.isFinite(rate)||rate<=0||!Number.isSafeInteger(n)||n<=0||!k||v<=0||c.age==null||c.age>30)return empty;
  const factor=Math.max(.25,Math.min(1.8,Math.sqrt(reach/.10)));
  const activity=c.age<=7?1:c.age<=14?.85:.65;
  const raw=n*rate*factor*activity;
  const step=raw>=10000?500:raw>=1000?100:raw>=100?10:1;
  const round=x=>Math.max(1,Math.round(x/step)*step);
  return {...empty,ask:round(raw*1.2),target:round(raw),low:round(raw*.8),ok:flags.length===0};
}
function comparison(c,rates=baseRates){
  const measured=c.age!=null&&c.age<=30&&median(c.views)>0;
  if(!c.owner||!Number.isSafeInteger(c.n)||c.n<=0)return null;
  const data=measured?c:{...c,age:1,views:[c.n*.1]};
  const targets=Object.keys(baseRates).map(cat=>quote({...data,cat},rates).target);
  return {measured,targets};
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={quote,median,baseRates,comparison};
  if(require.main===module){
    const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    process.stdout.write(JSON.stringify(input.map(c=>({...quote(c),comparison:comparison(c)}))));
  }
}
