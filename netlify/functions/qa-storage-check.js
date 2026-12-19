exports.handler=async event=>{
const reply=body=>({statusCode:200,headers:{'Content-Type':'text/plain','Cache-Control':'no-store'},body})
if(event.headers.host!=='deploy-preview-5--propertykickstart-register.netlify.app'||event.httpMethod!=='POST'||event.headers.origin!=='https://deploy-preview-5--propertykickstart-register.netlify.app')return {statusCode:404,body:'Unavailable'}
const {connectLambda,getStore}=require('@netlify/blobs')
connectLambda(event)
const store=getStore({name:'listings-qa-1131'})
const {createHash}=require('node:crypto')
const verify=require('./lib/qa-storage').verifyUpdate
const email='fixture1131b@example.invalid'
const key=createHash('sha256').update(email).digest('hex')
let pin
const results=[]
try{
 const reserve=await store.setJSON('only-once-02',{reserved:true},{onlyIfNew:true})
 if(!reserve.modified)return reply('Already tested')
 const run=async(code,values=['London'])=>verify(event,email,values,code,async(_,b)=>{pin=b.textContent.match(/[0-9]{8}/)[0]})
 const start=await run('')
 if(!pin||!start.verificationRequired)return reply('No challenge')
 const wait=async()=>new Promise(res=>setTimeout(res,1200))
 await wait()
 const changed=await run(pin,['Scotland'])
 results.push(['altered request refused',!!changed?.verificationRequired])
 const valid=await run(pin)
 results.push(['valid accepted',valid===null,valid?.error])
 const replay=await run(pin)
 results.push(['replay rejected',!!replay?.verificationRequired])
 await wait()
 const record=await store.get(key,{type:'json'})
 results.push(['proof removed',record?.used===true&&!record?.proof])
 const now=Date.now()
 await store.setJSON(key,{sent:now-700000,proof:'expired',tries:0,fingerprint:createHash('sha256').update(JSON.stringify(['London'])).digest('hex')})
 await wait()
 const expired=await run(pin)
 results.push(['expired challenge refused',expired?.error==='Please request a new code.',expired?.error])
 return reply(JSON.stringify(results))
}catch(e){return reply(JSON.stringify(results)+' '+e.name)}
finally{if(pin)await store.delete(key)}
}