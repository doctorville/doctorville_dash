// 배너광고 디자인 생성기(doctorville.github.io/portal/banner) — GPT 'AI 배경 생성' · Nhost Functions
// 1) plan : GPT가 요구사항을 분석해 시안 3개의 배경 구성(영어 이미지 프롬프트)·배색·구성을 설계
// 2) image: 시안별 배경 이미지를 OpenAI 이미지 생성(Responses image_generation 도구)으로 새로 그림 — 글자 없는 배경만
// POST https://<subdomain>.functions.<region>.nhost.run/v1/portal/banner-ai   (Authorization: Bearer <포털 토큰>)
//   {action:'health'}          → 200 {ready, model}
//   {action:'start', brief}                         → 202 {pending:true, ticket}   (배경 구성 설계, 백그라운드 접수만 1초 내외)
//   {action:'start', kind:'image', prompt, size, layout} → 202 {pending:true, ticket} (배경 이미지 생성)
//   {action:'poll',  ticket}                        → 202 {pending:true} | 200 {variants, model} | 200 {image: data URL}
// 환경 변수: OPENAI_API_KEY (주간보고 GPT와 같은 키, Nhost Secrets) · 선택 OPENAI_BANNER_MODEL (기본 OPENAI_REPORT_MODEL 또는 gpt-4.1-mini)
//            선택 OPENAI_BANNER_IMAGE_QUALITY (low|medium|high, 기본 medium) — 이미지 생성은 OpenAI 조직 인증이 필요할 수 있음
//            NHOST_ADMIN_SECRET (티켓 서명용, Nhost 기본 제공)
// 권한: 포털 로그인 허용자 전원 (제안서 생성기와 같은 기준).
// 개인정보: 추가 이미지 원본은 받지 않습니다. 화면이 크기·주요 색 요약만 brief 에 넣어 보냅니다. 완료된 결과는 OpenAI에서 바로 삭제합니다.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { applyCors, readBody } from '../teamwork/_lib/http.js';
import { callerEmail, membership } from './_lib/portal.js';

const OPENAI = 'https://api.openai.com/v1/responses';
const MAX_BRIEF = 24000;
const TICKET_TTL_SEC = 10 * 60;

const S = (description) => ({ type: 'string', description });
const B = { type: 'boolean' };
const HEX = S('#RRGGBB');
const VARIANT = {
  type: 'object', additionalProperties: false,
  required: ['label', 'concept', 'why', 'bgConcept', 'bgPrompt', 'baseColor', 'overlay', 'overlayStrength', 'title', 'accent', 'body', 'btnBg', 'btnFg', 'imagePlacement', 'imageScale', 'imageRound', 'showButton', 'showBody', 'showTag', 'titleSize', 'titleBreak', 'highlight'],
  properties: {
    label: S('A·B·C'), concept: S('한 줄 콘셉트(30자 이내)'), why: { type: 'array', items: { type: 'string' } },
    bgConcept: S('배경 구성 설명(한국어, 50자 이내)'),
    bgPrompt: S('이미지 생성용 영어 프롬프트: 장면·소재·색·조명·질감·구도. 글자 없음'),
    baseColor: S('배경 대표색 #RRGGBB (이미지 생성 전 임시 배경·가독성 기준)'),
    overlay: S('문구 쪽 가독성 그라디언트 색 #RRGGBB'), overlayStrength: { type: 'number', description: '0~0.9' },
    title: HEX, accent: HEX, body: HEX, btnBg: HEX, btnFg: HEX,
    imagePlacement: { type: 'string', enum: ['right', 'left', 'none'] }, imageScale: { type: 'number' }, imageRound: B,
    showButton: B, showBody: B, showTag: B, titleSize: { type: 'integer' }, titleBreak: { type: 'string' }, highlight: { type: 'string' },
  },
};
export const SCHEMA = { type: 'object', additionalProperties: false, required: ['variants'], properties: { variants: { type: 'array', items: VARIANT } } };

export const INSTRUCTIONS = `당신은 의료 전문가 플랫폼 닥터빌(의사)·팜빌(약사) 운영팀의 배너 아트디렉터입니다.
사용자 메시지의 [지면]·[공통 제작 규칙]·[문구]·[추가 이미지]·[배경 구성 요구사항]·[중점 고려사항]을 분석해, 서로 다른 방향의 배경을 새로 구성한 시안 3개를 설계합니다.
- 배경은 기존 템플릿을 고르는 것이 아니라 새로 만드는 것입니다. 요구사항(분위기·계절·소재·브랜드 컬러·타깃)을 장면·소재·색·조명·질감으로 해석해 bgPrompt(영어)에 구체적으로 씁니다.
- 문구는 배경 위에 프로그램이 따로 얹습니다. [문구 영역]에 적힌 쪽은 낮은 디테일의 차분한 면(그라디언트·보케·여백)으로 두고, 시선을 끄는 소재는 반대편에 둡니다. bgPrompt 에도 이 구도를 적습니다.
- 배경 이미지에는 글자·숫자·로고·워터마크·사람 얼굴을 넣지 않습니다. 의약품 실물 포장이나 실제 브랜드를 그리지 않습니다.
- 의료·제약 광고답게 신뢰감 있고 깔끔하게. 세 시안은 소재·색·분위기가 분명히 달라야 합니다.
- 글자색은 배경 대표색·가독성 그라디언트 위에서 대비 4.5:1 이상(큰 타이틀 3:1 이상). 필요하면 overlayStrength 를 높입니다(0~0.9).
- 문구 글자는 절대 바꾸지 않습니다. titleBreak 는 타이틀 원문(중괄호 제외)과 같은 글자에 줄바꿈(\\n)만 넣은 것, 필요 없으면 빈 문자열.
- why 에는 요구사항·고려사항을 배경과 배색에 어떻게 반영했는지 짧게 적습니다.`;

const IMAGE_SIZES = ['1536x1024', '1024x1024', '1024x1536'];
export function imagePrompt(prompt, layout) {
  const calm = layout === 'top' ? 'Keep the upper half and the lower-left corner calm, soft and low-detail for overlaid text and a button; place the focal elements in the lower-right area.'
    : layout === 'right' ? 'Keep the right 55% calm, soft and low-detail for overlaid text; place the focal elements on the left side.'
      : 'Keep the left 55% calm, soft and low-detail for overlaid text; place the focal elements on the right third.';
  return `Background artwork for a web advertising banner on a Korean medical professional platform.\n${String(prompt).slice(0, 1500)}\nComposition: ${calm} Wide banner crop: keep important elements inside the central horizontal band.\nStrictly no text, no letters, no numbers, no logos, no watermarks, no human faces, no real brand packaging. Clean, modern, trustworthy, high quality.`;
}

const b64u = (v) => Buffer.from(v).toString('base64url');
function ticketKey(env) {
  if (!env.NHOST_ADMIN_SECRET) throw Object.assign(Error('서버 설정 오류(NHOST_ADMIN_SECRET)'), { status: 500 });
  return createHash('sha256').update('banner-ai-v1:' + env.NHOST_ADMIN_SECRET).digest();
}
export function signTicket({ email, rid, kind = 'plan' }, env = process.env, now = Date.now()) {
  const body = b64u(JSON.stringify({ m: email, r: rid, k: kind, e: Math.floor(now / 1000) + TICKET_TTL_SEC }));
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
  return { rid: p.r, kind: p.k === 'image' ? 'image' : 'plan' };
}
const model = (env) => env.OPENAI_BANNER_MODEL || env.OPENAI_REPORT_MODEL || 'gpt-4.1-mini';
const headers = (key) => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' });

export function parseOutput(out) {
  if (out?.status !== 'completed') throw Error(out?.status === 'incomplete' ? 'GPT 응답이 길이 제한으로 끝나지 않았습니다. 다시 시도해주세요.' : 'GPT 배경 설계가 완료되지 않았습니다. 다시 시도해주세요.');
  const text = (out.output || []).flatMap((x) => x.content || []).filter((x) => x.type === 'output_text').map((x) => x.text).join('');
  let j; try { j = JSON.parse(text); } catch { throw Error('GPT 응답(JSON)을 읽지 못했습니다. 다시 시도해주세요.'); }
  const variants = Array.isArray(j?.variants) ? j.variants.slice(0, 3) : [];
  if (!variants.length) throw Error('GPT가 시안을 돌려주지 않았습니다. 다시 시도해주세요.');
  return { variants, model: out.model };
}
export function parseImage(out) {
  const call = (out?.output || []).find((x) => x.type === 'image_generation_call' && x.result);
  if (!call) throw Error(out?.status === 'completed' ? '배경 이미지가 생성되지 않았습니다. 요구사항을 바꿔 다시 시도해주세요.' : '배경 이미지 생성이 완료되지 않았습니다. 다시 시도해주세요.');
  const fmt = call.output_format || 'jpeg';
  return { image: `data:image/${fmt === 'jpg' ? 'jpeg' : fmt};base64,${call.result}`, revised: String(call.revised_prompt || '').slice(0, 600) };
}

export async function handle({ body, email, env = process.env, fetchImpl = fetch }) {
  const key = env.OPENAI_API_KEY;
  if (body?.action === 'health') return [200, { ready: !!key, model: model(env) }];
  if (!key) return [503, { error: '서버에 OPENAI_API_KEY가 없습니다.', code: 'not_configured' }];
  if (body?.action === 'start' && body?.kind === 'image') {
    const prompt = String(body.prompt || '').trim();
    if (!prompt || prompt.length > 2000) return [400, { error: '배경 프롬프트가 비었거나 너무 깁니다.', code: 'bad_request' }];
    const size = IMAGE_SIZES.includes(body.size) ? body.size : '1536x1024';
    const r = await fetchImpl(OPENAI, {
      method: 'POST', signal: AbortSignal.timeout(8000), headers: headers(key),
      body: JSON.stringify({ model: model(env), store: true, background: true, input: imagePrompt(prompt, body.layout),
        tools: [{ type: 'image_generation', size, quality: env.OPENAI_BANNER_IMAGE_QUALITY || 'medium', output_format: 'jpeg', output_compression: 85 }],
        tool_choice: { type: 'image_generation' } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return [502, { error: '배경 이미지 생성을 시작하지 못했습니다. 이미지 생성 권한·사용 한도를 확인해주세요.' + (j?.error?.message ? ' (' + String(j.error.message).slice(0, 200) + ')' : ''), code: r.status === 429 ? 'rate_limited' : 'image_error' }];
    return [202, { pending: true, status: j.status || 'queued', ticket: signTicket({ email, rid: j.id, kind: 'image' }, env) }];
  }
  if (body?.action === 'start') {
    const brief = String(body.brief || '').trim();
    if (!brief) return [400, { error: '요청 내용이 비어 있습니다.', code: 'bad_request' }];
    if (brief.length > MAX_BRIEF) return [400, { error: '요청 내용이 너무 깁니다.', code: 'bad_request' }];
    const r = await fetchImpl(OPENAI, {
      method: 'POST', signal: AbortSignal.timeout(8000), headers: headers(key),
      body: JSON.stringify({ model: model(env), store: true, background: true, instructions: INSTRUCTIONS, input: brief, max_output_tokens: 5000, text: { format: { type: 'json_schema', name: 'banner_variants', strict: true, schema: SCHEMA } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) return [502, { error: 'GPT 작업을 시작하지 못했습니다. API 키·모델·사용 한도를 확인해주세요.' + (j?.error?.message ? ' (' + String(j.error.message).slice(0, 200) + ')' : ''), code: r.status === 429 ? 'rate_limited' : 'api_error' }];
    return [202, { pending: true, status: j.status || 'queued', ticket: signTicket({ email, rid: j.id }, env) }];
  }
  if (body?.action === 'poll') {
    const { rid, kind } = readTicket(body.ticket, email, env);
    const r = await fetchImpl(OPENAI + '/' + rid, { headers: headers(key), signal: AbortSignal.timeout(8000) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return [502, { error: 'GPT 작업 상태를 확인하지 못했습니다. 다시 생성해주세요.', code: 'api_error' }];
    if (out.status === 'queued' || out.status === 'in_progress') return [202, { pending: true, status: out.status }];
    const drop = () => fetchImpl(OPENAI + '/' + rid, { method: 'DELETE', headers: headers(key), signal: AbortSignal.timeout(5000) }).catch(() => {});
    try { const res = kind === 'image' ? parseImage(out) : parseOutput(out); await drop(); return [200, res]; }
    catch (e) { await drop(); return [502, { error: e.message, code: kind === 'image' ? 'image_error' : 'parse' }]; }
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
