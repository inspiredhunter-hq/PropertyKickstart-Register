import {check} from './lib/listings-request.mjs'

import register from './register.js'

export default async (request,context) => {
  const headers={'Content-Type':'application/json','Cache-Control':'no-store'}
  if(request.method!=='POST')return new Response('{}',{status:405,headers})
  const status=check(request,'application/json')
  if(status)return new Response(null,{status})
  const body=await request.text()
  if(body.length>12000)return new Response('{}',{status:413,headers})
  let data
  try { data=JSON.parse(body) }catch{}
  if(data?.companyWebsite || !Array.isArray(data?.requirements))return new Response('{}',{status:400,headers})
  const live=context?.deploy?.context==='production' && context.deploy.published===true && new URL(request.url).hostname==='listings.propertykickstart.co.uk'
  if(live && process.env.LISTINGS_ENABLED!=='true')return new Response(JSON.stringify({error:'Registration is temporarily unavailable. Please try again later.'}),{status:503,headers})
  const store=live && (await import('@netlify/blobs')).getStore({name:'listings-confirmations',consistency:'strong'})
  const result=await register.handler({httpMethod:'POST',body,store,live,listingsRoute:true})
  return new Response(result.body,{status:result.statusCode,headers})
}

export const config={rateLimit:{windowLimit:20,windowSize:60,aggregateBy:['ip','domain']}}

