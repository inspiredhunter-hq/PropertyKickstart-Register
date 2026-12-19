exports.handler=async ({httpMethod,body})=>{
 if(httpMethod!=="POST"||!["visit","started","contact","left_started","left_contact","preview_complete","registered"].includes(body))return {statusCode:400,body:""};
 console.info(JSON.stringify({page:"listings",event:body,context:process.env.CONTEXT}));
 return {statusCode:204,body:""};
}