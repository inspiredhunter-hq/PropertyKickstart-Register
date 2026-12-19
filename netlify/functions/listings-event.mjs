export default async (request,context)=>{
 const body=await request.text()
 if(request.method!=='POST'||!['visit','started','contact','left_started','left_contact','preview_complete','registered'].includes(body))return new Response(null,{status:400})
 const live=context?.deploy?.context==='production' && context.deploy.published===true && new URL(request.url).hostname==='listings.propertykickstart.co.uk' && process.env.LISTINGS_ENABLED==='true' && body!=='preview_complete'
 console.info(JSON.stringify({page:'listings',event:body,traffic:live?'live':'test'}))
 return new Response(null,{status:204})
}