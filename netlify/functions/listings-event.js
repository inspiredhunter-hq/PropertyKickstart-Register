exports.handler=async ({httpMethod,body,headers={}})=>{
 if(httpMethod!=="POST"||!["visit","started","contact","left_started","left_contact","preview_complete","registered"].includes(body))return {statusCode:400,body:""};
 const live=headers.host==='listings.propertykickstart.co.uk' && process.env.LISTINGS_ENABLED==='true' && process.env.CONTEXT==='production' && body!=='preview_complete';
 console.info(JSON.stringify({page:"listings",event:body,traffic:live?"live":"test"}));
 return {statusCode:204,body:""};
}