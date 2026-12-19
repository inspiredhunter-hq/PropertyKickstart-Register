const fs=require('fs')
;(async()=>{
const r=await fetch('https://api.brevo.com/v3/contacts/'+encodeURIComponent('hanna+listings2@propertykickstart.co.uk'),{headers:{'api-key':process.env.PK_Register_Brevo_Key}})
const b=await r.json()
fs.writeFileSync('listings/subscription.json',JSON.stringify({status:r.status,list25:b.listIds?.includes(25),suppressed:b.emailBlacklisted}))
fs.unlinkSync(__filename)
})()