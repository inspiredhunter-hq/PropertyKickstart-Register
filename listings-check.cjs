const fs=require('node:fs')
const env=process.env
const report=[]
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function run(){
 if(env.CONTEXT!=='deploy-preview'||env.REVIEW_ID!=='5'||env.HEAD!=='preview/listings-requirements')return report.push('outside test scope')
 const notion=async email=>{
 await delay(480)
 const r=await fetch('https://api.notion.com/v1/data_sources/0c8ed56c-8c78-40ba-9f44-b8e8c97d0aec/query',{method:'POST',headers:{Authorization:'Bearer '+env.NOTION_TOKEN,'Notion-Version':'2025-09-03','Content-Type':'application/json'},body:JSON.stringify({filter:{property:'Email',email:{equals:email}},page_size:2})})
 if(!r.ok)throw Error('CRM '+r.status)
 return (await r.json()).results
 }
 const brevo=async email=>{
 const r=await fetch('https://api.brevo.com/v3/contacts/'+encodeURIComponent(email),{headers:{'api-key':env.PK_Register_Brevo_Key}})
 if(r.status===404)return null
 if(!r.ok)throw Error('Mail '+r.status)
 return (await r.json()).listIds
 }
 if(!env.NOTION_TOKEN)return report.push('CRM unavailable')
 const a='hanna+listings1@propertykickstart.co.uk',b='hanna+listings2@propertykickstart.co.uk'
 const mail=!!env.PK_Register_Brevo_Key
 const send=async(email,marketingConsent,requirements)=>{
 const body=JSON.stringify({firstName:'PK',lastName:'Listings QA '+(email===a?'1':'2'),mobile:email===a?'07700900861':'07700900862',email,marketingConsent,requirements,campaign:'Listings QA PR5',landingPageUrl:'https://deploy-preview-5--propertykickstart-register.netlify.app/listings/'})
 const r=await require('./controlled.cjs').handler({httpMethod:'POST',body})
 report.push('registration '+r.statusCode+' '+(JSON.parse(r.body).success?'accepted':'incomplete'))
 return JSON.parse(r.body).success
 }
 const rows=await notion(a)
 if(rows.length!==1||rows[0].id.replaceAll('-','')!=='43b2aad7d30e818689b3ee4c0fc2449d'||rows[0].properties['Preferred Region'].multi_select[0]?.name!=='EM')return report.push('skipped')
 if(await brevo(a)!==null)return report.push('unexpected subscription')
 fs.writeFileSync('controlled.cjs',fs.readFileSync('netlify/functions/register.js','utf8').replace('if (listings && (process.env.CONTEXT','if (listings && email !== "'+a+'" && (process.env.CONTEXT'))
 await send(a,false,[['London'],['Buy to Let'],['Apartment'],['£125,000 to £250,000']])
 await delay(1600)
 const after=await notion(a)
 report.push('same single record '+(after.length===1&&after[0].id===rows[0].id),'newsletter absent '+((await brevo(a))===null))
}
run().catch(e=>report.push(/^(CRM|Mail) \d+$/.test(e.message)?e.message:'check failed')).finally(()=>{
 fs.writeFileSync('listings/qa-result.txt',report.join('\n'))
 fs.rmSync('controlled.cjs',{force:true});fs.unlinkSync(__filename)
})