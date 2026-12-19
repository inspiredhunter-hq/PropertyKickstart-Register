export function check(request, media) {
  if(request.method!=='POST') return 405
  const url=new URL(request.url)
  if(url.protocol!=='https:' || request.headers.get('origin')!==url.origin ||
    !(url.hostname==='listings.propertykickstart.co.uk' ||
      /^deploy-preview-[0-9]+--propertykickstart-register\.netlify\.app$/.test(url.hostname))) return 403
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!==media) return 415
  return 0
}
