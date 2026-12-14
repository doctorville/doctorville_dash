-- =====================================================================
-- 닥터빌 운영 대시보드 → 세미나 신청 DB(doctorville-seminar) 읽기 전용 연결
--   실행 위치: 세미나 신청 사이트의 Supabase 프로젝트(lzwbqgexdgtsoihsifke) → SQL Editor → New query → 전체 붙여넣기 → Run
--   (대시보드 Nhost가 아니라 '세미나 신청' Supabase 입니다. 재실행 가능)
--
--   대시보드 현황 > 세미나 화면이 브라우저에서 이 DB를 직접 읽습니다 (공개 anon 키 + 전용 조회 키).
--   전용 조회 키 평문은 대시보드 DB(app_secrets, 내부 계정만 열람)에 'seminar_read_key' 로 보관 — 대시보드 [계정 관리 → 보안 키 설정]에서 등록
--   대시보드 현황 > 세미나 화면이 쓰는 일정 항목만 돌려줍니다.
--   돌려주지 않는 것: 금액·정산(단가·기본/최종 금액·심화설문 지급/청구), 신청자 계정·이름, 업체 담당자, 개인정보 동의, 질문 내용
--   열쇠: 전용 조회 키(여기에는 SHA-256 해시만 저장)
-- =====================================================================

-- 1) 조회 키 보관 표 (API로는 아무도 읽을 수 없음 — RLS 켬, 정책 없음)
create table if not exists public.dashboard_read_keys (
  key_hash   text primary key,
  label      text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
alter table public.dashboard_read_keys enable row level security;
revoke all on public.dashboard_read_keys from anon, authenticated;

-- 2) 조회 키 만들기 — SQL Editor에서만 실행 (평문은 이때 한 번만 표시)
create or replace function public.make_dashboard_read_key(p_label text default 'dashboard', p_days int default 365)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(gen_random_bytes(24), 'hex');
begin
  insert into dashboard_read_keys(key_hash, label, expires_at)
  values (encode(sha256(convert_to(k, 'UTF8')), 'hex'), coalesce(p_label, ''), now() + make_interval(days => greatest(p_days, 1)));
  return k;
end $$;
revoke all on function public.make_dashboard_read_key(text, int) from public, anon, authenticated;

-- 3) 대시보드용 일정 조회 (조회 키 p_key 확인, 최대 93일)
drop function if exists public.read_dashboard_seminars(date, date);
create or replace function public.read_dashboard_seminars(p_from date, p_to date, p_key text default null)
returns table (
  id uuid, slot_key text, event_date date, meal text, slot smallint,
  start_time text, end_time text, time_text text,
  status text, progress text, acad text, type text, mode text,
  company text, category text, lead_item text, item text, title text, topic text,
  speakers jsonb, recruit integer, survey text, pm text, pm_internal text,
  place text, channel text, platform text, platform_dv boolean, vendor text,
  applicants integer, attendees integer, admin_registered boolean, updated_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
declare
  k text := coalesce(p_key, '');
begin
  if k = '' or not exists (
    select 1 from dashboard_read_keys d
    where d.key_hash = encode(sha256(convert_to(k, 'UTF8')), 'hex') and (d.expires_at is null or d.expires_at > now())
  ) then
    raise exception '대시보드 조회 키가 없거나 맞지 않거나 만료되었습니다.' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then
    raise exception '조회 기간이 올바르지 않습니다 (최대 93일).' using errcode = '22023';
  end if;
  return query
  select a.id, a.slot_key, a.event_date, a.meal, a.slot,
         a.start_time, a.end_time, coalesce(x.time_text, ''),
         a.status, a.progress, a.acad, a.type, a.mode,
         a.company, a.category, a.lead_item, a.item, a.title, a.topic,
         coalesce((select jsonb_agg(jsonb_build_object('spk', s ->> 'spk', 'aff', s ->> 'aff', 'role', s ->> 'role', 'chair', s -> 'chair', 'topic', s ->> 'topic'))
                   from jsonb_array_elements(case when jsonb_typeof(a.speakers) = 'array' then a.speakers else '[]'::jsonb end) s), '[]'::jsonb),
         a.recruit, a.survey, a.pm, coalesce(x.pm_internal, ''),
         coalesce(nullif(x.place, ''), a.venue, ''), coalesce(x.channel, ''),
         coalesce(p.name, ''), coalesce(p.is_doctorville, false), coalesce(v.name, ''),
         x.applicants, x.attendees, a.admin_registered, a.updated_at
  from applications a
  left join application_admin x on x.application_id = a.id
  left join platforms p on p.id = a.platform_id
  left join vendors v on v.id = a.vendor_id
  where a.event_date between p_from and p_to
  order by a.event_date, a.meal, coalesce(nullif(a.start_time, ''), '99'), a.slot;
end $$;
revoke all on function public.read_dashboard_seminars(date, date, text) from public, authenticated;
grant execute on function public.read_dashboard_seminars(date, date, text) to anon, authenticated;

-- 4) 키 만들기 (아래 한 줄을 따로 실행 → 나온 값을 복사해 대시보드 [계정 관리 → 보안 키 설정]의 '세미나 신청 DB 조회 키'에 붙여넣기)
-- select public.make_dashboard_read_key('doctorville_dash', 365);
-- 키 폐기: delete from public.dashboard_read_keys where label = 'doctorville_dash';
