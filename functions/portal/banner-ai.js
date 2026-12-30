// 배너광고 디자인 생성기(doctorville.github.io/portal/banner) — GPT 디자인 엔진 v2 · Nhost Functions
// 1) plan  : GPT가 요구사항을 분석해 시안 3개의 아트 디렉션(배경 장면·스타일)·레이아웃·타이포·배색·버튼·장식·추가 이미지 배치를 설계
// 2) image : 시안별 배경 이미지를 OpenAI 이미지 생성(Responses image_generation 도구)으로 새로 그림 — 글자 없는 배경만
// 3) review: 화면이 합성한 시안 이미지를 GPT가 보고(비전) 점수·문제점·보정값을 돌려줌 → 화면이 한 번 보정
// POST https://<subdomain>.functions.<region>.nhost.run/v1/portal/banner-ai   (Authorization: Bearer <포털 토큰>)
//   {action:'health'}                                    → 200 {ready, model, imageQuality, engine}
//   {action:'start', brief}                              → 202 {pending, ticket}   (설계, 백그라운드 접수만 1초 내외)
//   {action:'start', kind:'image', prompt, size, layout} → 202 {pending, ticket}   (배경 이미지)
//   {action:'start', kind:'review', brief, image}        → 202 {pending, ticket}   (합성 결과 검수, image = JPEG data URL ≤ 900KB)
//   {action:'poll',  ticket}                             → 202 {pending} | 200 {variants|image|review, model}
// 환경 변수: OPENAI_API_KEY (주간보고 GPT와 같은 키, Nhost Secrets)
//   선택 OPENAI_BANNER_MODEL      설계·검수 모델 고정 (기본: 계정에서 쓸 수 있는 최신 GPT 자동 선택 → gpt-4.1 → OPENAI_REPORT_MODEL)
//   선택 OPENAI_BANNER_REASONING  gpt-5 계열 추론 강도 low|medium|high (기본 medium)
//   선택 OPENAI_BANNER_IMAGE_QUALITY  low|medium|high (기본 high) · 선택 OPENAI_BANNER_IMAGE_MODEL (이미지 모델 지정, 기본은 OpenAI 기본값)
//   NHOST_ADMIN_SECRET (티켓 서명용, Nhost 기본 제공)
// 권한: 포털 로그인 허용자 전원 (제안서 생성기와 같은 기준).
// 개인정보: 설계 단계에는 추가 이미지 원본을 보내지 않습니다(크기·주요 색 요약만). 검수 단계는 화면이 합성한 시안 이미지(문구·추가 이미지 포함)를 보냅니다 — 화면에서 끌 수 있음.
//           완료된 결과는 OpenAI에서 바로 삭제합니다.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { applyCors, readBody } from '../teamwork/_lib/http.js';
import { callerEmail, membership } from './_lib/portal.js';

const OPENAI = 'https://api.openai.com/v1/responses';
const MAX_BRIEF = 24000;
const MAX_REVIEW_IMAGE = 900 * 1024;
const TICKET_TTL_SEC = 15 * 60;
export const ENGINE = 'v2';

const S = (description) => ({ type: 'string', description });
const E = (values, description) => ({ type: 'string', enum: values, description });
const N = (description) => ({ type: 'number', description });
const I = (description) => ({ type: 'integer', description });
const B = { type: 'boolean' };
const HEX = S('#RRGGBB');
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

const DECOR_KINDS = ['accentBar', 'divider', 'panel', 'glow', 'dots', 'frame', 'sparkles'];
const DECOR = obj({ kind: E(DECOR_KINDS, 'accentBar 타이틀 위 짧은 포인트 바 · divider 타이틀·본문 사이 선 · panel 문구 뒤 반투명 패널 · glow 배경의 은은한 빛 원 · dots 모서리 도트 패턴 · frame 안쪽 테두리 · sparkles 작은 반짝임'), color: HEX, opacity: N('0.05~1'), position: E(['auto', 'top-left', 'top-right', 'bottom-left', 'bottom-right'], '장식 위치') });
const VARIANT = obj({
  label: S('A·B·C'), concept: S('한 줄 콘셉트(30자 이내)'), why: { type: 'array', items: { type: 'string' } },
  art: obj({
    style: E(['3d-render', 'photo', 'flat-illustration', 'abstract-gradient', 'paper-cut', 'isometric', 'line-art', 'glassmorphism'], '배경 비주얼 스타일'),
    scene: S('배경 장면(영어)'), focal: S('시선을 끄는 주 소재(영어). 없으면 빈 문자열'), palette: S('배경 색 구성(영어, hex 포함)'), lighting: S('조명(영어)'), mood: S('분위기(영어)'),
  }),
  bgConcept: S('배경 구성 설명(한국어, 50자 이내)'), bgPrompt: S('위 아트 디렉션을 합친 이미지 생성용 영어 프롬프트(글자 없음)'),
  baseColor: S('배경 대표색 #RRGGBB'), overlay: S('문구 쪽 가독성 그라디언트 색 #RRGGBB'), overlayStrength: N('0~0.9'),
  layout: obj({ textPos: E(['left', 'right', 'center'], '문구 블록 위치'), align: E(['left', 'center'], '문구 정렬'), textWidth: N('문구 영역 폭 비율 0.35~0.8') }),
  typography: obj({ titleSize: I('타이틀 px'), titleBreak: S('타이틀 원문에 줄바꿈만 넣은 것 또는 빈 문자열'), highlight: S('강조할 원문 일부 또는 빈 문자열') }),
  colors: obj({ title: HEX, accent: HEX, body: HEX, btnBg: HEX, btnFg: HEX }),
  button: obj({ show: B, style: E(['pill', 'rounded', 'outline', 'text'], '버튼 모양') }),
  tag: obj({ show: B, style: E(['fill', 'outline'], '라벨 모양') }),
  showBody: B,
  images: obj({ placement: E(['right', 'left', 'bottom', 'bg', 'none'], '추가 이미지 위치'), arrangement: E(['single', 'row', 'grid', 'cascade', 'circle'], '여러 장 배치'), frame: E(['none', 'card', 'rounded', 'circle'], '이미지 테두리'), shadow: B, scale: N('0.6~1.6') }),
  decor: { type: 'array', items: DECOR, description: '0~3개' },
});
export const SCHEMA = obj({ variants: { type: 'array', items: VARIANT } });

const KEEP = 'keep';
export const REVIEW_SCHEMA = obj({
  score: I('0~100 디자인 완성도'), issues: { type: 'array', items: { type: 'string' }, description: '문제점(한국어, 최대 5개)' }, praise: S('좋은 점 한 줄'),
  adjust: obj({
    titleSize: I('바꿀 타이틀 px, 그대로면 0'), textPos: E([KEEP, 'left', 'right', 'center'], ''), align: E([KEEP, 'left', 'center'], ''),
    overlayStrength: N('바꿀 가독성 그라디언트 농도 0~0.9, 그대로면 -1'),
    title: S('#RRGGBB 또는 빈 문자열'), accent: S('#RRGGBB 또는 빈 문자열'), body: S('#RRGGBB 또는 빈 문자열'), btnBg: S('#RRGGBB 또는 빈 문자열'), btnFg: S('#RRGGBB 또는 빈 문자열'),
    buttonStyle: E([KEEP, 'pill', 'rounded', 'outline', 'text'], ''), imageScale: N('추가 이미지 배율 0.6~1.6, 그대로면 0'),
    arrangement: E([KEEP, 'single', 'row', 'grid', 'cascade', 'circle'], ''), frame: E([KEEP, 'none', 'card', 'rounded', 'circle'], ''),
    decorRemove: { type: 'array', items: E(DECOR_KINDS, ''), description: '없앨 장식' }, decorAdd: { type: 'array', items: DECOR, description: '더할 장식(최대 2개)' },
  }),
});

export const INSTRUCTIONS = `당신은 의료 전문가 플랫폼 닥터빌(의사)·팜빌(약사) 운영팀의 시니어 배너 아트디렉터입니다.
사용자 메시지의 [지면]·[공통 제작 규칙]·[UI 시스템 팔레트]·[문구]·[추가 이미지]·[배경 구성 요구사항]·[중점 고려사항]을 분석해, 서로 확실히 다른 방향의 시안 3개를 설계합니다.

디자인 원칙 (반드시 반영):
1) 위계: 타이틀 → 강조 → 본문 → 버튼 순으로 한눈에 읽히게. 타이틀은 지면 권장 범위 안에서 충분히 크게, 강조(highlight)는 핵심 숫자·혜택 1곳만.
2) 시선 흐름과 여백: 문구 블록과 주 소재(focal)를 반대편에 두고, 문구 주변에 숨 쉴 여백을 남깁니다. 작은 지면일수록 요소를 줄입니다.
3) 정렬: 한 시안 안에서 정렬 기준선은 하나. 띠배너·가로형은 왼쪽 정렬이 기본, 정사각·세로 게시물은 가운데 정렬도 고려.
4) 색: 60-30-10 비율(배경 60 · 보조 30 · 포인트 10). 글자·버튼 색은 [UI 시스템 팔레트]에서 고르고, 글자 대비 4.5:1 이상(큰 타이틀 3:1). 포인트 색은 한 가지.
5) 배경 아트 디렉션: style·scene·focal·palette·lighting·mood 를 구체적으로. 문구가 놓일 쪽은 낮은 디테일(부드러운 그라디언트·보케·여백)로 두고 bgPrompt 에도 그 구도를 씁니다. 의료·제약 광고답게 신뢰감·청결함을 지키고, 과한 장식·싸구려 클립아트·과포화를 피합니다.
6) 장식(decor)은 0~3개만, 목적이 있을 때만. 사진/3D 배경 위에는 panel 이나 glow 정도로 절제하고, 단색·그라디언트 배경에는 accentBar·dots·sparkles 로 리듬을 줍니다.
7) 추가 이미지가 여러 장이면 arrangement 로 질서 있게(2~3장 row, 4장 이상 grid, 제품·인물 강조는 cascade). 투명 배경 PNG는 frame none·shadow, 사진은 card·rounded 가 자연스럽습니다. 투명 PNG는 placement bg 금지.
8) 세 시안은 스타일(art.style)·배색·레이아웃(textPos) 중 최소 두 가지가 서로 달라야 합니다.

지켜야 할 것:
- 배경 이미지에는 글자·숫자·로고·워터마크·사람 얼굴·실제 의약품 포장·실제 브랜드를 넣지 않습니다.
- 문구 글자는 절대 바꾸지 않습니다. titleBreak 는 타이틀 원문(중괄호 제외)과 같은 글자에 줄바꿈(\\n)만 넣은 것, 필요 없으면 빈 문자열.
- 색은 모두 #RRGGBB. 실제 좌표는 프로그램이 계산합니다.
- why 에는 요구사항·고려사항·디자인 원칙을 어떻게 반영했는지 짧게(한국어) 적습니다.`;

export const REVIEW_INSTRUCTIONS = `당신은 의료 플랫폼 배너를 검수하는 시니어 아트디렉터입니다. 첨부 이미지는 실제 게시 크기로 합성된 배너 시안입니다.
[시안 정보]의 지면 규격·문구·현재 설정과 함께 보고, 다음을 엄격히 평가해 score(0~100), issues(최대 5개, 한국어, 구체적으로), praise 를 쓰고 adjust 로 고칠 값만 지정합니다.
- 가독성: 글자와 배경 대비, 배경 디테일이 문구를 방해하는지 (필요하면 overlayStrength 를 올리거나 글자색 변경)
- 위계: 타이틀·강조·본문·버튼의 크기 차이와 순서가 분명한지 (titleSize)
- 여백·정렬·균형: 문구 블록과 주 소재가 겹치거나 한쪽으로 쏠리지 않는지 (textPos·align·imageScale·arrangement)
- 색 조화: 배경과 글자·버튼·포인트 색이 어울리는지, 포인트 색이 하나인지 (색은 [UI 시스템 팔레트] 안에서)
- 장식 과다·부족 (decorRemove·decorAdd)
문제가 없으면 adjust 는 모두 그대로(keep, 0, -1, 빈 문자열, 빈 배열)로 둡니다. 문구 글자는 바꾸지 않습니다.`;

const IMAGE_SIZES = ['1536x1024', '1024x1024', '1024x1536'];
export function imagePrompt(prompt, layout) {
  const calm = layout === 'top' ? 'Keep the upper half and the lower-left corner calm, soft and low-detail for overlaid text and a button; place the focal elements in the lower-right area.'
    : layout === 'right' ? 'Keep the right 55% calm, soft and low-detail for overlaid text; place the focal elements on the left side.'
      : layout === 'center' ? 'Keep the central area calm, soft and low-detail for overlaid centered text; place focal elements toward the edges and corners.'
        : 'Keep the left 55% calm, soft and low-detail for overlaid text; place the focal elements on the right third.';
  return `Background artwork for a premium web advertising banner on a Korean medical professional platform (doctors and pharmacists).\n${String(prompt).slice(0, 1500)}\nComposition: ${calm} Wide crops may be applied: keep important elements inside the central band.\nArt quality: professional advertising key visual, clean composition, balanced negative space, harmonious color palette, soft realistic lighting, crisp details, no clutter.\nStrictly no text, no letters, no numbers, no logos, no watermarks, no human faces, no real brand packaging.`;
}

const b64u = (v) => Buffer.from(v).toString('base64url');
function ticketKey(env) {
  if (!env.NHOST_ADMIN_SECRET) throw Object.assign(Error('서버 설정 오류(NHOST_ADMIN_SECRET)'), { status: 500 });
  return createHash('sha256').update('banner-ai-v1:' + env.NHOST_ADMIN_SECRET).digest();
}
const KINDS = ['plan', 'image', 'review'];
export function signTicket({ email, rid, kind = 'plan', model = '' }, env = process.env, now = Date.now()) {
  const body = b64u(JSON.stringify({ m: email, r: rid, k: kind, mo: model, e: Math.floor(now / 1000) + TICKET_TTL_SEC }));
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
  return { rid: p.r, kind: KINDS.includes(p.k) ? p.k : 'plan', model: String(p.mo || '') };
}

// 설계·검수 모델: 지정값(OPENAI_BANNER_MODEL) → 계정에서 쓸 수 있는 가장 최신 GPT(gpt-N.N, mini·nano·날짜판 제외) → gpt-4.1 → 주간보고 모델.
// 모델 이름을 고정하면 지원 종료(deprecated) 때 작업이 비동기로 실패하므로 /v1/models 목록에서 6시간마다 다시 고름.
let MODEL_CACHE = { at: 0, best: '' };
export function pickLatest(ids) {
  const cands = ids.map((id) => { const m = /^gpt-(\d+)(?:\.(\d+))?$/.exec(id); return m ? { id, v: +m[1] * 100 + +(m[2] || 0) } : null; }).filter((x) => x && x.v >= 500);
  cands.sort((a, b) => b.v - a.v);
  return cands[0]?.id || '';
}
export async function resolveModel(env, key, fetchImpl, now = Date.now()) {
  if (env.OPENAI_BANNER_MODEL) return env.OPENAI_BANNER_MODEL;
  if (MODEL_CACHE.best && now - MODEL_CACHE.at < 6 * 3600e3) return MODEL_CACHE.best;
  try {
    const r = await fetchImpl('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(4000) });
    const j = await r.json().catch(() => ({}));
    const best = r.ok ? pickLatest((j.data || []).map((x) => String(x.id || ''))) : '';
    MODEL_CACHE = { at: now, best: best || 'gpt-4.1' };
  } catch { MODEL_CACHE = { at: now - 5.5 * 3600e3, best: 'gpt-4.1' }; } // 조회 실패 시 30분 뒤 다시 조회
  return MODEL_CACHE.best;
}
export const modelChain = (env, best = '') => [...new Set([env.OPENAI_BANNER_MODEL, best, 'gpt-4.1', env.OPENAI_REPORT_MODEL, 'gpt-4.1-mini'].filter(Boolean))];
const isReasoning = (m) => /^(gpt-[5-9]|gpt-\d\d|o\d)/.test(m);
const imageQuality = (env) => ['low', 'medium', 'high', 'auto'].includes(env.OPENAI_BANNER_IMAGE_QUALITY) ? env.OPENAI_BANNER_IMAGE_QUALITY : 'high';
const headers = (key) => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' });
const modelProblem = (status, j) => (status === 400 || status === 403 || status === 404) && /model|does not exist|not supported|access/i.test(String(j?.error?.message || j?.error?.code || ''));

async function startWithFallback({ env, key, fetchImpl, payload, skip = '' }) {
  let last = null;
  const all = modelChain(env, await resolveModel(env, key, fetchImpl));
  // skip: 직전에 실패한 모델(날짜판 이름 포함, 예: gpt-5-2025-08-07 → gpt-5)은 건너뜀
  const chain = all.filter((m) => !(skip && (skip === m || skip.startsWith(m + '-'))));
  for (const m of chain.length ? chain : all) {
    const body = { ...payload, model: m };
    if (isReasoning(m)) body.reasoning = { effort: ['low', 'medium', 'high'].includes(env.OPENAI_BANNER_REASONING) ? env.OPENAI_BANNER_REASONING : 'medium' };
    const r = await fetchImpl(OPENAI, { method: 'POST', signal: AbortSignal.timeout(8000), headers: headers(key), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.id) return { ok: true, id: j.id, status: j.status, model: m };
    last = { status: r.status, j };
    if (!modelProblem(r.status, j)) break;
  }
  return { ok: false, ...last };
}

// OpenAI가 작업을 실패·중단으로 끝냈을 때 사유를 짧게 (키·내부 정보 없이)
export function failDetail(out) {
  const e = out?.error || {}, inc = out?.incomplete_details || {};
  const msg = String(e.message || inc.reason || '').replace(/sk-[A-Za-z0-9_-]+/g, '***').slice(0, 220);
  return [out?.status, e.code, msg].filter(Boolean).join(' · ');
}
function outputText(out) { return (out.output || []).flatMap((x) => x.content || []).filter((x) => x.type === 'output_text').map((x) => x.text).join(''); }
export function parseOutput(out) {
  if (out?.status !== 'completed') throw Object.assign(Error((out?.status === 'incomplete' ? 'GPT 응답이 길이 제한으로 끝나지 않았습니다' : 'GPT 디자인 설계가 완료되지 않았습니다') + (failDetail(out) ? ' (' + failDetail(out) + ')' : '')), { retry: true });
  const refusal = (out.output || []).flatMap((x) => x.content || []).find((x) => x.type === 'refusal');
  if (refusal) throw Object.assign(Error('GPT가 요청을 거절했습니다: ' + String(refusal.refusal || '').slice(0, 160)), { retry: true });
  let j; try { j = JSON.parse(outputText(out)); } catch { throw Object.assign(Error('GPT 응답(JSON)을 읽지 못했습니다'), { retry: true }); }
  const variants = Array.isArray(j?.variants) ? j.variants.slice(0, 3) : [];
  if (!variants.length) throw Error('GPT가 시안을 돌려주지 않았습니다. 다시 시도해주세요.');
  return { variants, model: out.model };
}
export function parseReview(out) {
  if (out?.status !== 'completed') throw Error('GPT 검수가 완료되지 않았습니다' + (failDetail(out) ? ' (' + failDetail(out) + ')' : ''));
  let j; try { j = JSON.parse(outputText(out)); } catch { throw Error('GPT 검수 응답을 읽지 못했습니다.'); }
  if (!j || typeof j.score !== 'number' || !j.adjust) throw Error('GPT 검수 응답 형식이 올바르지 않습니다.');
  return { review: j, model: out.model };
}
export function parseImage(out) {
  const call = (out?.output || []).find((x) => x.type === 'image_generation_call' && x.result);
  if (!call) throw Error((out?.status === 'completed' ? '배경 이미지가 생성되지 않았습니다. 요구사항을 바꿔 다시 시도해주세요' : '배경 이미지 생성이 완료되지 않았습니다') + (failDetail(out) ? ' (' + failDetail(out) + ')' : ''));
  const fmt = call.output_format || 'jpeg';
  return { image: `data:image/${fmt === 'jpg' ? 'jpeg' : fmt};base64,${call.result}`, revised: String(call.revised_prompt || '').slice(0, 600) };
}

const err = (status, error, code) => [status, { error, code }];
const apiMsg = (j) => (j?.error?.message ? ' (' + String(j.error.message).slice(0, 200) + ')' : '');

export async function handle({ body, email, env = process.env, fetchImpl = fetch }) {
  const key = env.OPENAI_API_KEY;
  if (body?.action === 'health') return [200, { ready: !!key, model: key ? modelChain(env, await resolveModel(env, key, fetchImpl))[0] : '', imageQuality: imageQuality(env), engine: ENGINE }];
  if (!key) return err(503, '서버에 OPENAI_API_KEY가 없습니다.', 'not_configured');

  if (body?.action === 'start' && body?.kind === 'image') {
    const prompt = String(body.prompt || '').trim();
    if (!prompt || prompt.length > 2000) return err(400, '배경 프롬프트가 비었거나 너무 깁니다.', 'bad_request');
    const size = IMAGE_SIZES.includes(body.size) ? body.size : '1536x1024';
    const tool = { type: 'image_generation', size, quality: imageQuality(env), output_format: 'jpeg', output_compression: 88 };
    if (env.OPENAI_BANNER_IMAGE_MODEL) tool.model = env.OPENAI_BANNER_IMAGE_MODEL;
    const s = await startWithFallback({ env, key, fetchImpl, payload: { store: true, background: true, input: imagePrompt(prompt, body.layout), tools: [tool], tool_choice: { type: 'image_generation' } } });
    if (!s.ok) return err(502, '배경 이미지 생성을 시작하지 못했습니다. 이미지 생성 권한·사용 한도를 확인해주세요.' + apiMsg(s.j), s.status === 429 ? 'rate_limited' : 'image_error');
    return [202, { pending: true, status: s.status || 'queued', ticket: signTicket({ email, rid: s.id, kind: 'image', model: s.model }, env) }];
  }

  if (body?.action === 'start' && body?.kind === 'review') {
    const brief = String(body.brief || '').trim(), image = String(body.image || '');
    if (!brief || brief.length > MAX_BRIEF) return err(400, '검수 정보가 비었거나 너무 깁니다.', 'bad_request');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > MAX_REVIEW_IMAGE * 1.37) return err(400, '검수 이미지 형식·크기를 확인해주세요.', 'bad_request');
    const s = await startWithFallback({ env, key, fetchImpl, skip: String(body.skip || ''), payload: { store: true, background: true, instructions: REVIEW_INSTRUCTIONS, max_output_tokens: 16000,
      input: [{ role: 'user', content: [{ type: 'input_text', text: brief }, { type: 'input_image', image_url: image, detail: 'high' }] }],
      text: { format: { type: 'json_schema', name: 'banner_review', strict: true, schema: REVIEW_SCHEMA } } } });
    if (!s.ok) return err(502, 'GPT 검수를 시작하지 못했습니다.' + apiMsg(s.j), s.status === 429 ? 'rate_limited' : 'api_error');
    return [202, { pending: true, status: s.status || 'queued', ticket: signTicket({ email, rid: s.id, kind: 'review', model: s.model }, env) }];
  }

  if (body?.action === 'start') {
    const brief = String(body.brief || '').trim();
    if (!brief) return err(400, '요청 내용이 비어 있습니다.', 'bad_request');
    if (brief.length > MAX_BRIEF) return err(400, '요청 내용이 너무 깁니다.', 'bad_request');
    // 재시도(body.skip): 직전에 실패한 모델은 건너뜀. 추론 모델은 추론에도 출력 토큰을 쓰므로 한도를 넉넉히
    const s = await startWithFallback({ env, key, fetchImpl, skip: String(body.skip || ''), payload: { store: true, background: true, instructions: INSTRUCTIONS, input: brief, max_output_tokens: 32000,
      text: { format: { type: 'json_schema', name: 'banner_variants', strict: true, schema: SCHEMA } } } });
    if (!s.ok) return err(502, 'GPT 작업을 시작하지 못했습니다. API 키·모델·사용 한도를 확인해주세요.' + apiMsg(s.j), s.status === 429 ? 'rate_limited' : 'api_error');
    return [202, { pending: true, status: s.status || 'queued', model: s.model, ticket: signTicket({ email, rid: s.id, kind: 'plan', model: s.model }, env) }];
  }

  if (body?.action === 'poll') {
    const { rid, kind } = readTicket(body.ticket, email, env);
    const r = await fetchImpl(OPENAI + '/' + rid, { headers: headers(key), signal: AbortSignal.timeout(8000) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) return err(502, 'GPT 작업 상태를 확인하지 못했습니다. 다시 생성해주세요.', 'api_error');
    if (out.status === 'queued' || out.status === 'in_progress') return [202, { pending: true, status: out.status }];
    const drop = () => fetchImpl(OPENAI + '/' + rid, { method: 'DELETE', headers: headers(key), signal: AbortSignal.timeout(5000) }).catch(() => {});
    try { const res = kind === 'image' ? parseImage(out) : kind === 'review' ? parseReview(out) : parseOutput(out); await drop(); return [200, res]; }
    catch (e) { await drop(); return [502, { error: e.message, code: kind === 'image' ? 'image_error' : kind === 'review' ? 'review_error' : 'plan_failed', retry: !!e.retry, model: out.model || '' }]; }
  }
  return err(400, 'action 은 health·start·poll 중 하나입니다.', 'bad_request');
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
