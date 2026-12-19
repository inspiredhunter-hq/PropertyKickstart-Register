import {createHash} from 'node:crypto'
import {getStore} from '@netlify/blobs'
import qa from './lib/qa-storage.js'
export default async request=>{
const event={headers:{host:new URL(request.url).host,origin:request.headers.get('origin')},httpMethod:request.method}

const reply=body=>new Response(body,{headers:{'Cache-Control':'no-store'}})
if(event.headers.host!=='deploy-preview-5--propertykickstart-register.netlify.app'||event.httpMethod!=='POST'||event.headers.origin!=='https://deploy-preview-5--propertykickstart-register.netlify.app')return new Response('Unavailable',{status:404})
let store;try{store=event.store=getStore({name:'listings-qa-1131',consistency:'strong'})}catch(e){return reply(e.name)}
const verify=qa.verifyUpdate
const email='fixture1131c@example.invalid'
const key=createHash('sha256').update(email).digest('hex')
let pin
const results=[]
try{
 const reserve=await store.setJSON('only-once-03',{reserved:true},{onlyIfNew:true})
 if(!reserve.modified)return reply('Already tested')
 const run=async(code,values=['London'])=>verify(event,email,values,code,async(_,b)=>{pin=b.textContent.match(/[0-9]{8}/)[0]})
 const start=await run('')
 if(!pin||!start.verificationRequired)return reply('No challenge')
 const wait=async()=>new Promise(res=>setTimeout(res,1200))
 
 const changed=await run(pin,['Scotland'])
 results.push(['altered request refused',!!changed?.verificationRequired])
 const valid=await run(pin)
 results.push(['valid accepted',valid===null,valid?.error])
 const replay=await run(pin)
 results.push(['replay rejected',!!replay?.verificationRequired])
 
 const record=await store.get(key,{type:'json'})
 results.push(['proof removed',record?.used===true&&!record?.proof])
 const now=Date.now()
 await store.setJSON(key,{sent:now-700000,proof:'expired',tries:0,fingerprint:createHash('sha256').update(JSON.stringify(['London'])).digest('hex')})
 
 const expired=await run(pin)
 results.push(['expired challenge refused',expired?.error==='Please request a new code.',expired?.error])
 return reply(JSON.stringify(results))
}catch(e){return reply(JSON.stringify(results)+' '+e.name)}
finally{if(pin)await store.delete(key)}
}