// 닥터빌 · 팜빌 운영 대시보드 — 회원 Raw 추출 함수 (member-export) · Nhost Functions
// 사용: 최고 관리자(super) + 최고 관리자가 [계정 관리]에서 지정한 사람 (public.view_grants) · 협력사 불가
//   view = 'mexport' → ticket(Raw 추출) · view = 'mlookup' → lookup([회원 조회] 탭, 이름은 시트에서 가려서 보냄)
// 흐름: 화면 → ticket(기록 남기고 서명 티켓 발급) → 화면이 Apps Script(memberRaw)에 티켓으로 원본 요청 → Excel 생성 → done(행 수 기록)
//   회원 원본은 이 함수·DB를 거치지 않음 (기록에는 계정·시각·서비스·필드·행 수·목적만)
//   기록 표 public.member_export_logs 는 이 함수가 처음 호출될 때 만듦 (GraphQL에 노출하지 않음 — 이 함수로만 읽기)
// 2026-12-18 파일 추출 2차 인증(otp-send / otp-verify): 대시보드의 모든 파일 추출(Excel·PDF·포인트 Excel·회원 Raw) 전에
//   로그인 이메일로 Nhost 인증코드를 보내고, 맞게 입력하면 public.export_2fa 에 인증 시각을 남김 (10분 유효).
//   ticket(회원 Raw)은 서버에서도 10분 안 인증 여부를 확인함. 인증으로 생긴 Nhost 세션은 바로 로그아웃 처리.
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

const OTP_VALID_MIN = 10;     // 인증 후 추출 가능 시간(분)
const OTP_RESEND_SEC = 60;    // 인증코드 재발송 간격
const OTP_MAX_FAIL = 5;       // 연속 실패 허용 횟수 (넘으면 15분 잠금)
function authBase() {
  const e = process.env;
  if (e.NHOST_AUTH_URL) return e.NHOST_AUTH_URL.replace(/\/+$/, '');
  if (e.NHOST_SUBDOMAIN && e.NHOST_REGION) return 'https://' + e.NHOST_SUBDOMAIN + '.auth.' + e.NHOST_REGION + '.nhost.run/v1';
  const u = new URL(String(e.NHOST_GRAPHQL_URL || ''));
  return u.origin.replace('.graphql.', '.auth.') + '/v1';
}
let otpReady = false;
async function ensureOtpTable() {
  if (otpReady) return;
  await runSql(
    'create table if not exists public.export_2fa (user_id uuid primary key, email text, sent_at timestamptz, verified_at timestamptz,' +
    ' fails integer not null default 0, locked_until timestamptz, updated_at timestamptz not null default now());', false);
  otpReady = true;
}
async function otpRow(uid) {
  const r = await runSql("select coalesce(extract(epoch from now() - sent_at)::int, 999999)::text, coalesce(extract(epoch from now() - verified_at)::int, 999999)::text, " +
    "fails::text, coalesce(extract(epoch from locked_until - now())::int, 0)::text from public.export_2fa where user_id = " + q(uid) + '::uuid', true);
  const x = r[1];
  return x ? { sentAgo: +x[0], verAgo: +x[1], fails: +x[2], lockLeft: Math.max(0, +x[3]) } : { sentAgo: 1e6, verAgo: 1e6, fails: 0, lockLeft: 0 };
}
async function userEmail(uid) {
  const r = await runSql('select email::text from auth.users where id = ' + q(uid) + '::uuid and not disabled', true);
  return String((r[1] && r[1][0]) || '').trim().toLowerCase();
}
const maskEmail = (e) => e.replace(/^(.{2})[^@]*(@.*)$/, (m, a, b) => a + '***' + b);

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
    const admin = adminDb();
    const b = await readBody(req);
    const action = s(b.action, 20);

    // ---- 파일 추출 2차 인증 (로그인한 계정 누구나 — 협력사 PDF 포함) ----
    if (action === 'otp-status' || action === 'otp-send' || action === 'otp-verify') {
      await ensureOtpTable();
      const st = await otpRow(me.id);
      const left = Math.max(0, OTP_VALID_MIN * 60 - st.verAgo);
      if (action === 'otp-status') return out({ ok: true, verified: left > 0, leftSec: left });
      const email = await userEmail(me.id);
      if (!email) return out({ ok: false, error: '로그인 이메일을 찾지 못했습니다.' }, 400);
      if (st.lockLeft > 0) return out({ ok: false, code: 'locked', error: '인증번호를 여러 번 틀려 잠겼습니다. ' + Math.ceil(st.lockLeft / 60) + '분 후 다시 시도해 주세요.' }, 429);
      if (action === 'otp-send') {
        if (st.sentAgo < OTP_RESEND_SEC) return out({ ok: false, code: 'wait', error: (OTP_RESEND_SEC - st.sentAgo) + '초 후 다시 보낼 수 있습니다.' }, 429);
        const r = await fetch(authBase() + '/signin/otp/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
        if (!r.ok) {
          console.error('[export-2fa] send', r.status, (await r.text()).slice(0, 300));
          return out({ ok: false, error: r.status === 429 ? '인증메일 요청이 많습니다. 잠시 후 다시 시도해 주세요.' : '인증메일을 보내지 못했습니다 (' + r.status + ').' }, r.status === 429 ? 429 : 502);
        }
        await runSql('insert into public.export_2fa (user_id, email, sent_at, fails) values (' + q(me.id) + '::uuid, ' + q(email) + ', now(), 0) ' +
          'on conflict (user_id) do update set email = excluded.email, sent_at = now(), updated_at = now()', false);
        return out({ ok: true, to: maskEmail(email), resendSec: OTP_RESEND_SEC });
      }
      // otp-verify
      const code = String(b.code || '').replace(/\s/g, '');
      if (!/^\d{4,10}$/.test(code)) return out({ ok: false, error: '인증번호(숫자)를 입력해 주세요.' }, 400);
      if (st.sentAgo > 15 * 60) return out({ ok: false, code: 'expired', error: '인증번호가 만료되었습니다. 다시 보내 주세요.' }, 400);
      const r = await fetch(authBase() + '/signin/otp/email/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, otp: code }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.session?.user || j.session.user.id !== me.id) {
        const fails = st.fails + 1, lock = fails >= OTP_MAX_FAIL;
        await runSql('update public.export_2fa set fails = ' + fails + (lock ? ", locked_until = now() + interval '15 minutes', fails = 0" : '') + ', updated_at = now() where user_id = ' + q(me.id) + '::uuid', false);
        return out({ ok: false, code: lock ? 'locked' : 'bad', error: lock ? '인증번호를 5번 틀려 15분간 잠겼습니다.' : '인증번호가 맞지 않거나 만료되었습니다. (남은 시도 ' + (OTP_MAX_FAIL - fails) + '회)' }, 400);
      }
      // 인증 확인용으로 새로 생긴 세션은 바로 로그아웃 (기존 대시보드 로그인은 그대로)
      fetch(authBase() + '/signout', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + j.session.accessToken }, body: JSON.stringify({ refreshToken: j.session.refreshToken }) }).catch(() => {});
      await runSql('update public.export_2fa set verified_at = now(), fails = 0, locked_until = null, updated_at = now() where user_id = ' + q(me.id) + '::uuid', false);
      return out({ ok: true, verified: true, leftSec: OTP_VALID_MIN * 60 });
    }

    if (me.role === 'partner') return out({ ok: false, error: '내부 담당자만 추출할 수 있습니다.' }, 403);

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
      await ensureOtpTable();
      if ((await otpRow(me.id)).verAgo > OTP_VALID_MIN * 60) return out({ ok: false, code: 'need_2fa', error: '파일 추출 2차 인증이 필요합니다. 이메일 인증번호를 다시 확인해 주세요.' }, 403);
      const key = process.env.MEMBER_EXPORT_KEY || '';
      if (key.length < 32) return out({ ok: false, error: '서버에 추출 키(MEMBER_EXPORT_KEY)가 아직 설정되지 않았습니다. 최고 관리자에게 문의해 주세요.' }, 500);
      const svc = b.svc === 'pv' ? 'pv' : 'dv';
      const fields = (Array.isArray(b.fields) ? b.fields : []).map((f) => s(f, 100)).filter(Boolean);
      if (!fields.length || fields.length > 200) return out({ ok: false, error: '추출할 필드를 선택해 주세요.' }, 400);
      const SEGS = { cvBase: '통합회원 기준선', cvConv: '닥터빌 전환회원', cvConvAct: '닥터빌 활성 전환회원' };   // 회원분석 > 통합회원 명단
      const seg = b.seg ? s(b.seg, 20) : '';
      if (seg && (!SEGS[seg] || svc !== 'dv')) return out({ ok: false, error: '알 수 없는 명단 구분입니다.' }, 400);
      const purpose0 = s(b.purpose, 200);
      if (purpose0.length < 2) return out({ ok: false, error: '추출 목적을 입력해 주세요.' }, 400);
      const purpose = seg ? s('[' + SEGS[seg] + ' 명단] ' + purpose0, 240) : purpose0;
      const { data: p } = await admin.from('profiles').select('email, name').eq('id', me.id).maybeSingle();
      const rows = await runSql(
        'insert into public.member_export_logs (user_id, user_email, user_name, svc, fields, pii, purpose) values (' +
        q(me.id) + '::uuid, ' + q(p?.email) + ', ' + q(p?.name) + ', ' + q(svc) + ', array[' + fields.map(q).join(',') + ']::text[], ' +
        (b.pii ? 'true' : 'false') + ', ' + q(purpose) + ') returning id', false);
      const id = Number(rows[1] && rows[1][0]);
      if (!id) throw new Error('추출 기록을 남기지 못했습니다.');
      const payload = Buffer.from(JSON.stringify(Object.assign({ u: me.id, s: svc, f: fields, e: Date.now() + TTL, l: id }, seg ? { g: seg } : {})), 'utf8').toString('base64url');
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
