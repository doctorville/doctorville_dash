// 닥터빌 · 팜빌 운영 대시보드 — 회원 Raw 추출 함수 (member-export) · Nhost Functions
// 사용: 최고 관리자(super) + 최고 관리자가 [계정 관리]에서 지정한 사람 (public.view_grants) · 협력사 불가
//   view = 'mexport' → ticket(Raw 추출) · view = 'mlookup' → lookup([회원 조회] 탭, 이름은 시트에서 가려서 보냄)
// 흐름: 화면 → ticket(기록 남기고 서명 티켓 발급) → 화면이 Apps Script(memberRaw)에 티켓으로 원본 요청 → Excel 생성 → done(행 수 기록)
//   회원 원본은 이 함수·DB를 거치지 않음 (기록에는 계정·시각·서비스·필드·행 수·목적만)
//   기록 표 public.member_export_logs 는 이 함수가 처음 호출될 때 만듦 (GraphQL에 노출하지 않음 — 이 함수로만 읽기)
// 환경 변수: MEMBER_EXPORT_KEY — 등록·변경 후에는 함수 재배포가 필요 (이 폴더에 커밋하면 재배포됨) (시트 메뉴 [대시보드 → 회원 추출 키 만들기]에서 만든 값과 같아야 함 · 최고 관리자가 직접 입력)
import crypto from 'node:crypto';
import { cors, adminDb, whoami, readBody } from './_lib/common.js';

const TTL = 10 * 60 * 1000;   // 티켓 유효 시간
const SVCS = { dv: '닥터빌', pv: '팜빌' };

async function runSql(sql, readOnly) {
  let base = String(process.env.NHOST_HASURA_URL || '').replace(/\/+$/, '');
  if (!base) {
    const g = String(process.env.NHOST_GRAPHQL_URL || '');
    if (!g) throw new Error('NHOST_GRAPHQL_URL 이 없습니다.');
    const u = new URL(g);
    base = u.origin.replace('.graphql.', '.hasura.') + (u.hostname.includes('.graphql.') ? '' : u.pathname.replace(/\/v1(\/graphql)?\/?$/, ''));
  }
  const r = await fetch(base + '/v2/query', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-hasura-admin-secret': process.env.NHOST_ADMIN_SECRET || '' },
    body: JSON.stringify({ type: 'run_sql', args: { source: 'default', sql, read_only: !!readOnly } }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.error || j.message)) || 'HTTP ' + r.status);
  return (j && j.result) || [];
}
const q = (v) => "'" + String(v ?? '').replace(/\u0000/g, '').replace(/'/g, "''") + "'";
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);

let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await runSql(
    'create table if not exists public.member_export_logs (' +
    ' id bigserial primary key, user_id uuid, user_email text, user_name text,' +
    ' svc text not null, fields text[] not null, pii boolean not null default false, purpose text,' +
    " row_count integer, status text not null default 'issued', error text," +
    ' created_at timestamptz not null default now(), done_at timestamptz);' +
    'create index if not exists member_export_logs_created on public.member_export_logs (created_at desc);' +
    "alter table public.member_export_logs add column if not exists kind text not null default 'export';", false);
  tableReady = true;
}

export default async (req, res) => {
  if (cors(req, res)) return;
  const out = (body, status = 200) => res.status(status).json(body);
  try {
    const me = await whoami(req);
    if (!me) return out({ ok: false, error: '로그인이 필요합니다.' }, 401);
    if (!me.active || !me.role) return out({ ok: false, error: '사용할 수 없는 계정입니다.' }, 403);
    if (me.role === 'partner') return out({ ok: false, error: '내부 담당자만 추출할 수 있습니다.' }, 403);
    const admin = adminDb();
    const b = await readBody(req);
    const action = s(b.action, 20);
    if (me.role !== 'super') {
      const need = action === 'lookup' ? ['mlookup'] : action === 'done' ? ['mexport', 'mlookup'] : ['mexport'];
      const { data: gs } = await admin.from('view_grants').select('view').eq('user_id', me.id);
      if (!(gs || []).some((g) => need.includes(g.view))) {
        return out({ ok: false, error: (action === 'lookup' ? '회원 조회' : '회원 Raw 추출') + '는 최고 관리자가 지정한 사람만 사용할 수 있습니다.' }, 403);
      }
    }
    await ensureTable();

    if (action === 'lookup') {
      const key = process.env.MEMBER_EXPORT_KEY || '';
      if (key.length < 32) return out({ ok: false, error: '서버에 추출 키(MEMBER_EXPORT_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
      const svc = b.svc === 'pv' ? 'pv' : 'dv';
      const { data: p } = await admin.from('profiles').select('email, name').eq('id', me.id).maybeSingle();
      const rows = await runSql(
        "insert into public.member_export_logs (user_id, user_email, user_name, svc, fields, pii, purpose, kind) values (" +
        q(me.id) + '::uuid, ' + q(p?.email) + ', ' + q(p?.name) + ', ' + q(svc) + ", array['(회원 조회 탭: 이름 가림)']::text[], false, '회원 조회 탭', 'lookup') returning id", false);
      const id = Number(rows[1] && rows[1][0]);
      if (!id) throw new Error('조회 기록을 남기지 못했습니다.');
      const payload = Buffer.from(JSON.stringify({ u: me.id, s: svc, k: 'list', e: Date.now() + TTL, l: id }), 'utf8').toString('base64url');
      const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
      return out({ ok: true, id, ticket: payload + '.' + sig, ttl: TTL });
    }

    if (action === 'ticket') {
      const key = process.env.MEMBER_EXPORT_KEY || '';
      if (key.length < 32) return out({ ok: false, error: '서버에 추출 키(MEMBER_EXPORT_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
      const svc = b.svc === 'pv' ? 'pv' : 'dv';
      const fields = (Array.isArray(b.fields) ? b.fields : []).map((f) => s(f, 100)).filter(Boolean);
      if (!fields.length || fields.length > 200) return out({ ok: false, error: '추출할 필드를 선택해 주세요.' }, 400);
      const purpose = s(b.purpose, 200);
      if (purpose.length < 2) return out({ ok: false, error: '추출 목적을 입력해 주세요.' }, 400);
      const { data: p } = await admin.from('profiles').select('email, name').eq('id', me.id).maybeSingle();
      const rows = await runSql(
        'insert into public.member_export_logs (user_id, user_email, user_name, svc, fields, pii, purpose) values (' +
        q(me.id) + '::uuid, ' + q(p?.email) + ', ' + q(p?.name) + ', ' + q(svc) + ', array[' + fields.map(q).join(',') + ']::text[], ' +
        (b.pii ? 'true' : 'false') + ', ' + q(purpose) + ') returning id', false);
      const id = Number(rows[1] && rows[1][0]);
      if (!id) throw new Error('추출 기록을 남기지 못했습니다.');
      const payload = Buffer.from(JSON.stringify({ u: me.id, s: svc, f: fields, e: Date.now() + TTL, l: id }), 'utf8').toString('base64url');
      const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
      return out({ ok: true, id, ticket: payload + '.' + sig, ttl: TTL });
    }

    if (action === 'done') {
      const id = parseInt(b.id, 10);
      if (!(id > 0)) return out({ ok: false, error: '기록 번호가 없습니다.' }, 400);
      const n = Math.max(0, parseInt(b.rows, 10) || 0), err = s(b.error, 300);
      await runSql(
        'update public.member_export_logs set row_count = ' + n + ', status = ' + q(err ? 'failed' : 'done') + ', error = ' + (err ? q(err) : 'null') +
        ', done_at = now() where id = ' + id + ' and user_id = ' + q(me.id) + '::uuid', false);
      return out({ ok: true });
    }

    if (action === 'logs') {
      if (me.role !== 'super') return out({ ok: false, error: '추출 기록은 최고 관리자만 볼 수 있습니다.' }, 403);
      const r = await runSql(
        "select id::text, to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'), coalesce(user_name,''), coalesce(user_email,''), svc, " +
        "array_to_json(fields)::text, pii::text, coalesce(purpose,''), coalesce(row_count::text,''), status, coalesce(error,''), kind " +
        'from public.member_export_logs order by created_at desc limit 300', true);
      const logs = r.slice(1).map((x) => ({
        id: +x[0], at: x[1], name: x[2], email: x[3], svc: x[4], svcName: SVCS[x[4]] || x[4],
        fields: (() => { try { return JSON.parse(x[5]); } catch { return []; } })(), pii: x[6] === 't' || x[6] === 'true',
        purpose: x[7], rows: x[8] === '' ? null : +x[8], status: x[9], error: x[10], kind: x[11] || 'export',
      }));
      return out({ ok: true, logs });
    }
    return out({ ok: false, error: '알 수 없는 요청입니다.' }, 400);
  } catch (e) {
    return out({ ok: false, error: String(e?.message || e) }, 500);
  }
};
