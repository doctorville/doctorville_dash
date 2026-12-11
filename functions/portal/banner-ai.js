// 배너광고 디자인 생성기(doctorville.github.io/portal/banner) — GPT 'AI 추천 템플릿' 시안 설계 · Nhost Functions
// POST https://<subdomain>.functions.<region>.nhost.run/v1/portal/banner-ai   (Authorization: Bearer <포털 토큰>)
//   {action:'health'}          → 200 {ready, model}
//   {action:'start', brief}    → 202 {pending:true, ticket}   (OpenAI 백그라운드 작업 접수만, 1초 내외)
//   {action:'poll',  ticket}   → 202 {pending:true} | 200 {variants, model}
// 환경 변수: OPENAI_API_KEY (주간보고 GPT와 같은 키, Nhost Secrets) · 선택 OPENAI_BANNER_MODEL (기본 OPENAI_REPORT_MODEL 또는 gpt-4.1-mini)
//            NHOST_ADMIN_SECRET (티켓 서명용, Nhost 기본 제공)
// 권한: 포털 로그인 허용자 전원 (제안서 생성기와 같은 기준).
// 개인정보: 추가 이미지 원본은 받지 않습니다. 화면이 크기·주요 색 요약만 brief 에 넣어 보냅니다. 완료된 결과는 OpenAI에서 바로 삭제합니다.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { applyCors, readBody } from '../teamwork/_lib/http.js';
import { callerEmail, membership } from './_lib/portal.js';

const OPENAI = 'https://api.openai.com/v1/responses';
const MAX_BRIEF = 24000;
const TICKET_TTL_SEC = 10 * 60;
export const ARTS = ['megaphone', 'megaphoneY', 'worker', 'coin', 'glass', 'blobs', 'update', 'shapes', 'xglass', 'greenglass', 'pointHands', 'molecule'];

const S = (description) => ({ type: 'string', description });
const B = { type: 'boolean' };
const HEX = S('#RRGGBB');
const AI_TEMPLATE = {
  type: 'object', additionalProperties: false,
  required: ['name', 'mood', 'bgType', 'bg', 'angle', 'title', 'accent', 'body', 'btnBg', 'btnFg', 'art'],
  properties: {
    name: S('템플릿 이름 (12자 이내)'), mood: S('톤앤매너 한 줄'),
    bgType: { type: 'string', enum: ['solid', 'linear', 'radial'] },
    bg: { type: 'array', items: HEX, description: '배경색 1~3개' }, angle: { type: 'integer', description: '선형 그라디언트 각도(도)' },
    title: HEX, accent: HEX, body: HEX, btnBg: HEX, btnFg: HEX,
    art: { type: 'string', enum: ARTS, description: '오른쪽 오브젝트' },
  },
};
const VARIANT = {
  type: 'object', additionalProperties: false,
  required: ['label', 'concept', 'why', 'template', 'aiTemplate', 'imagePlacement', 'imageScale', 'imageRound', 'showArt', 'showButton', 'showBody', 'showTag', 'titleSize', 'titleBreak', 'highlight'],
  properties: {
    label: S('A·B·C'), concept: S('한 줄 콘셉트(30자 이내)'), why: { type: 'array', items: { type: 'string' } },
    template: S("'ai' = aiTemplate 로 새로 설계한 AI 추천 템플릿, 그 밖에는 기존 템플릿 id"), aiTemplate: AI_TEMPLATE,
    imagePlacement: { type: 'string', enum: ['right', 'left', 'bg', 'none'] }, imageScale: { type: 'number' }, imageRound: B,
    showArt: B, showButton: B, showBody: B, showTag: B, titleSize: { type: 'integer' }, titleBreak: { type: 'string' }, highlight: { type: 'string' },
  },
};
export const SCHEMA = { type: 'object', additionalProperties: false, required: ['variants'], properties: { variants: { type: 'array', items: VARIANT } } };

export const INSTRUCTIONS = `당신은 의료 전문가 플랫폼 닥터빌(의사)·팜빌(약사) 운영팀의 배너 디자이너입니다.
사용자 메시지의 [지면]·[공통 제작 규칙]·[문구]·[추가 이미지]·[AI 추천 요구사항]·[중점 고려사항]을 읽고 서로 다른 방향의 시안 3개를 설계합니다.
- 'AI 추천 템플릿'(template = "ai")은 요구사항에 맞춰 배경·글자·강조·버튼 색과 오브젝트를 새로 정한 템플릿입니다. 기존 템플릿을 그대로 베끼지 말고, 요구사항(분위기·계절·브랜드 컬러·타깃)을 색과 구성으로 해석하세요.
- 의료·제약 광고답게 신뢰감 있고 깔끔해야 하며, 글자와 배경 대비는 4.5:1 이상(큰 타이틀 3:1 이상).
- 문구 글자는 절대 바꾸지 않습니다. titleBreak 는 타이틀 원문(중괄호 제외)과 같은 글자에 줄바꿈(\\n)만 넣은 것, 필요 없으면 빈 문자열.
- 색은 모두 #RRGGBB. 실제 좌표는 프로그램이 계산하므로 구성·배색·크기만 정합니다.
- why 에는 요구사항·고려사항을 시안에서 어떻게 반영했는지 짧게 적습니다.
- template 이 기존 id 인 시안도 aiTemplate 은 채우되(무시됨), 지시가 없으면 3개 모두 "ai" 로 설계합니다.`;

const b64u = (v) => Buffer.from(v).toString('base64url');
function ticketKey(env) {
  if (!env.NHOST_ADMIN_SECRET) throw Object.assign(Error('서버 설정 오류(NHOST_ADMIN_SECRET)'), { status: 500 });
  return createHash('sha256').update('banner-ai-v1:' + env.NHOST_ADMIN_SECRET).digest();
}
export function signTicket({ email, rid }, env = process.env, now = Date.now()) {
  const body = b64u(JSON.stringify({ m: email, r: rid, e: Math.floor(now / 1000) + TICKET_TTL_SEC }));
  return body + '.' + b64u(createHmac('sha256', ticketKey(env)).update(body).digest());
}
export function readTicket(ticket, email, env = process.env, now = Date.now()) {
  const bad = () => Object.assign(Error('작업 정보가 없거나 만료되었습니다. 다시 생성해주세요.'), { status: 403 });
  const [body, sig, extra] = String(ticket || '').split('.');
  if (!body || !sig || extra !== undefined || body.length > 1000) throw bad();
  const exp = createHmac('sha256', ticketKey(env)).update(body).digest(), got = Buffer.from(sig, 'base64url');
  if (got.length !== exp.length || !timingSafeEqual(got, exp)) throw bad();
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { throw bad(); }
  if (p.m !== email || typeof p.e !== 'number' || p.e * 1000 <= now || !/^resp_[\w-]{1,200}$/.test(String(p.r || ''))) throw bad();
  return p.r;
}
const model = (env) => env.OPENAI_BANNER_MODEL || env.OPENAI_REPORT_MODEL || 'gpt-4.1-mini';
const headers = (key) => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' });

export function parseOutput(out) {
  if (out?.status !== 'completed') throw Error(out?.status === 'incomplete' ? 'GPT 응답이 길이 제한으로 끝나지 않았습니다. 다시 시도해주세요.' : 'GPT 시안 설계가 완료되지 않았습니다. 다시 시도해주세요.');
  const text = (out.output || []).flatMap((x) => x.content || []).filter((x) => x.type === 'output_text').map((x) => x.text).join('');
  let j; try { j = JSON.parse(text); } catch { throw Error('GPT 응답(JSON)을 읽지 못했습니다. 다시 시도해주세요.'); }
  const variants = Array.isArray(j?.variants) ? j.variants.slice(0, 3) : [];
  if (!variants.length) throw Error('GPT가 시안을 돌려주지 않았습니다. 다시 시도해주세요.');
  return { variants, model: out.model };
}

export async function handle({ body, email, env = process.env, fetchImpl = fetch }) {
  const key = env.OPENAI_API_KEY;
  if (body?.action === 'health') return [200, { ready: !!key, model: model(env) }];
  if (!key) return [503, { error: '서버에 OPENAI_API_KEY가 없습니다.', code: 'not_configured' }];
  if (body?.action === 'start') {
    const brief = String(body.brief || '').trim();
    if (!brief) return [400, { error: '요청 내용이 비어 있습니다.', code: 'bad_request' }];
    if (brief.length > MAX_BRIEF) return [400, { error: '요청 내용이 너무 깁니다.', code: 'bad_request' }];
    const r = await fetchImpl(OPENAI, {
      method: 'POST', signal: AbortSignal.timeout(8000), headers: headers(key),
      body: JSON.stringify({ model: model(env), store: true, background: true, instructions: INSTRUCTIONS, input: brief, max_output_tokens: 6000, text: { format: { type: 'json_schema', name: 'banner_variants', strict: true, schema: SCHEMA } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return [502, { error: 'GPT 작업을 시작하지 못했습니다. API 키·모델·사용 한도를 확인해주세요.' + (j?.error?.message ? ' (' + String(j.error.message).slice(0, 200) + ')' : ''), code: r.status === 429 ? 'rate_limited' : 'api_error' }];
    return [202, { pending: true, status: j.status || 'queued', ticket: signTicket({ email, rid: j.id }, env) }];
  }
  if (body?.action === 'poll') {
    const rid = readTicket(body.ticket, email, env);
    const r = await fetchImpl(OPENAI + '/' + rid, { headers: headers(key), signal: AbortSignal.timeout(8000) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return [502, { error: 'GPT 작업 상태를 확인하지 못했습니다. 다시 생성해주세요.', code: 'api_error' }];
    if (out.status === 'queued' || out.status === 'in_progress') return [202, { pending: true, status: out.status }];
    const drop = () => fetchImpl(OPENAI + '/' + rid, { method: 'DELETE', headers: headers(key), signal: AbortSignal.timeout(5000) }).catch(() => {});
    try { const res = parseOutput(out); await drop(); return [200, res]; }
    catch (e) { await drop(); return [502, { error: e.message, code: 'parse' }]; }
  }
  return [400, { error: 'action 은 health·start·poll 중 하나입니다.', code: 'bad_request' }];
}

export default async (req, res) => {
  if (applyCors(req, res)) return;
  try {
    const email = await callerEmail(req);
    const m = await membership(email);
    if (!m.allowed || !m.services.proposal) return res.status(403).json({ error: '업무 포털 사용 권한이 없습니다.', code: 'forbidden' });
    const body = await readBody(req);
    const [status, payload] = await handle({ body, email });
    return res.status(status).json(payload);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[portal] banner-ai', e);
    return res.status(status).json({ error: status === 401 ? '로그인이 필요합니다.' : (status === 403 ? e.message : '서버 오류'), code: status === 401 ? 'portal_login' : status === 403 ? 'expired' : 'server' });
  }
};
