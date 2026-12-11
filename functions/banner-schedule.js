// 닥터빌 · 팜빌 운영 대시보드 — 배너 운영 일정 조회 중계 함수 (banner-schedule) · Nhost Functions
// 현황 > 광고 화면 → 이 함수(로그인·열람 권한 확인) → 닥터빌 배너운영일정 API (read_doctorville_banner_schedule, 읽기 전용)
// 사용: 최고 관리자 + 최고 관리자가 [계정 관리]에서 '광고 현황'을 지정한 사람 (public.view_grants view = 'sads') · 협력사 불가
// 환경 변수 (최고 관리자가 Nhost 설정에 직접 입력, 저장소·화면에는 넣지 않음 — 등록·변경 후 함수 재배포 필요):
//   DOCTORVILLE_SCHEDULE_GATEWAY_KEY → apikey 헤더 · DOCTORVILLE_SCHEDULE_KEY → X-Schedule-Key 헤더 · DOCTORVILLE_SCHEDULE_URL (없으면 정의서 주소)
// 요청 body { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', page_key?: 'main' } — 시작·종료일 포함, 최대 93일
// 일정은 저장하지 않고 그대로 전달만 함 (Cache-Control: private, no-store). 키는 로그에 남기지 않음
// 2026-12-11 환경 변수 등록 후 재배포 (DOCTORVILLE_SCHEDULE_* 이름으로 다시 등록)
import { cors, adminDb, whoami, readBody } from './_lib/common.js';

const DEF_URL = 'https://ehuwrtpzsnyyybimnaxh.supabase.co/rest/v1/rpc/read_doctorville_banner_schedule';
const ERR = {
  400: '조회 조건(날짜·기간·페이지 키) 형식이 올바르지 않습니다. 기간은 최대 93일입니다.',
  401: '배너 일정 API 키가 없거나 맞지 않거나 만료되었습니다. 최고 관리자에게 문의해 주세요. (전용 키 만료 2027-03-11)',
  405: '배너 일정 API가 요청 방식을 거절했습니다.',
  413: '일정이 10,000건을 넘습니다. 기간이나 페이지를 좁혀 주세요.',
};
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));

export default async (req, res) => {
  if (cors(req, res)) return;
  res.set('Cache-Control', 'private, no-store');
  const out = (body, status = 200) => res.status(status).json(body);
  try {
    const me = await whoami(req);
    if (!me) return out({ ok: false, error: '로그인이 필요합니다.' }, 401);
    if (!me.active || !me.role) return out({ ok: false, error: '사용할 수 없는 계정입니다.' }, 403);
    if (me.role === 'partner') return out({ ok: false, error: '내부 담당자만 볼 수 있습니다.' }, 403);
    if (me.role !== 'super') {
      const { data: gs } = await adminDb().from('view_grants').select('view').eq('user_id', me.id);
      if (!(gs || []).some((g) => g.view === 'sads')) return out({ ok: false, error: '광고 현황은 최고 관리자가 지정한 사람만 볼 수 있습니다.' }, 403);
    }
    const gw = process.env.DOCTORVILLE_SCHEDULE_GATEWAY_KEY || '', sk = process.env.DOCTORVILLE_SCHEDULE_KEY || '';
    if (!gw || !sk) return out({ ok: false, error: '서버에 배너 일정 API 키(DOCTORVILLE_SCHEDULE_GATEWAY_KEY · DOCTORVILLE_SCHEDULE_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
    const b = await readBody(req);
    const from = String(b.from || ''), to = String(b.to || ''), page = String(b.page_key || '').trim();
    if (!isDate(from) || !isDate(to) || to < from) return out({ ok: false, error: ERR[400], code: 400 }, 400);
    if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > 93) return out({ ok: false, error: ERR[400], code: 400 }, 400);
    if (page && !/^[A-Za-z0-9_-]{1,60}$/.test(page)) return out({ ok: false, error: ERR[400], code: 400 }, 400);
    const url = new URL(process.env.DOCTORVILLE_SCHEDULE_URL || DEF_URL);
    url.searchParams.set('p_from', from); url.searchParams.set('p_to', to);
    if (page) url.searchParams.set('p_page_key', page);
    const r = await fetch(url, { method: 'GET', headers: { apikey: gw, 'X-Schedule-Key': sk, accept: 'application/json' } });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch { j = null; }
    if (!r.ok) return out({ ok: false, code: r.status, error: ERR[r.status] || ('배너 일정 API 오류 (HTTP ' + r.status + ')') }, r.status >= 500 ? 502 : r.status);
    if (!j || !Array.isArray(j.data) || !Array.isArray(j.placements)) return out({ ok: false, error: '배너 일정 API 응답 형식이 예상과 다릅니다.' }, 502);
    return out({ ok: true, schedule: j });
  } catch (e) {
    return out({ ok: false, error: String(e?.message || e) }, 500);
  }
};
