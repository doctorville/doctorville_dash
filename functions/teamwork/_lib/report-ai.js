// POST /teamwork/report-ai : 주간·월간 통합 보고서 GPT 요약 / 경영진 보고서 생성
// 필요한 환경 변수: OPENAI_API_KEY, 선택 OPENAI_REPORT_MODEL(기본 gpt-4.1-mini)
// 실행 방식: action 'start'는 OpenAI 백그라운드 작업을 접수만 하고 서명된 티켓을 돌려주며(1초 이내), 화면이 action 'poll'로 몇 초마다 확인합니다.
// 완료되면 서버가 결과를 검증·저장하고 OpenAI에 남은 결과를 바로 삭제합니다. Nhost 함수 실행 시간 제한(10초)에 걸리지 않습니다.
// action이 없으면 예전처럼 한 번에 처리합니다(실행 시간 제한이 넉넉한 환경용).
import {applyCors,bearer,readBody} from './http.js';
import {verifyRequestToken} from './auth.js';
import {withUser,execute,errorBody} from './db.js';
import {planMonthlyReview} from './monthly-review.js';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {summaryInstructions,metricHighlights,taskDigest,weeklyTaskDigest,sourceBoundSchema,validSummary,executiveSchema,executiveInstructions,executiveMetrics,validExecutive} from './summary.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// DB 접근(테스트에서 바꿔 끼울 수 있음). 모두 호출자 권한(RLS)으로 실행합니다.
export const dbStore={
 document:(userId,id)=>withUser(userId,async c=>(await execute(c,{action:'select',table:'report_documents',columns:'*',filters:[['eq','id',id]]}))[0]||null),
 role:userId=>withUser(userId,async c=>(await c.query('select role from teamwork.members where id=$1',[userId])).rows[0]?.role||null),
 rpc:(userId,fn,args)=>withUser(userId,c=>execute(c,{action:'rpc',fn,args},{server:true}))
};

const OPENAI='https://api.openai.com/v1/responses';
export function openAIBody({model,instructions,input,maxTokens,name,schema},{background=false}={}){
 return {model,store:background,...(background?{background:true}:{}),instructions,input,max_output_tokens:maxTokens,text:{format:{type:'json_schema',name,strict:true,schema}}};
}
export function parseOpenAI(output){
 if(output?.status!=='completed')throw Error(output?.status==='incomplete'?'GPT 응답이 길이 제한으로 끝나지 않았습니다. 다시 시도해주세요.':'GPT 요약이 완료되지 않았습니다. 다시 시도해주세요.');
 const text=output.output?.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('');
 if(!text?.trim())throw Error('GPT가 요약 내용을 반환하지 않았습니다. 모델 응답을 확인해주세요.');
 try{return {parsed:JSON.parse(text),model:output.model};}catch{throw Error('GPT 요약 JSON이 불완전합니다. 다시 시도해주세요.');}
}
export async function callOpenAI({apiKey,fetchImpl=fetch,...request}){
 const response=await fetchImpl(OPENAI,{method:'POST',signal:AbortSignal.timeout(110000),headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify(openAIBody(request))});
 if(!response.ok)throw Error('GPT 요청에 실패했습니다. 서버의 API 키·모델·사용 한도를 확인해주세요.');
 return parseOpenAI(await response.json());
}

// 계획 단계: 권한 확인·(claim=true면) 생성 시작 표시·입력 구성까지. 결과 {result:[status,payload]} 또는 {request, finish(parsed,model), abort()}
export async function planReportAI({user,body,store=dbStore,claim=true}){
 if(body?.mode==='monthly-review')return planMonthlyReview({user,body});
 const rpc=store.rpc;
 if(typeof body?.document_id!=='string'||!UUID.test(body.document_id))return {result:[400,{error:'잘못된 문서입니다.'}]};
 const doc=await store.document(user.id,body.document_id);
 if(!doc)return {result:[404,{error:'보고서를 찾을 수 없습니다.'}]};
 if(body.mode==='executive'){
  if(doc.kind!=='weekly')return {result:[400,{error:'주간 통합 보고서를 선택해주세요.'}]};
  const role=await store.role(user.id);
  if(role!=='admin')return {result:[403,{error:'관리자/책임자만 경영진 보고서를 생성할 수 있습니다.'}]};
  if(!doc.snapshot?.ai_summary)return {result:[400,{error:'1차 통합 보고서의 요약을 먼저 생성해주세요.'}]};
  if(claim)await rpc(user.id,'claim_executive_report_ai',{document_id:doc.id});
  const input=JSON.stringify({period:doc.period,summary:doc.snapshot.ai_summary,metrics:doc.snapshot.metrics,reports:doc.snapshot.reports});
  if(input.length>350000)throw Error('보고서 내용이 너무 많습니다. 관리자에게 문의해주세요.');
  return {request:{instructions:executiveInstructions,input,maxTokens:5000,name:'executive_report',schema:executiveSchema},
   finish:async parsed=>{const executive=validExecutive(parsed);executive.metrics=executiveMetrics(doc.snapshot);return [200,{executive,source_document_id:doc.id,source_created_at:doc.created_at,week:doc.period,generated_at:new Date().toISOString()}];},
   abort:async()=>{}};
 }
 if(doc.created_by!==user.id)return {result:[403,{error:'본인이 생성한 보고서만 GPT 요약을 실행할 수 있습니다.'}]};
 if(doc.snapshot?.ai_summary)return {result:[200,{document:doc}]};
 if(claim)await rpc(user.id,'claim_report_ai',{document_id:doc.id});
 const abort=async()=>{try{await rpc(user.id,'release_report_ai',{document_id:doc.id});}catch{}};
 try{
  const s=doc.snapshot,reportIds=s.reports.map(r=>r.id),tasks=doc.kind==='monthly'?taskDigest(s):[],taskKeys=tasks.map(t=>t.task_key);
  const weekly=doc.kind==='weekly'?weeklyTaskDigest(s):[],weeklyKeys=weekly.map(t=>t.task_key);
  const schema=sourceBoundSchema(reportIds,[],taskKeys,weeklyKeys);
  const input=JSON.stringify({kind:doc.kind,period:doc.period,members:s.members,reports:s.reports,metric_highlights:metricHighlights(s.metrics,doc.kind==='monthly'?'전월':'전주'),tasks:tasks.map(({user_id,report_ids,...t})=>t),weekly_tasks:weekly});
  if(input.length>350000)throw Error('보고서 내용이 너무 많습니다. 관리자에게 문의해주세요.');
  return {request:{instructions:summaryInstructions,input,maxTokens:12000,name:'team_report_summary',schema},
   finish:async(parsed,used)=>{try{const summary=validSummary(parsed,reportIds,[],taskKeys,weeklyKeys);const saved=await rpc(user.id,'save_report_ai',{document_id:doc.id,summary_data:{...summary,model:used,generated_at:new Date().toISOString()}});return [200,{document:saved}];}catch(err){await abort();throw err;}},
   abort};
 }catch(err){await abort();throw err;}
}

// 한 번에 처리(예전 방식)
export async function runReportAI({user,body,env=process.env,fetchImpl=fetch,store=dbStore}){
 const apiKey=env.OPENAI_API_KEY,model=env.OPENAI_REPORT_MODEL||'gpt-4.1-mini';
 const plan=await planReportAI({user,body,store,claim:!!apiKey});
 if(plan.result)return plan.result;
 if(!apiKey)return [503,{error:'서버에 OPENAI_API_KEY를 등록해주세요. 원본 보고서는 저장되었습니다.'}];
 try{const {parsed,model:used}=await callOpenAI({apiKey,model,...plan.request,fetchImpl});return await plan.finish(parsed,used);}
 catch(err){await plan.abort();throw err;}
}

// ── 백그라운드 실행: start → poll ──
export const AI_TICKET_TTL_SEC=15*60;
const b64u=v=>Buffer.from(v).toString('base64url');
function ticketKey(env){if(!env.NHOST_ADMIN_SECRET)throw Object.assign(Error('서버에 NHOST_ADMIN_SECRET이 없습니다.'),{status:500});return createHash('sha256').update('teamwork-ai-v1:'+env.NHOST_ADMIN_SECRET).digest();}
const JOB_KEYS=['mode','document_id','month','member_id'];
export const jobOf=body=>Object.fromEntries(JOB_KEYS.filter(k=>body?.[k]!==undefined&&body[k]!==null&&body[k]!=='').map(k=>[k,String(body[k]).slice(0,100)]));
export function signAITicket({uid,job,rid},env=process.env,now=Date.now()){
 const body=b64u(JSON.stringify({u:uid,j:job,r:rid,e:Math.floor(now/1000)+AI_TICKET_TTL_SEC}));
 return body+'.'+b64u(createHmac('sha256',ticketKey(env)).update(body).digest());
}
export function readAITicket(ticket,uid,env=process.env,now=Date.now()){
 const bad=()=>Object.assign(Error('GPT 작업 정보가 없거나 만료되었습니다. 다시 생성해주세요.'),{status:403});
 const [body,sig,extra]=String(ticket||'').split('.');if(!body||!sig||extra!==undefined||body.length>2000)throw bad();
 const exp=createHmac('sha256',ticketKey(env)).update(body).digest(),got=Buffer.from(sig,'base64url');
 if(got.length!==exp.length||!timingSafeEqual(got,exp))throw bad();
 let p;try{p=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{throw bad();}
 if(p.u!==uid||typeof p.e!=='number'||p.e*1000<=now||!/^resp_[\w-]{1,200}$/.test(String(p.r||'')))throw bad();
 return {job:p.j||{},rid:p.r};
}
const auth=apiKey=>({Authorization:'Bearer '+apiKey,'Content-Type':'application/json'});
export async function startReportAI({user,body,env=process.env,fetchImpl=fetch,store=dbStore}){
 const apiKey=env.OPENAI_API_KEY,model=env.OPENAI_REPORT_MODEL||'gpt-4.1-mini',job=jobOf(body);
 if(!apiKey){const plan=await planReportAI({user,body:job,store,claim:false});return plan.result||[503,{error:'서버에 OPENAI_API_KEY를 등록해주세요. 원본 보고서는 저장되었습니다.'}];}
 const plan=await planReportAI({user,body:job,store,claim:true});
 if(plan.result)return plan.result;
 try{
  const r=await fetchImpl(OPENAI,{method:'POST',signal:AbortSignal.timeout(8000),headers:auth(apiKey),body:JSON.stringify(openAIBody({model,...plan.request},{background:true}))});
  const j=await r.json().catch(()=>({}));
  if(!r.ok||!j?.id)throw Error('GPT 작업을 시작하지 못했습니다. 서버의 API 키·모델·사용 한도를 확인해주세요.'+(j?.error?.message?' ('+String(j.error.message).slice(0,200)+')':''));
  return [202,{pending:true,ticket:signAITicket({uid:user.id,job,rid:j.id},env),status:j.status||'queued'}];
 }catch(err){await plan.abort();throw err;}
}
export async function pollReportAI({user,body,env=process.env,fetchImpl=fetch,store=dbStore}){
 const apiKey=env.OPENAI_API_KEY;if(!apiKey)return [503,{error:'서버에 OPENAI_API_KEY를 등록해주세요.'}];
 const {job,rid}=readAITicket(body?.ticket,user.id,env);
 const r=await fetchImpl(OPENAI+'/'+rid,{headers:auth(apiKey),signal:AbortSignal.timeout(8000)});
 const out=await r.json().catch(()=>({}));
 if(!r.ok)throw Error('GPT 작업 상태를 확인하지 못했습니다. 다시 생성해주세요.');
 if(out.status==='queued'||out.status==='in_progress')return [202,{pending:true,status:out.status}];
 const drop=()=>fetchImpl(OPENAI+'/'+rid,{method:'DELETE',headers:auth(apiKey),signal:AbortSignal.timeout(5000)}).catch(()=>{});
 const plan=await planReportAI({user,body:job,store,claim:false});
 try{
  if(plan.result){await drop();return plan.result;}
  const {parsed,model:used}=parseOpenAI(out);
  const result=await plan.finish(parsed,used);await drop();return result;
 }catch(err){await plan.abort?.();await drop();throw err;}
}

export default async function reportAIHandler(req,res){
 if(applyCors(req,res))return;
 try{
  const user=await verifyRequestToken(bearer(req)),body=await readBody(req);
  const run=body?.action==='start'?startReportAI:body?.action==='poll'?pollReportAI:runReportAI;
  const [status,payload]=await run({user,body});
  res.status(status).json(payload);
 }catch(err){
  const status=err?.status&&!err.severity?err.status:400;
  res.status(status).json({error:err?.severity?'DB 요청 실패: '+err.message:(err?.message||'GPT 요약 생성 실패')});
 }
}
