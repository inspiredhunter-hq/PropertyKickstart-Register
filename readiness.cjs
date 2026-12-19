const fs=require('fs')
async function run(){
 const headers={'api-key':process.env.PK_Register_Brevo_Key}
 const get=async path=>{const r=await fetch('https://api.brevo.com/v3/'+path,{headers});return r.ok?r.json():{status:r.status}}
 const [tpl,list,sender]=await Promise.all(['smtp/templates?limit=100&sort=desc','contacts/lists/25','senders'].map(get))
 return {list25:list.id===25&&/Saturday Supplement/i.test(list.name),sender3:sender.senders?.some(s=>s.id===3&&s.active)||sender.status||false,templates:tpl.templates?.filter(t=>/double opt|confirm.*subscr|\bdoi\b|subscription confirmation/i.test(t.name+' '+t.subject)).map(t=>({id:t.id,active:t.isActive,saturday:/saturday supplement/i.test(t.name+' '+t.subject),doiLink:/DOUBLEOPTIN/i.test(t.htmlContent||'')}))||tpl.status}
}
run().then(v=>fs.writeFileSync('listings/readiness.json',JSON.stringify(v)))