// 닥터빌 · 팜빌 운영 대시보드 — 현황 > 세미나 조회 중계 함수 (seminar-schedule) · Nhost Functions
// 현황 > 세미나 화면 → 이 함수(로그인·내부 계정 확인) → 세미나 신청 DB(doctorville-seminar Supabase)의 읽기 전용 함수 read_dashboard_seminars
// 사용: 내부 담당자(최고 관리자·관리자·닥터빌 담당자) · 협력사 불가 (기존 현황 > 세미나와 같은 범위)
// 환경 변수 (최고 관리자가 Nhost 설정에 직접 입력, 저장소·화면에는 넣지 않음 — 등록·변경 후 함수 재배포 필요):
//   SEMINAR_READ_KEY → x-dashboard-key 헤더 (세미나 DB SQL Editor에서 select public.make_dashboard_read_key(...) 로 만든 값)
//   (선택) SEMINAR_SB_URL · SEMINAR_SB_ANON — 없으면 세미나 신청 사이트 assets/config.js 의 공개 주소·공개(anon) 키 사용
// 세미나 DB 쪽 설정: 저장소 supabase/seminar_dashboard_read.sql (금액·정산·신청자 계정·업체 담당자는 돌려주지 않음)
// 요청 body { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } — 시작·종료일 포함, 최대 93일. 일정은 저장하지 않고 전달만 함 (no-store)
import { cors, whoami, readBody } from './_lib/common.js';

const DEF_URL = 'https://lzwbqgexdgtsoihsifke.supabase.co';
// 세미나 신청 사이트에 이미 공개된 anon 키 (데이터 보호는 세미나 DB의 RLS·조회 키가 담당)
const DEF_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx6d2JxZ2V4ZGd0c29paHNpZmtlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwODAwOTgsImV4cCI6MjEwODY1NjA5OH0.kQb3Z28ZvAXysWdqlX4Y8qX01QFgH3oXpIi5nsrmgx4';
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
    const key = process.env.SEMINAR_READ_KEY || '';
    if (!key) return out({ ok: false, code: 'nokey', error: '서버에 세미나 DB 조회 키(SEMINAR_READ_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
    const b = await readBody(req);
    const from = String(b.from || ''), to = String(b.to || '');
    if (!isDate(from) || !isDate(to) || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 93)
      return out({ ok: false, error: '조회 기간이 올바르지 않습니다 (최대 93일).' }, 400);
    const base = String(process.env.SEMINAR_SB_URL || DEF_URL).replace(/\/+$/, '');
    const anon = process.env.SEMINAR_SB_ANON || DEF_ANON;
    const r = await fetch(base + '/rest/v1/rpc/read_dashboard_seminars', {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: anon, authorization: 'Bearer ' + anon, 'x-dashboard-key': key },
      body: JSON.stringify({ p_from: from, p_to: to }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (j && (j.message || j.error)) || 'HTTP ' + r.status;
      if (/read_dashboard_seminars|Could not find the function|PGRST202/i.test(msg + (j && j.code || '')))
        return out({ ok: false, code: 'nofunc', error: '세미나 DB에 대시보드 조회 함수가 아직 없습니다. 저장소 supabase/seminar_dashboard_read.sql 을 세미나 Supabase SQL Editor에서 실행해 주세요.' }, 502);
      if ((j && j.code) === '28000') return out({ ok: false, code: 'badkey', error: '세미나 DB 조회 키가 맞지 않거나 만료되었습니다. 최고 관리자에게 문의해 주세요.' }, 502);
      return out({ ok: false, error: '세미나 DB 조회 실패: ' + msg }, 502);
    }
    return out({ ok: true, fetchedAt: new Date().toISOString(), from, to, rows: Array.isArray(j) ? j : [] });
  } catch (e) {
    return out({ ok: false, error: '세미나 일정을 불러오지 못했습니다: ' + (e?.message || e) }, 500);
  }
};
