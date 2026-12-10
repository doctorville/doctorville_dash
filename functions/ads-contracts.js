// 닥터빌 · 팜빌 운영 대시보드 — 광고 계약 조회 중계 함수 (ads-contracts) · Nhost Functions
// 현황 > 광고 화면 → 이 함수(로그인·열람 권한 확인) → 광고 배너 운영 플랫폼 계약 조회 API (read_shared_contracts, 읽기 전용)
// 사용: 최고 관리자 + 최고 관리자가 [계정 관리]에서 '광고 현황'을 지정한 사람 (public.view_grants view = 'sads') · 협력사 불가
// 환경 변수 (최고 관리자가 Nhost 설정에 직접 입력, 저장소·화면에는 넣지 않음 — 등록·변경 후 함수 재배포 필요):
//   DOCTORVILLE_CONTRACTS_GATEWAY_KEY → apikey 헤더 · DOCTORVILLE_CONTRACTS_KEY → X-Contract-Key 헤더 · DOCTORVILLE_CONTRACTS_URL (없으면 정의서 주소)
// 계약 원문은 저장하지 않고 그대로 전달만 함 (Cache-Control: private, no-store)
// 2026-12-10 환경 변수 등록 후 재배포
import { cors, adminDb, whoami, readBody } from './_lib/common.js';

const DEF_URL = 'https://ehuwrtpzsnyyybimnaxh.supabase.co/rest/v1/rpc/read_shared_contracts';
const ERR = {
  400: '조회 조건(연도·월) 값이 올바르지 않습니다.',
  401: '광고 계약 API 키가 없거나 맞지 않거나 만료되었습니다. 최고 관리자에게 문의해 주세요. (전용 키 만료 2027-03-10)',
  405: '계약 조회 API가 요청 방식을 거절했습니다.',
  413: '조회 결과가 10,000건을 넘습니다. 연도나 월로 범위를 좁혀 주세요.',
};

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
    const gw = process.env.DOCTORVILLE_CONTRACTS_GATEWAY_KEY || '', ck = process.env.DOCTORVILLE_CONTRACTS_KEY || '';
    if (!gw || !ck) return out({ ok: false, error: '서버에 광고 계약 API 키(DOCTORVILLE_CONTRACTS_GATEWAY_KEY · DOCTORVILLE_CONTRACTS_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
    const b = await readBody(req);
    const url = new URL(process.env.DOCTORVILLE_CONTRACTS_URL || DEF_URL);
    const y = parseInt(b.year, 10), m = parseInt(b.month, 10);
    if (b.year != null && b.year !== '') { if (!(y >= 2000 && y <= 2100)) return out({ ok: false, error: ERR[400] }, 400); url.searchParams.set('p_year', String(y)); }
    if (b.month != null && b.month !== '') { if (!(m >= 1 && m <= 12)) return out({ ok: false, error: ERR[400] }, 400); url.searchParams.set('p_execution_month', String(m)); }
    const r = await fetch(url, { method: 'GET', headers: { apikey: gw, 'X-Contract-Key': ck, accept: 'application/json' } });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch { j = null; }
    if (!r.ok) return out({ ok: false, error: ERR[r.status] || ('계약 조회 API 오류 (HTTP ' + r.status + ')') }, r.status >= 500 ? 502 : r.status);
    if (!j || !Array.isArray(j.data)) return out({ ok: false, error: '계약 조회 API 응답 형식이 예상과 다릅니다.' }, 502);
    return out({ ok: true, contracts: j });
  } catch (e) {
    return out({ ok: false, error: String(e?.message || e) }, 500);
  }
};
