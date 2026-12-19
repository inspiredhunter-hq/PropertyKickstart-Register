import {getStore} from '@netlify/blobs'
import register from './register.js'

export default async request => {
  const headers={'Content-Type':'application/json','Cache-Control':'no-store'}
  if(request.method!=='POST')return new Response('{}',{status:405,headers})
  const body=await request.text()
  if(body.length>12000)return new Response('{}',{status:413,headers})
  let data
  try { data=JSON.parse(body) }catch{}
  if(!Array.isArray(data?.requirements))return new Response('{}',{status:400,headers})
  const store=getStore({name:'listings-confirmations',consistency:'strong'})
  const result=await register.handler({httpMethod:'POST',body,store})
  return new Response(result.body,{status:result.statusCode,headers})
}
