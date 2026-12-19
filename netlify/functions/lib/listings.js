const {createHash, randomInt, randomUUID} = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
const ttl = 600000;
const lease = 90000;
const challenge = error => ({verificationRequired:true, error});
const busy = () => challenge('Please wait a moment and try again.');
const refresh = () => challenge('Please request a new code.');

async function brevo(path, body) {
  const res = await fetch('https://api.brevo.com/v3/'+path, {
    method:'POST', headers:{'api-key':process.env.PK_Register_Brevo_Key,'Content-Type':'application/json'},
    body:JSON.stringify(body), signal:AbortSignal.timeout(6000)
  });
  if (!res.ok) throw Error('Email provider unavailable');
}
exports.startSubscription = email => brevo('contacts/doubleOptinConfirmation',{
  email, includeListIds:[25], templateId:11,
  redirectionUrl:'https://listings.propertykickstart.co.uk/listings/confirmed.html'
});

// Reserve delivery and saving separately. Only the owner of the current ETag
// can transition the record. No CRM lookup occurs before mailbox verification.
exports.verifyUpdate = async (store,email,values,code) => {
  const key=hash(email), now=Date.now(), fingerprint=hash(JSON.stringify(values));
  const entry=await store.getWithMetadata(key,{type:'json'});
  const old=entry?.data;
  if (old?.lockUntil>now || old?.deleting) return busy();
  if (entry && !entry.etag) throw Error('Missing revision');
  const save=(data,etag=entry?.etag)=>store.setJSON(key,data,etag?{onlyIfMatch:etag}:{onlyIfNew:true});
  if (!code) {
    if (old?.sent && now-old.sent<60000) return challenge('Please wait a minute before requesting another code.');
    const lock=await save({lockUntil:now+lease,created:now,operation:'sending'});
    if (!lock.modified) return busy();
    const pin=String(randomInt(10000000,100000000)), salt=randomUUID();
    try {
      await brevo('smtp/email',{sender:{id:3},to:[{email}],subject:'Confirm your Property Kickstart requirements',
        textContent:'Enter '+pin+' on the Property Kickstart form to confirm your requirements. This code expires in 10 minutes. If you did not request this, ignore this email. This code does not subscribe you to a newsletter.'});
    } catch {
      await save(old || {created:now},lock.etag);
      return {deliveryFailed:true};
    }
    const active=await save({salt,proof:hash(salt+pin),fingerprint,sent:Date.now(),tries:0},lock.etag);
    if (!active.modified) throw Error('Challenge unavailable');
    return challenge('');
  }
  if (!old?.proof || now-old.sent>=ttl || old.tries>=5 || old.fingerprint!==fingerprint) return refresh();
  if (!/^\d{8}$/.test(code) || hash(old.salt+code)!==old.proof) {
    await save({...old,tries:old.tries+1});
    return challenge('Check your code or request a new one.');
  }
  const locked=await save({...old,lockUntil:now+lease,operation:'saving'});
  if (!locked.modified) return busy();
  const {operation,lockUntil,...retry}=old;
  return {
    historyFor:old.historyFor,
    historySaved(id){retry.historyFor=id;},
    async finish(success){
      const result=await save(success?{sent:old.sent,used:true}:retry,locked.etag);
      if (!result.modified) throw Error('Verification state changed');
    }
  };
};

// Claim the exact version before removal. A concurrent resend wins if it
// has already replaced this version, and cannot race the subsequent delete.
exports.sweep = async store => {
  for await (const page of store.list({paginate:true})) {
    for (const {key} of page.blobs) {
      if (!/^[0-9a-f]{64}$/.test(key)) continue;
      const row=await store.getWithMetadata(key,{type:'json'});
      if (!row?.etag) continue;
      const data=row.data, now=Date.now();
      if (data.lockUntil>now) continue;
      if (!data.used && !data.expired && !data.deleting && now-(data.sent||data.created||0)<ttl) continue;
      const claim=await store.setJSON(key,{deleting:true},{onlyIfMatch:row.etag});
      if (claim.modified) await store.delete(key);
    }
  }
};
