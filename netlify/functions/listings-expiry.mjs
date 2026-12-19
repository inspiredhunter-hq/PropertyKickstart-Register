import {getStore} from '@netlify/blobs'
// Remove expired proofs without overwriting a newer code for the same address.
export default async (_,context)=>{
 if(context?.deploy?.context!=='production'||!context.deploy.published||process.env.LISTINGS_ENABLED!=='true')return
 const store=getStore({name:'listings-confirmations',consistency:'strong'})
 const cutoff=Date.now()-600000
 for await(const page of store.list({paginate:true})){
   for(const {key} of page.blobs){
     if(!/^[0-9a-f]{64}$/.test(key))continue
     const row=await store.getWithMetadata(key,{type:'json'})
     if(row?.data?.sent<cutoff&&row.etag)await store.setJSON(key,{expired:true},{onlyIfMatch:row.etag})
   }
 }
}
export const config={schedule:'@hourly'}
