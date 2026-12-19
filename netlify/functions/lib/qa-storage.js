const {createHash,randomInt,randomUUID}=require('node:crypto');
const hash=value=>createHash('sha256').update(value).digest('hex');
const url='https://api.brevo.com/v3/';
async function brevo(path,body){
  const r=await fetch(url+path,{method:'POST',headers:{'api-key':process.env.PK_Register_Brevo_Key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('Email provider unavailable');
}
exports.startSubscription=async email=>{
  await brevo('contacts/doubleOptinConfirmation',{email,includeListIds:[25],templateId:11,redirectionUrl:'https://listings.propertykickstart.co.uk/listings/confirmed.html'});
};
exports.verifyUpdate=async (event,email,values,code,capture)=>{
  const {connectLambda,getStore}=require('@netlify/blobs');
  connectLambda(event);
  const store=getStore({name:'listings-qa-1131'});
  const key=hash(email);
  const entry=await store.getWithMetadata(key,{type:'json'});
  const old=entry?.data,now=Date.now();
  const put=async data=>(await store.setJSON(key,data,entry?{onlyIfMatch:entry.etag}:{onlyIfNew:true})).modified;
  const challenge=error=>({verificationRequired:true,error});
  const fingerprint=hash(JSON.stringify(values));
  if(!code){
    if(old&&now-old.sent<60000)return challenge('Please wait a minute before requesting another code.');
    const pin=String(randomInt(10000000,100000000));
    const salt=randomUUID();
    if(!await put({salt,proof:hash(salt+pin),fingerprint,sent:now,tries:0}))return challenge('Please use the latest code.');
    await capture('smtp/email',{sender:{id:3},to:[{email}],subject:'Confirm your Property Kickstart requirements',textContent:'Enter '+pin+' on the Property Kickstart form to update your requirements. This code expires in 10 minutes. If you did not request this change, ignore this email. This code does not subscribe you to a newsletter.'});
    return challenge('');
  }
  if(!old)return challenge("Please wait a few seconds and try the same code again.");
  if(!old.proof||now-old.sent>=600000||old.tries>=5||old.fingerprint!==fingerprint)return challenge('Please request a new code.');
  if(hash(old.salt+code)!==old.proof){
    await put({...old,tries:old.tries+1});
    return challenge('Check your code or request a new one.');
  }
  if(!await put({sent:old.sent,used:true}))return challenge('Please request a new code.');
  return null;
};