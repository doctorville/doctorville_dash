// 닥터빌 운영 대시보드 — 회원 활동 주간 업무 함수 (weekly-activity) · Nhost Functions
// 열람: 최고 관리자(super) + 최고 관리자가 [계정 관리]에서 지정한 사람(public.view_grants, view = 'wact')
// 데이터: 주간 업무 보고 DB — 2026-11 이전 후 같은 Nhost 프로젝트의 teamwork 스키마(teamwork.reports · teamwork.members)
//   제출 완료(status = 'submitted') 보고 중 서비스 닥터빌·공통 항목 → 대시보드 DB(datasets)에는 저장하지 않음 (지정된 사람만 보도록)
//   teamwork 표는 Hasura GraphQL에 노출(track)되어 있지 않아도 되도록, 서버에서 Hasura run_sql(읽기 전용)로 읽음
//   NHOST_GRAPHQL_URL · NHOST_ADMIN_SECRET 는 Nhost가 자동으로 넣어 줌 (예전 WEEKLY_SB_URL · WEEKLY_SB_KEY 는 더 이상 쓰지 않음)
import { cors, adminDb, whoami } from './_lib/common.js';

const SERVICES = ['닥터빌', '공통'];
const WEEKS = 12;            // 최근 몇 주까지
const MAX_RESULT = 1500;     // 결과(실적) 최대 글자 수
const ymd = (d) => d.toISOString().slice(0, 10);

// Hasura run_sql (읽기 전용) — 결과 [머리글, ...행] (값은 문자열)
async function runSql(sql) {
  // Hasura 주소: NHOST_HASURA_URL(있으면) → 없으면 NHOST_GRAPHQL_URL(https://<sub>.graphql.<region>.nhost.run/v1 또는 …/v1/graphql)에서 만듦
  let base = String(process.env.NHOST_HASURA_URL || '').replace(/\/+$/, '');
  if (!base) {
    const g = String(process.env.NHOST_GRAPHQL_URL || '');
    if (!g) throw new Error('NHOST_GRAPHQL_URL 이 없습니다.');
    const u = new URL(g);
    base = u.origin.replace('.graphql.', '.hasura.') + (u.hostname.includes('.graphql.') ? '' : u.pathname.replace(/\/v1(\/graphql)?\/?$/, ''));
  }
  const r = await fetch(base + '/v2/query', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.NHOST_ADMIN_SECRET || '' },
    body: JSON.stringify({ type: 'run_sql', args: { source: 'default', sql, read_only: true } }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.error || j.message)) || 'HTTP ' + r.status);
  return (j && j.result) || [];
}

export default async (req, res) => {
  if (cors(req, res)) return;
  const out = (body, status = 200) => res.status(status).json(body);
  try {
    // 1) 호출한 사람 확인 (대시보드 DB)
    const me = await whoami(req);
    if (!me) return out({ ok: false, error: '로그인이 필요합니다.' }, 401);
    if (!me.active || !me.role) return out({ ok: false, error: '사용할 수 없는 계정입니다.' }, 403);
    if (me.role === 'partner') return out({ ok: false, error: '내부 담당자만 볼 수 있습니다.' }, 403);
    if (me.role !== 'super') {
      const { data: g } = await adminDb().from('view_grants').select('view').eq('user_id', me.id).eq('view', 'wact').maybeSingle();
      if (!g) return out({ ok: false, error: '회원 활동 주간 업무는 최고 관리자가 지정한 사람만 볼 수 있습니다.' }, 403);
    }
    // 2) 주간 업무 보고 읽기 (같은 Nhost DB의 teamwork 스키마)
    const since = ymd(new Date(Date.now() - (WEEKS * 7 + 7) * 86400000));   // 서버에서 만든 날짜 문자열만 SQL에 넣음
    const rows = await runSql(
      "select r.week_start::text, coalesce(m.name, ''), r.items::text from teamwork.reports r left join teamwork.members m on m.id = r.user_id " +
      "where r.status = 'submitted' and r.week_start >= '" + since + "'::date order by r.week_start desc limit 500"
    ).catch((e) => { throw new Error('teamwork.reports: ' + e.message); });
    const rep = rows.slice(1).map((x) => { let items = []; try { items = JSON.parse(x[2] || '[]'); } catch {} return { week_start: x[0], owner: x[1], items }; });
    const items = [];
    for (const r of rep) {
      for (const it of (Array.isArray(r.items) ? r.items : [])) {
        if (!it || !SERVICES.includes(String(it.service || '').trim())) continue;
        const title = String(it.title || '').trim(); if (!title) continue;
        items.push({
          week: r.week_start, owner: r.owner || '', service: it.service, project: it.project || '',
          title, state: it.state || '', progress: Math.max(0, Math.min(100, Number(it.progress) || 0)),
          result: String(it.result || '').trim().slice(0, MAX_RESULT), target: it.target_date || '',
        });
      }
    }
    const weeks = Array.from(new Set(items.map((x) => x.week))).sort().reverse().slice(0, WEEKS);
    return out({ ok: true, fetchedAt: new Date().toISOString(), weeks, items: items.filter((x) => weeks.includes(x.week)) });
  } catch (e) {
    return out({ ok: false, error: '주간 업무 보고를 불러오지 못했습니다: ' + (e?.message || e) }, 500);
  }
};
