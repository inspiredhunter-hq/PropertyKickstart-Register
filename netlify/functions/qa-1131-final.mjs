import {getStore} from '@netlify/blobs'
import register from './register.js'
export default async request=>{
 const origin='https://deploy-preview-5--propertykickstart-register.netlify.app'
 if(new URL(request.url).origin!==origin||request.headers.get('origin')!==origin||request.method!=='POST')return new Response(null,{status:404})
 const store=getStore({name:'qa1131-fixed-1',consistency:'strong'})
 const code=(await request.formData()).get('code')
 if(code===null){
   const once=await store.setJSON('requested',{at:Date.now()},{onlyIfNew:true})
   if(!once.modified)return new Response('Already requested')
 }else if(!/^[0-9]{8}$/.test(code))return new Response('Invalid format')
 const body=JSON.stringify({firstName:'PK',lastName:'Listings QA 1',email:'hanna+listings1@propertykickstart.co.uk',mobile:'07700900861',marketingConsent:false,requirements:[['West Midlands'],['HMO'],['Terraced House'],['Up to £125,000']],verificationCode:code})
 const r=await register.handler({httpMethod:'POST',body,store,qa1131:true})
 const result=JSON.parse(r.body)
 return new Response(result.success?'Saved verified test preferences':result.error||'Verification requested',{headers:{'Cache-Control':'no-store'}})
}