import {getStore} from '@netlify/blobs'
import register from './register.js'

export default async (request,context) => {
  const headers={'Content-Type':'application/json','Cache-Control':'no-store'}
  if(request.method!=='POST')return new Response('{}',{status:405,headers})
  const body=await request.text()
  if(body.length>12000)return new Response('{}',{status:413,headers})
  let data
  try { data=JSON.parse(body) }catch{}
  if(!Array.isArray(data?.requirements))return new Response('{}',{status:400,headers})
  const live=context?.deploy?.context==='production' && context.deploy.published===true && new URL(request.url).hostname==='listings.propertykickstart.co.uk'
  if(live && process.env.LISTINGS_ENABLED!=='true')return new Response(JSON.stringify({error:'Registration is temporarily unavailable. Please try again later.'}),{status:503,headers})
  const store=getStore({name:'listings-confirmations',consistency:'strong'})
  const result=await register.handler({httpMethod:'POST',body,store,live})
  return new Response(result.body,{status:result.statusCode,headers})
}

export const config={rateLimit:{windowLimit:20,windowSize:60,aggregateBy:['ip','domain'],action:'rate_limit'}}
