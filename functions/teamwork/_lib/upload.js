// POST /teamwork/upload : 인수인계서 첨부 파일 업로드 허가(티켓)
//  action 'ticket' — 로그인한 팀원이 호출(Authorization: Bearer). 15분 동안 쓸 수 있는 서명된 업로드 티켓을 발급합니다.
//  action 'verify' — 드라이브 저장용 Apps Script 웹 앱(doctorville123 계정)이 파일 저장 전에 티켓을 확인합니다.
// 티켓 서명 키는 함수에 자동으로 들어오는 NHOST_ADMIN_SECRET에서 파생하므로 별도 비밀값 설정이 필요 없습니다.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {applyCors,bearer,readBody} from './http.js';
import {verifyRequestToken} from './auth.js';
import {withUser,errorBody} from './db.js';

export const TICKET_TTL_SEC=15*60;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64u=buf=>Buffer.from(buf).toString('base64url');
function signingKey(env=process.env){
 const secret=env.NHOST_ADMIN_SECRET;
 if(!secret)throw Object.assign(Error('서버에 NHOST_ADMIN_SECRET이 없습니다.'),{status:500});
 return createHash('sha256').update('teamwork-upload-v1:'+secret).digest();
}
export function signTicket({uid,name},env=process.env,now=Date.now()){
 if(!UUID.test(String(uid)))throw Object.assign(Error('잘못된 사용자입니다.'),{status:401});
 const body=b64u(JSON.stringify({u:uid,n:String(name||'').slice(0,100),e:Math.floor(now/1000)+TICKET_TTL_SEC,r:b64u(randomBytes(9))}));
 return body+'.'+b64u(createHmac('sha256',signingKey(env)).update(body).digest());
}
export function readTicket(ticket,env=process.env,now=Date.now()){
 const bad=()=>Object.assign(Error('업로드 권한이 없거나 만료되었습니다. 화면을 새로고침한 뒤 다시 첨부해주세요.'),{status:403});
 const [body,sig,extra]=String(ticket||'').split('.');
 if(!body||!sig||extra!==undefined||body.length>600)throw bad();
 const expected=createHmac('sha256',signingKey(env)).update(body).digest(),given=Buffer.from(sig,'base64url');
 if(given.length!==expected.length||!timingSafeEqual(given,expected))throw bad();
 let p;try{p=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{throw bad();}
 if(!UUID.test(String(p.u))||typeof p.e!=='number'||p.e*1000<=now)throw bad();
 return {uid:p.u,name:p.n||'',expiresAt:new Date(p.e*1000).toISOString()};
}

export default async function uploadHandler(req,res){
 if(applyCors(req,res))return;
 try{
  const b=await readBody(req),action=String(b?.action||'');
  if(action==='ticket'){
   const caller=await verifyRequestToken(bearer(req));
   const name=await withUser(caller.id,async c=>(await c.query('select name from teamwork.members where id=$1',[caller.id])).rows[0]?.name);
   if(!name)return res.status(403).json({ok:false,error:'팀원으로 등록된 계정만 파일을 첨부할 수 있습니다.'});
   return res.status(200).json({ok:true,ticket:signTicket({uid:caller.id,name}),expiresIn:TICKET_TTL_SEC});
  }
  if(action==='verify'){const t=readTicket(b.ticket);return res.status(200).json({ok:true,uid:t.uid,name:t.name,expiresAt:t.expiresAt});}
  res.status(400).json({ok:false,error:'지원하지 않는 요청입니다.'});
 }catch(err){
  if(err?.status&&!err.severity)return res.status(err.status).json({ok:false,error:err.message});
  const {status,body}=errorBody(err);res.status(status).json({ok:false,error:'처리 중 오류가 발생했습니다: '+body.error.message});
 }
}
