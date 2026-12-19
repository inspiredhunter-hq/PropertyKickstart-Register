import listings from './lib/listings.js'
export default async (_,context)=>{
 if(context?.deploy?.context!=='production'||!context.deploy.published||process.env.LISTINGS_ENABLED!=='true')return
 const {getStore}=await import('@netlify/blobs')
 await listings.sweep(getStore({name:'listings-confirmations',consistency:'strong'}))
}
export const config={schedule:'@hourly'}
