exports.handler=async event=>{
const reply=body=>({statusCode:200,headers:{'Content-Type':'text/plain','Cache-Control':'no-store'},body})
if(event.headers.host!=='deploy-preview-5--propertykickstart-register.netlify.app'||event.httpMethod!=='POST'||event.headers.origin!=='https://deploy-preview-5--propertykickstart-register.netlify.app')return {statusCode:404,body:'Unavailable'}
try{
 const {connectLambda,getStore}=require('@netlify/blobs')
 connectLambda(event)
 const store=getStore({name:'listings-confirmations',consistency:'strong'})
 const once=await store.setJSON('qa1131-mailonce-v1',{reserved:true},{onlyIfNew:true})
 if(!once.modified)return reply('Already requested')
 const details=[[['London'],['Buy to Let'],['Apartment'],['£125,000 to £250,000']],false,'PK','Listings QA 1','+447700900861']
 const result=await require('./lib/listings').verifyUpdate(event,'hanna+listings1@propertykickstart.co.uk',details,'')
 return reply(result.error||'Verification email accepted')
}catch(e){return reply('Check failed: '+e.name+' '+(e.message.includes('provider')?'provider':'storage'))}
}