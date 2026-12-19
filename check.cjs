const dns=require('node:dns').promises,fs=require('node:fs');
(async()=>{
const report=[]
for(const [host,type] of [['propertykickstart.co.uk','NS'],['listings.propertykickstart.co.uk','CNAME'],['listings.propertykickstart.co.uk','A'],['listings.propertykickstart.co.uk','AAAA']]){
 try{report.push(type+' '+(await dns.resolve(host,type)).join(','))}catch(e){report.push(type+' '+e.code)}
}
try{const r=await fetch('https://propertykickstart.co.uk/privacy',{signal:AbortSignal.timeout(8000)});const body=await r.text();report.push('privacy '+r.status+' '+new URL(r.url).pathname+' '+(body.match(/<title[^>]*>([^<]+)/i)?.[1]||'').slice(0,100)+' policy heading '+/<h[12][^>]*>[^<]*privacy/i.test(body))}catch(e){report.push('privacy check failed '+e.cause?.code)}
fs.writeFileSync('listings/check.txt',report.join('\n'))
})()