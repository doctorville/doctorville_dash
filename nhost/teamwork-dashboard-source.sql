-- 팀워크 주간 업무성과 리포트: 생성할 때마다 지표를 원본(구글시트 Apps Script·포인트 갱신 서버)에서 다시 추출합니다.
-- 원본 추출은 생성 화면에서 사용자가 입력한 연동 비밀번호로 브라우저가 직접 하고(비밀번호는 저장하지 않음),
-- 이 함수는 추출한 회원·활동성·포인트 결과를 통계 DB(public.datasets)에 저장해 통계 사이트와 다음 리포트도 같은 최신 값을 보게 합니다.
-- 권한: 통계 사이트와 같은 기준(내부 담당자 super·admin·dv, 활성 계정). 허용된 키만, 항목당 3MB 이하.
-- Nhost 대시보드 > Database > SQL Editor에서 한 번 실행하세요(여러 번 실행해도 안전).
begin;
create or replace function teamwork.dashboard_save_datasets(entries jsonb)
returns table(key text, fetched_at timestamptz)
language plpgsql security definer set search_path to '' as $$
declare
 e jsonb;
 k text;
 src text;
 stamp timestamptz := clock_timestamp();
begin
 if not teamwork.dashboard_allowed() then raise exception '통계 DB 내부 담당자 권한이 필요합니다'; end if;
 if entries is null or jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries) > 10 then raise exception '저장 형식 오류'; end if;
 for e in select * from jsonb_array_elements(entries) loop
  k := e->>'key';
  src := coalesce(e->>'source', '');
  if jsonb_typeof(e) <> 'object' or k is null
     or k !~ '^(api\|get\|(dv|pv)(\|\{"week":"\d{4}-W\d{2}"\})?|api\|activity|api\|activityPv|file\|data/(pv_)?points\.enc\.json)$' then
   raise exception '저장할 수 없는 항목입니다: %', left(coalesce(k, ''), 80);
  end if;
  if jsonb_typeof(e->'data') <> 'object' or octet_length((e->'data')::text) > 3000000 then raise exception '저장 데이터 형식 오류: %', k; end if;
  if src !~ '^[a-zA-Z0-9:_-]{0,60}$' then raise exception '출처 형식 오류'; end if;
  execute 'insert into public.datasets(key, scope, data, source, fetched_at, updated_by) values ($1, ''internal'', $2, $3, $4, $5)
           on conflict (key) do update set data = excluded.data, source = excluded.source, fetched_at = excluded.fetched_at, updated_by = excluded.updated_by'
   using k, e->'data', 'teamwork:' || src, stamp, teamwork.uid();
  key := k; fetched_at := stamp; return next;
 end loop;
end $$;
revoke all on function teamwork.dashboard_save_datasets(jsonb) from public;
grant execute on function teamwork.dashboard_save_datasets(jsonb) to teamwork_user;
commit;
