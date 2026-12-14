-- 팀워크 주간 업무성과 리포트: 생성 화면에서 고른 "주요 보고 내용"과 전주 비교 정보(제외·사유)를 저장된 리포트에 붙입니다.
-- 리포트 본문(snapshot)은 서버 함수(generate_report_document / generate_summary_report_document)가 DB에서 다시 만들기 때문에
-- 화면에서 고른 내용은 생성 직후 이 함수로 따로 저장해야 리포트 저장소에서도 보입니다.
-- Nhost 대시보드 > Database > SQL Editor에서 한 번 실행하세요(여러 번 실행해도 안전).
begin;
create or replace function teamwork.attach_report_details(document_id uuid, details jsonb)
returns teamwork.report_documents
language plpgsql security definer set search_path = teamwork, public as $$
declare
 result teamwork.report_documents;
 k text;
 v jsonb;
begin
 if not teamwork.is_member() then raise exception '팀원만 실행할 수 있습니다'; end if;
 if details is null or jsonb_typeof(details) <> 'object' or octet_length(details::text) > 200000 then
  raise exception '잘못된 리포트 정보입니다';
 end if;
 for k in select jsonb_object_keys(details) loop
  if k not in ('highlights','task_meta') then raise exception '허용되지 않은 항목입니다: %', k; end if;
 end loop;
 if details ? 'highlights' and (
   jsonb_typeof(details->'highlights') <> 'array' or jsonb_array_length(details->'highlights') > 300
   or exists(select 1 from jsonb_array_elements(details->'highlights') x where jsonb_typeof(x) <> 'string' or length(x #>> '{}') > 200)
 ) then raise exception '잘못된 주요 보고 내용입니다'; end if;
 if details ? 'task_meta' then
  if jsonb_typeof(details->'task_meta') <> 'object' then raise exception '잘못된 업무 비교 정보입니다'; end if;
  for k, v in select * from jsonb_each(details->'task_meta') loop
   if length(k) > 200 or jsonb_typeof(v) <> 'object'
      or length(coalesce(v->>'stall_reason','')) > 1000 or length(coalesce(v->>'date_reason','')) > 1000 then
    raise exception '잘못된 업무 비교 정보입니다';
   end if;
  end loop;
 end if;
 update teamwork.report_documents d
    set snapshot = d.snapshot || details
  where d.id = attach_report_details.document_id
    and d.created_by = teamwork.uid()
    and d.kind = 'weekly'
  returning d.* into result;
 if result.id is null then raise exception '본인이 생성한 주간 리포트만 수정할 수 있습니다'; end if;
 return result;
end $$;
revoke all on function teamwork.attach_report_details(uuid, jsonb) from public;
grant execute on function teamwork.attach_report_details(uuid, jsonb) to teamwork_user;
commit;
