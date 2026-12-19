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
 const r=await require('./netlify/functions/register').runControlled({httpMethod:'POST',body})
 report.push('registration '+r.statusCode+' '+(JSON.parse(r.body).success?'accepted':'incomplete'))
 return JSON.parse(r.body).success
 }
 const rows=await notion(b)
 if(rows.length!==1||rows[0].id.replaceAll('-','')!=='43b2aad7d30e8129b3aec07a19b44e7b')return report.push('wrong record')
 const lists=await brevo(b)
 report.push('opt-in '+(lists===null?'absent':lists.includes(8)?'member':'not on list'))
 if(lists?.includes(8))return
 const info=await fetch('https://api.brevo.com/v3/contacts/lists/8',{headers:{'api-key':env.PK_Register_Brevo_Key}})
 report.push('list '+info.status)
 if(!info.ok)return
 const actualFetch=global.fetch
 global.fetch=async (url,opt)=>{
 const r=await actualFetch(url,opt)
 if(url.startsWith('https://api.brevo.com/')&&opt.method==='POST'){
 const j=await r.clone().json().catch(()=>({}))
 report.push('response '+r.status+' '+String(j.code||'').replace(/[^a-z_]/gi,'').slice(0,32)+' '+['sms','email','list','attribute','ip address','phone'].filter(x=>String(j.message).toLowerCase().includes(x)).join(' '))
 }
 return r
 }
 await send(b,true,[['North West'],['Supported Living'],['Terraced House'],['£5,000,000+']])
 await delay(1600)
 report.push('B list 8 '+!!(await brevo(b))?.includes(8),'A mail absent '+((await brevo(a))===null))
}
run().catch(e=>report.push(/^(CRM|Mail) \d+$/.test(e.message)?e.message:'check failed')).finally(()=>{
 fs.writeFileSync('listings/qa-result.txt',report.join('\n'))
 fs.unlinkSync(__filename)
})