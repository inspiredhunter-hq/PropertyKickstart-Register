const fs=require('node:fs')
async function run(){
 const env=process.env
 if(env.CONTEXT!=='deploy-preview'||env.REVIEW_ID!=='5'||env.HEAD!=='preview/listings-requirements')return ['scope mismatch']
 const test=require('./netlify/functions/lib/listings')
 const a='hanna+listings1@propertykickstart.co.uk',b='hanna+listings2@propertykickstart.co.uk'
 const report=[]
 const original=global.fetch
 global.fetch=async(url,opt)=>{
 const res=await original(url,opt)
 if(typeof url==='string'&&url.startsWith('https://api.brevo.com/v3/')&&opt?.method==='POST'){
 const body=await res.clone().json().catch(()=>({}))
 report.push([url.split('/').pop(),res.status,String(body.code||'').slice(0,32)])
 }
 return res
 }
 try{
 const result=await test.verifyUpdate(null,a,[[['London'],['Buy to Let'],['Apartment'],['£125,000 to £250,000']],false,'PK','Listings QA 1','+447700900861'],'')
 report.push(result.error?'rate limited':'challenge requested')
 }catch(e){report.push('verification '+e.name+' '+(e.message.includes('environment')?'storage unavailable':'failed'))}
 try{
 const res=await fetch('https://api.brevo.com/v3/contacts/'+encodeURIComponent(b),{headers:{'api-key':env.PK_Register_Brevo_Key}})
 const contact=await res.json()
 if(res.ok&&!contact.emailBlacklisted&&!contact.listIds.includes(25)){await test.startSubscription(b);report.push('confirmation requested')}
 else report.push('subscription skipped '+res.status)
 }catch{report.push('subscription failed')}
 return report
}
run().then(x=>fs.writeFileSync('listings/delivery.json',JSON.stringify(x))).finally(()=>fs.unlinkSync(__filename))