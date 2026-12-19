'use strict';
const {test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {handler}=require('../netlify/functions/register.js');
const {sweep}=require('../netlify/functions/lib/listings.js');
const original=global.fetch;
const env={...process.env};
let db,store,revision,pin,existing,smtpFail,patchFail,history,calls;
const example={email:'qa@example.invalid',firstName:'New',lastName:'Investor',mobile:'07700900123',requirements:[[],[],[],[]]};
const submit=async (code='',extra={})=>{
 const result=await handler({httpMethod:'POST',live:true,listingsRoute:true,store,
   body:JSON.stringify({...example,...extra,verificationCode:code})});
 return {status:result.statusCode,...JSON.parse(result.body)};
};
beforeEach(()=>{
 Object.assign(process.env,{NOTION_TOKEN:'mock',PK_Register_Brevo_Key:'mock',LISTINGS_ENABLED:'true'});
 db=new Map();revision=0;calls=[];existing=true;smtpFail=patchFail=false;history=[];
 store={
  getWithMetadata:async k=>db.get(k),
  async setJSON(k,data,opts){
   if(opts.onlyIfNew?db.has(k):opts.onlyIfMatch!==db.get(k)?.etag)return {modified:false};
   const etag=String(++revision);
   db.set(k,{data,etag});return {modified:true,etag};
  },
  async *list(){yield {blobs:[...db.keys()].map(key=>({key}))}},
  async delete(k){db.delete(k)}
 };
 global.fetch=async(url,opts)=>{
   const body=JSON.parse(opts.body);calls.push({url,body});
   if(url.endsWith('/smtp/email')){
     pin=body.textContent.match(/\d{8}/)[0];
     return new Response('{}',{status:smtpFail?503:201});
   }
   if(url.endsWith('/query'))return Response.json({results:existing?[{id:'record',properties:{
    'Full Name':{type:'title',title:[{plain_text:'Prior Investor'}]},Phone:{phone_number:'+447700900122'},
    'Preferred Region':{multi_select:[{name:'NW'}]},'Preferred Price Range':{select:{name:'Any'}}
   }}]:[]});
   if(url.endsWith('/children'))history.push(body);
   if(url.endsWith('/pages/record')&&patchFail)return new Response('{}',{status:503});
   return Response.json({});
 };
});
afterEach(()=>{global.fetch=original;process.env={...env}});
test('New and returning submissions require the same challenge before CRM access',async()=>{
 const first=await submit();assert(first.verificationRequired);db.clear();existing=false;
 assert.deepEqual(await submit(),first);assert(calls.every(x=>x.url.endsWith('/smtp/email')));
 assert((await submit(pin)).success);assert(calls.at(-1).url.endsWith('/pages'));
});
test('SMTP failure leaves no cooldown or CRM write and allows immediate retry',async()=>{
 smtpFail=true;assert.equal((await submit()).status,502);smtpFail=false;
 assert((await submit()).verificationRequired);assert.equal(calls.length,2);
 await submit();assert.equal(calls.length,2);
});
test('Failed CRM PATCH preserves the code, retry retains one snapshot and clears all filters',async()=>{
 await submit();patchFail=true;assert.equal((await submit(pin)).status,502);
 patchFail=false;assert((await submit(pin)).success);
 const p=calls.at(-1).body.properties;
 for(const key of ['Preferred Region','Preferred Strategy','Preferred Property Type'])assert.deepEqual(p[key].multi_select,[]);
 assert.equal(p['Preferred Price Range'].select,null);
 assert.equal(p.Phone.phone_number,'+447700900123');assert.equal(p['Full Name'].title[0].text.content,'New Investor');
 assert(Date.parse(p['Submitted At'].date.start));assert(!('Consent Given' in p));
 assert.equal(history.length,1);assert.match(JSON.stringify(history),/Prior Investor/);
 assert.match(JSON.stringify(history),/447700900122/);assert.match(JSON.stringify(history),/NW/);
 const count=calls.length;assert((await submit(pin)).verificationRequired);assert.equal(calls.length,count);
});
test('Only one competing redemption writes to the CRM',async()=>{
 await submit();const results=await Promise.all([submit(pin),submit(pin)]);
 assert.equal(results.filter(x=>x.success).length,1);assert.equal(history.length,1);
});
test('Verification binds preferences, contact details and consent, expires and limits guesses',async()=>{
 await submit();
 for(const extra of [{marketingConsent:true},{lastName:'Other'},{requirements:[['London'],[],[],[]]}])assert((await submit(pin,extra)).verificationRequired);
 for(let i=0;i<5;i++)await submit('00000000');
 assert((await submit(pin)).verificationRequired);
 db.clear();await submit();[...db.values()][0].data.sent-=601000;
 assert((await submit(pin)).verificationRequired);assert.equal(history.length,0);
});
test('Separate double opt-in starts only after save',async()=>{
 const extra={marketingConsent:true};await submit('',extra);assert.equal(calls.length,1);
 assert.equal((await submit(pin,extra)).newsletter,'requested');
 assert.deepEqual(calls.at(-1).body.includeListIds,[25]);assert(calls.at(-1).url.endsWith('doubleOptinConfirmation'));
});
test('Cleanup deletes used, legacy expired and stale keys and protects active records',async()=>{
 const entries=[{used:true,sent:Date.now()},{expired:true},{sent:0},{sent:Date.now()},{sent:0,lockUntil:Date.now()+30000}];
 entries.forEach((data,i)=>db.set(String(i).repeat(64),{data,etag:String(i)}));
 await sweep(store);assert.deepEqual([...db.keys()].map(x=>x[0]),['3','4']);
});
test('Origin, media type, honeypot, limits and preview isolation',async()=>{
 const host='https://deploy-preview-5--propertykickstart-register.netlify.app';
 for(const [name,type] of [['listings-register','application/json'],['listings-event','text/plain']]){
  const {default:run,config}=await import('../netlify/functions/'+name+'.mjs');
  const req=(origin,media,body)=>run(new Request(host+'/',{method:'POST',headers:{origin,'content-type':media},body}),{deploy:{context:'deploy-preview'}});
  assert(config.rateLimit.windowLimit>0);
  assert.equal((await req('https://other.invalid',type,'visit')).status,403);
  assert.equal((await req(host,'application/xml','visit')).status,415);
  if(type==='text/plain'){
   assert.equal((await req(host,type+';charset=UTF-8','visit')).status,204);
   assert.equal((await req(host,type,'not-an-event')).status,400);
  }else{
   assert.equal((await req(host,type,JSON.stringify({...example,companyWebsite:'bot'}))).status,400);
   assert((await (await req(host,type,JSON.stringify(example))).json()).preview);
  }
 }
 assert.equal(calls.length,0);
});
test('Server field lengths are enforced and invalid bands fail before sending',async()=>{
 for(const data of [{email:'a'.repeat(254)+'@example.org'},{mobile:'0'.repeat(33)},{requirements:[[],[],[],['£5,000,000+','Up to £125,000']]}])assert.equal((await submit('',data)).status,400);
 assert.equal(calls.length,0);
});
test('Both script hashes match CSP and host rules retain the separate root form',()=>{
 const read=p=>readFileSync(require('node:path').join(__dirname,'..',p),'utf8');
 const config=read('netlify.toml');
 for(const file of ['index.html','listings/index.html']){
  const script=read(file).match(/<script>([\s\S]*?)<\/script>/)[1];
  assert(config.includes('sha256-'+createHash('sha256').update(script).digest('base64')));
 }
 assert(config.includes("frame-ancestors 'none'"));
 assert(config.includes('https://listings.propertykickstart.co.uk/index.html'));
 assert(config.includes('https://register.propertykickstart.co.uk/listings/*'));
 assert(!read('404.html').includes('<form'));assert(read('listings/index.html').includes('noindex'));
});
