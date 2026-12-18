// 닥터빌 · 팜빌 운영 대시보드 — LLM 질의응답 함수 (llm-ask) · Nhost Functions
// 내부 담당자(최고 관리자·관리자·닥터빌 담당자)만 호출 가능. 협력사 계정은 거부합니다.
// 대시보드 DB(datasets 저장본 + 컨퍼런스·세미나·광고 등록 표)를 Claude가 도구로 조회해 질문에 답합니다.
// 환경 변수(필수, Nhost 대시보드 → Settings → Secrets 에 값, Environment Variables 에서 연결): 코드·저장소에는 절대 넣지 않음
//   ANTHROPIC_API_KEY = Claude Console에서 발급한 API 키
// 선택: LLM_MODEL_HAIKU (기본 claude-haiku-5-5), LLM_MODEL_SONNET (기본 claude-sonnet-5-5)
// 2026-12-15: Nhost Starter 함수 실행 제한(10초) 대응 — 한 번 호출에 약 8초까지만 일하고 진행 상태(state)를 돌려줌.
//   화면이 state를 붙여 다시 호출하면 이어서 진행(done:true가 될 때까지). Claude 응답은 스트리밍으로 받아
//   시간 안에 끝나지 않은 답변은 받은 부분까지 저장하고 다음 호출에서 이어 쓰게 함.
import { cors, whoami, userDb, readBody } from './_lib/common.js';
const INTERNAL_ROLES = ['super', 'admin', 'dv'];
const MAX_ROUNDS = 8; // 도구 호출 왕복 최대 횟수
const MAX_TOOL_CHARS = 24000; // 도구 결과 1회 최대 글자 수
const MAX_Q = 2000; // 질문 최대 글자 수
const BUDGET_MS = 7800; // 호출 1회에서 쓸 최대 시간 (Nhost Starter 제한 10초)
const MAX_TOKENS = 2048; // Claude 호출 1회 출력 한도 (넘으면 다음 호출에서 이어 씀)
const MAX_PARTS = 6; // 답변 이어쓰기 최대 횟수
const MAX_STATE = 600000; // 진행 상태 최대 크기(글자)
// ---- 데이터 목록 설명 (저장본 키 → 무엇인지) ---------------------------------
function describeKey(key) {
    const rules = [
        [/^api\|get\|dv\|.*month/, '닥터빌 회원 집계 — 선택한 기준 월 스냅샷'],
        [/^api\|get\|dv\|.*week/, '닥터빌 회원 집계 — 선택한 과거 주차 스냅샷'],
        [/^api\|get\|dv/, '닥터빌 회원 집계 최신 스냅샷 (snap.kpi 회원 수·신규·활성·수신동의, snap.dims 직종/진료과/지역/가입경로/연령 등 분포, snap.weekly·monthlySeries 추이, snap.monthly 올해/작년 월별 가입, index.snapshots 주차 이력)'],
        [/^api\|get\|pv\|.*month/, '팜빌 회원 집계 — 선택한 기준 월 스냅샷'],
        [/^api\|get\|pv\|.*week/, '팜빌 회원 집계 — 선택한 과거 주차 스냅샷'],
        [/^api\|get\|pv/, '팜빌(약사) 회원 집계 최신 스냅샷 (구조는 닥터빌 회원과 같음)'],
        [/^api\|activity$/, '닥터빌 활동성(GA) — activity.weekly/monthly 주간·월간 지표(DAU·WAU·MAU 등), pageWeekly/pageMonthly 페이지별 지표 (cols + rows 표 형식)'],
        [/^api\|activityPv/, '팜빌 활동성(GA) — 주간·월간·메뉴별·유입경로·일별 활성 사용자 (cols + rows)'],
        [/^api\|sales/, '닥터빌사업부 매출(마감 보고 시트 raw 세부) — sales.years[연도]{done 마감된 마지막 월, fcMonths 예정 월, rows[{c 거래처, io 내부/외부, cat 항목(라이브세미나·컨퍼런스빌·광고·팜빌·설문·학술지원·포인트샵·화상교육·베터빌 등), gu 플랫폼, m 1~12월 금액(원), fc true면 raw 탭 예측(예정) 매출}]}; sales.views[{name 시트 탭((매출) 4Q·(매출)·(손익)), cl 열 이름, rl 행 번호, cells[행][열] = [표시값, 서식] 또는 서식 번호(빈 칸)}] — (손익)은 매출액·판매관리비·영업이익 등 시트 표 그대로'],
        [/^api\|schedule/, '세미나 편성표 월별 일정 — schedule.rows (날짜·시간·상태·유형·회사·카테고리·행사명 등)'],
        [/^api\|ads/, '닥터빌 광고 운영 현황 — ads.agg[연도].exec(실행월)/settle(정산월).months[12](conf 확정·fc 예측 금액 만원, cIn/cEx 내부/외부, n 칸 수), grid 위치·슬롯별, forecast 예측 근거, crm 외부 고객사 / ads.weeks 주별 / ads.targets 월 목표(만원) / ads.cap 유상 광고칸'],
        [/^api\|calendar/, '구글 캘린더(닥터빌 마케팅팀) 월 일정 — calendar.events (휴가·연차·반차 제외)'],
        [/points/, '포인트 집계 (적립·사용·잔여·방법별·이상치, 월별/주별)'],
        [/seminar/, '세미나 월별 진행 건수 집계 (구분별 건수, 연간 편성)'],
        [/pv_activity/, '팜빌 활동성 저장본'],
        [/report/, '분석 리포트 생성 이력'],
    ];
    for (const [re, d] of rules)
        if (re.test(key))
            return d;
    return '기타 저장본';
}
const TABLES = {
    conferences: { cols: 'date,end_date,name,host_type,host,start_time,end_time,place,scale,pm,note', order: 'date', desc: '컨퍼런스 현황 — 대시보드에 등록한 행사' },
    seminar_entries: { cols: 'kind,sheet_month,date,time,fields', order: 'date', desc: '세미나 현황 — 대시보드에서 직접 등록·수정·숨김한 세미나 (kind new/edit/hidden)' },
    ad_entries: { cols: 'year,month,settle_year,settle_month,pos,slot,gu,company,content,start_date,end_date,amount,status', order: 'year', desc: '광고 — 대시보드 ③에서 등록한 광고 (금액 원 단위, 시트 집계에는 없는 건). 담당자·메모는 제공하지 않음' },
};
// ---- JSON 경로 조회 · 요약 --------------------------------------------------
// 경로 예: "snap.kpi" · "sales.years.2026.rows[0:30]" · "ads.agg.2026.exec.months[9]"
function pick(root, path) {
    let cur = root;
    const parts = String(path || '').match(/[^.[\]]+|\[\d*:?\d*\]/g) || [];
    for (const p of parts) {
        if (cur == null)
            return undefined;
        const sl = /^\[(\d*):(\d*)\]$/.exec(p), ix = /^\[(\d+)\]$/.exec(p);
        if (sl && Array.isArray(cur))
            cur = cur.slice(sl[1] ? +sl[1] : 0, sl[2] ? +sl[2] : undefined);
        else if (ix && Array.isArray(cur))
            cur = cur[+ix[1]];
        else if (/^\d+$/.test(p) && Array.isArray(cur))
            cur = cur[+p];
        else
            cur = cur[p];
    }
    return cur;
}
function outline(v, depth = 0) {
    if (Array.isArray(v))
        return depth > 2 ? `[배열 ${v.length}개]` : { '배열 길이': v.length, '첫 항목': v.length ? outline(v[0], depth + 1) : null };
    if (v && typeof v === 'object') {
        const ks = Object.keys(v);
        if (depth > 2)
            return `{객체: ${ks.slice(0, 12).join(', ')}${ks.length > 12 ? ' …' : ''}}`;
        const o = {};
        ks.slice(0, 40).forEach((k) => { o[k] = outline(v[k], depth + 1); });
        if (ks.length > 40)
            o['…'] = `외 ${ks.length - 40}개 키`;
        return o;
    }
    return typeof v === 'string' && v.length > 80 ? v.slice(0, 80) + '…' : v;
}
function clip(v) {
    let s = JSON.stringify(v);
    if (s === undefined)
        return '해당 경로에 값이 없습니다. describe_dataset으로 구조를 먼저 확인하세요.';
    if (s.length <= MAX_TOOL_CHARS)
        return s;
    if (Array.isArray(v)) {
        let n = v.length;
        while (n > 1 && JSON.stringify(v.slice(0, n)).length > MAX_TOOL_CHARS)
            n = Math.floor(n / 2);
        return JSON.stringify({ '전체 길이': v.length, '앞부분': v.slice(0, n), '안내': `너무 길어 앞 ${n}개만 보냅니다. 경로에 [시작:끝] 범위를 지정하세요.` });
    }
    return JSON.stringify({ '안내': '결과가 너무 깁니다. 더 구체적인 경로로 다시 조회하세요.', '구조': outline(v) }).slice(0, MAX_TOOL_CHARS);
}
const TOOLS = [
    { name: 'list_datasets', description: '대시보드 DB에 저장된 데이터 목록(키, 설명, 저장 시각)과 등록 표 목록을 돌려줍니다. 먼저 호출하세요.', input_schema: { type: 'object', properties: {} } },
    { name: 'describe_dataset', description: '저장본 하나의 JSON 구조(키·배열 길이·첫 항목 예시)를 돌려줍니다. 경로를 정하기 전에 사용하세요.', input_schema: { type: 'object', properties: { key: { type: 'string', description: 'list_datasets의 key (예: api|get|dv, table|ad_entries)' }, path: { type: 'string', description: '선택: 이 경로 아래 구조만 (예: snap.dims)' } }, required: ['key'] } },
    { name: 'get_data', description: '저장본에서 경로의 값을 돌려줍니다. 경로 예: snap.kpi, sales.years.2026.rows[0:40], ads.agg.2026.exec.months. 긴 배열은 [시작:끝]으로 나눠 조회하세요.', input_schema: { type: 'object', properties: { key: { type: 'string' }, path: { type: 'string', description: '점(.)과 [i] / [시작:끝] 경로. 비우면 전체' } }, required: ['key'] } },
];
// ---- 닥터빌 가입경로 표시명 (2026-11-03 요청, 대시보드 화면과 동일) ------------------
// 어드민 원본 값 '웨비나' → '컨퍼런스빌 회원 가입 이벤트'. DB에는 원래 값이 남아 있으므로 조회 결과에서 바꿔 Claude에 전달
const DV_ROUTE_RENAME = { '웨비나': '컨퍼런스빌 회원 가입 이벤트' };
function isDvMemberKey(key) {
    return /^api\|get\|dv(\||$)/.test(key) || /^file\|data\/(index\.enc\.json|snapshots\/)/.test(key);
}
function renameRouteMap(o) {
    for (const [a, b] of Object.entries(DV_ROUTE_RENAME)) {
        if (!(a in o))
            continue;
        o[b] = (typeof o[b] === 'number' ? o[b] : 0) + (typeof o[a] === 'number' ? o[a] : 0);
        delete o[a];
    }
}
function renameRouteRows(rows) {
    const out = [];
    for (const r of rows) {
        if (!r || typeof r !== 'object') {
            out.push(r);
            continue;
        }
        const nm = DV_ROUTE_RENAME[r.name] || r.name, ex = out.find((x) => x && x.name === nm);
        if (!ex) {
            r.name = nm;
            out.push(r);
            continue;
        }
        for (const k of Object.keys(r))
            if (k !== 'name' && typeof r[k] === 'number')
                ex[k] = typeof ex[k] === 'number' ? Math.round((ex[k] + r[k]) * 100) / 100 : r[k];
    }
    return out;
}
// 'route'(가입경로) 아래만 바꿈: dims.route.rows[].name, weekly[]/monthlySeries[].route 키
function renameRoutes(v) {
    if (Array.isArray(v)) {
        v.forEach(renameRoutes);
        return v;
    }
    if (!v || typeof v !== 'object')
        return v;
    for (const k of Object.keys(v)) {
        const x = v[k];
        if (k === 'route' && x && typeof x === 'object' && !Array.isArray(x)) {
            if (Array.isArray(x.rows))
                x.rows = renameRouteRows(x.rows);
            else
                renameRouteMap(x);
        }
        else
            renameRoutes(x);
    }
    return v;
}
function system(today) {
    return [
        '당신은 엠서클 닥터빌·팜빌 운영 대시보드의 데이터 분석가입니다. 사용자는 닥터빌 내부 담당자입니다.',
        `오늘 날짜(한국): ${today}.`,
        '규칙:',
        '1. 답은 반드시 도구(list_datasets → describe_dataset → get_data)로 조회한 DB 데이터에만 근거합니다. 추측하거나 지어내지 않습니다.',
        '2. 질문의 요구사항(지표·기간·비교 대상·단위)을 먼저 정리하고, 필요한 데이터만 골라 조회합니다.',
        '3. 데이터에 없거나 부족하면 무엇이 없는지 밝히고, 어떤 메뉴/갱신이 필요한지 안내합니다.',
        '4. 숫자는 단위를 붙여 정확히 쓰고(원·만원·억, 명, %), 계산했다면 계산식을 짧게 적습니다. 데이터의 기준 시각(저장 시각)을 함께 밝힙니다.',
        '5. 개인을 식별할 수 있는 정보는 다루지 않습니다.',
        '6. 한국어로, 다음 형식으로 답합니다: **요약**(1~3문장) → 근거(필요하면 마크다운 표) → 해석·제안(있을 때만, 짧게) → "사용 데이터: 키 · 저장 시각".',
        "7. 닥터빌 회원의 가입경로 '웨비나'는 '컨퍼런스빌 회원 가입 이벤트'로 부릅니다. 원본에 '웨비나'가 보여도 답변에는 '컨퍼런스빌 회원 가입 이벤트'로 씁니다 (팜빌은 해당 없음).",
    ].join('\n');
}
// ---- Claude 스트리밍 호출: 시간 안에 받은 만큼 content 블록으로 정리 ----------------
async function claudeStream({ apiKey, model, system: sys, messages, noTools, deadline }) {
    const ctl = new AbortController();
    const left = deadline - Date.now();
    if (left < 1500) return { aborted: true, content: [], usage: {} };
    const timer = setTimeout(() => ctl.abort(), left);
    const blocks = [], usage = { input: 0, output: 0 };
    let stop = null, aborted = false;
    try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', signal: ctl.signal,
            headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
            body: JSON.stringify({ model, max_tokens: MAX_TOKENS, system: sys, messages, stream: true, tools: TOOLS, ...(noTools ? { tool_choice: { type: 'none' } } : {}) }),
        });
        if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            const e = new Error(j?.error?.message || res.statusText); e.status = res.status; throw e;
        }
        const reader = res.body.getReader(), dec = new TextDecoder();
        let buf = '';
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
                const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
                const line = chunk.split('\n').find((l) => l.startsWith('data:'));
                if (!line) continue;
                let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
                if (ev.type === 'message_start') usage.input = ev.message?.usage?.input_tokens || 0;
                else if (ev.type === 'content_block_start') blocks[ev.index] = ev.content_block.type === 'tool_use'
                    ? { type: 'tool_use', id: ev.content_block.id, name: ev.content_block.name, _json: '' } : { type: 'text', text: '' };
                else if (ev.type === 'content_block_delta') {
                    const b = blocks[ev.index]; if (!b) continue;
                    if (ev.delta.type === 'text_delta') b.text += ev.delta.text;
                    else if (ev.delta.type === 'input_json_delta') b._json += ev.delta.partial_json;
                } else if (ev.type === 'content_block_stop') { const b = blocks[ev.index]; if (b && b.type === 'tool_use') b._done = true; }
                else if (ev.type === 'message_delta') { stop = ev.delta?.stop_reason || stop; usage.output = ev.usage?.output_tokens || usage.output; }
                else if (ev.type === 'error') { const e = new Error(ev.error?.message || 'stream error'); e.status = 529; throw e; }
            }
        }
    } catch (e) {
        if (e.name === 'AbortError') aborted = true; else throw e;
    } finally { clearTimeout(timer); }
    const content = [];
    for (const b of blocks.filter(Boolean)) {
        if (b.type === 'text') { if (b.text) content.push({ type: 'text', text: b.text }); continue; }
        if (!b._done) { aborted = true; continue; }
        let input = {}; try { input = b._json ? JSON.parse(b._json) : {}; } catch { aborted = true; continue; }
        content.push({ type: 'tool_use', id: b.id, name: b.name, input });
    }
    return { content, stop, usage, aborted };
}
function apiErr(e, model) {
    const s = e.status || 0;
    const hint = s === 401 ? ' (API 키를 확인해 주세요 — Claude Console에서 발급한 sk-ant-api… 형식의 키가 필요합니다)' : s === 404 ? ' (모델 ID를 확인해 주세요: ' + model + ')' : s === 429 || s === 529 ? ' (요청이 많습니다. 잠시 후 다시 시도해 주세요)' : '';
    return 'Claude API 오류' + (s ? ' ' + s : '') + ': ' + (e.message || e) + hint;
}
export default async (req, res) => {
    if (cors(req, res))
        return;
    const out = (_r, body, status = 200) => res.status(status).json(body);
    const t0 = Date.now(), deadline = t0 + BUDGET_MS;
    try {
        const apiKey = process.env.ANTHROPIC_API_KEY;
        if (!apiKey)
            return out(req, { ok: false, error: 'LLM API 키가 설정되지 않았습니다. Nhost 환경 변수에 ANTHROPIC_API_KEY를 추가해 주세요.' }, 500);
        const me = await whoami(req);
        if (!me)
            return out(req, { ok: false, error: '로그인이 필요합니다.' }, 401);
        if (!me.active || !INTERNAL_ROLES.includes(me.role))
            return out(req, { ok: false, error: '간단 분석 LLM은 내부 담당자만 사용할 수 있습니다.' }, 403);
        const db = userDb(me.authz);
        const b = await readBody(req);
        const q = String(b.question || '').trim().slice(0, MAX_Q);
        if (!q)
            return out(req, { ok: false, error: '질문을 입력해 주세요.' }, 400);
        const modelKey = b.model === 'sonnet' ? 'sonnet' : 'haiku';
        const model = modelKey === 'sonnet' ? (process.env.LLM_MODEL_SONNET || 'claude-sonnet-5-5') : (process.env.LLM_MODEL_HAIKU || 'claude-haiku-5-5');
        const history = (Array.isArray(b.history) ? b.history : []).slice(-6)
            .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
            .map((h) => ({ role: h.role, content: h.text.slice(0, 6000) }));
        const cache = new Map();
        // ---- 진행 상태: 처음이면 새로, 아니면 화면이 돌려준 state 이어받기 ----
        let st = b.state && typeof b.state === 'object' ? b.state : null;
        if (st && (JSON.stringify(st).length > MAX_STATE || !Array.isArray(st.messages))) st = null;
        if (!st) st = { messages: [...history, { role: 'user', content: q }], steps: [], usage: { input: 0, output: 0 }, used: {}, parts: [], round: 0, calls: 0, ms: 0 };
        st.calls = (st.calls || 0) + 1;
        const used = new Map(Object.entries(st.used || {}));
        async function load(key) {
            if (cache.has(key))
                return cache.get(key);
            let v;
            if (key.startsWith('table|')) {
                const t = key.slice(6), meta = TABLES[t];
                if (!meta)
                    throw new Error('알 수 없는 표: ' + t);
                const { data, error } = await db.from(t).select(meta.cols).order(meta.order).limit(2000);
                if (error)
                    throw new Error(error.message);
                v = data;
                used.set(key, '조회 시점');
            }
            else {
                const { data, error } = await db.from('datasets').select('data, fetched_at').eq('key', key).maybeSingle();
                if (error)
                    throw new Error(error.message);
                if (!data)
                    throw new Error('저장본이 없습니다: ' + key);
                v = isDvMemberKey(key) ? renameRoutes(data.data) : data.data;
                used.set(key, data.fetched_at);
            }
            cache.set(key, v);
            return v;
        }
        async function runTool(name, input) {
            try {
                if (name === 'list_datasets') {
                    const { data, error } = await db.from('datasets').select('key, scope, source, fetched_at').order('key');
                    if (error)
                        throw new Error(error.message);
                    return JSON.stringify({
                        datasets: (data || []).filter((r) => !/^file\|data\/(accounts|meta|config)/.test(r.key)).map((r) => ({ key: r.key, 설명: describeKey(r.key), 저장시각: r.fetched_at, 원본: r.source })),
                        tables: Object.entries(TABLES).map(([k, v]) => ({ key: 'table|' + k, 설명: v.desc })),
                    });
                }
                const key = String(input?.key || '');
                if (/^file\|data\/(accounts|meta|config)/.test(key))
                    return '이 데이터는 조회할 수 없습니다.';
                const v = await load(key);
                if (name === 'describe_dataset')
                    return clip(outline(input?.path ? pick(v, input.path) : v));
                if (name === 'get_data')
                    return clip(input?.path ? pick(v, input.path) : v);
                return '알 수 없는 도구입니다.';
            }
            catch (e) {
                return '오류: ' + (e.message || e);
            }
        }
        const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
        const pack = (extra) => ({ ok: true, done: false, model, modelKey, usage: st.usage, steps: st.steps, ...extra, state: { ...st, used: Object.fromEntries(used), ms: (st.ms || 0) + Date.now() - t0 } });
        const finish = (answer) => out(req, { ok: true, done: true, answer: answer || '답변을 만들지 못했습니다. 질문을 조금 더 구체적으로 해 주세요.', model, modelKey, usage: st.usage, steps: st.steps,
            used: [...used.entries()].map(([k, at]) => ({ key: k, at })), ms: (st.ms || 0) + Date.now() - t0, calls: st.calls });
        // ---- 이번 호출에서 할 수 있는 만큼 진행 ----
        while (Date.now() < deadline - 1500) {
            const last = st.round >= MAX_ROUNDS || st.parts.length > 0;   // 답변 쓰는 중이면 도구 없이
            let r;
            try { r = await claudeStream({ apiKey, model, system: system(today), messages: st.messages, noTools: last, deadline }); }
            catch (e) { return out(req, { ok: false, error: apiErr(e, model) }, 502); }
            st.usage.input += r.usage.input || 0; st.usage.output += r.usage.output || 0;
            const calls = r.content.filter((c) => c.type === 'tool_use');
            const text = r.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
            if (r.aborted) {
                // 도구 호출을 만들던 중이면 버리고 다음 호출에서 다시, 답변을 쓰던 중이면 받은 부분까지 저장하고 이어쓰기
                if (!calls.length && text.trim() && st.parts.length < MAX_PARTS) {
                    st.parts.push(text);
                    st.messages.push({ role: 'assistant', content: text }, { role: 'user', content: '(시간 제한으로 끊겼습니다) 바로 앞 답변의 끊긴 지점부터 이어서 쓰세요. 이미 쓴 내용은 반복하지 말고, 인사·설명 없이 이어지는 내용만 출력하세요.' });
                }
                return out(req, pack({ phase: st.parts.length ? '답변 작성' : '데이터 조회' }));
            }
            if (calls.length && r.stop === 'tool_use') {
                st.messages.push({ role: 'assistant', content: r.content });
                const results = [];
                for (const c of calls) {
                    st.steps.push({ tool: c.name, key: c.input?.key, path: c.input?.path });
                    results.push({ type: 'tool_result', tool_use_id: c.id, content: await runTool(c.name, c.input) });
                }
                st.messages.push({ role: 'user', content: results });
                st.round++;
                continue;
            }
            // 답변 (출력 한도에 걸렸으면 이어쓰기)
            if (r.stop === 'max_tokens' && st.parts.length < MAX_PARTS) {
                st.parts.push(text);
                st.messages.push({ role: 'assistant', content: text || '…' }, { role: 'user', content: '바로 앞 답변의 끊긴 지점부터 이어서 쓰세요. 이미 쓴 내용은 반복하지 말고 이어지는 내용만 출력하세요.' });
                continue;
            }
            st.parts.push(text);
            return finish(st.parts.join('').trim());
        }
        return out(req, pack({ phase: st.parts.length ? '답변 작성' : '데이터 조회' }));
    }
    catch (e) {
        return out(req, { ok: false, error: '처리 중 오류: ' + (e.message || e) }, 500);
    }
};
