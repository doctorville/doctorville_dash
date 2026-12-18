-- 팀워크 주간 업무성과 보고서: 초안 → 편집 → 보고서 저장(팜빌 협업 관리 보고서 초안 방식)
-- attach_report_details가 아래 두 항목도 저장할 수 있게 넓힙니다(teamwork-report-details.sql을 대체).
--  · draft(true/false): 초안이면 true. 초안은 저장소·다운로드·경영진 보고에서 빠지고, [보고서 저장] 시 false로 바뀝니다.
--  · report_model: 편집을 마친 보고서 본문(제목·보고요약·섹션 본문). 참고자료(appendix)는 받지 않습니다 — 초안 전용.
-- Nhost 대시보드 > Database > SQL Editor에서 한 번 실행하세요(여러 번 실행해도 안전).
begin;
create or replace function teamwork.attach_report_details(document_id uuid, details jsonb)
returns teamwork.report_documents
language plpgsql security definer set search_path = teamwork, public as $$
declare
 result teamwork.report_documents;
 k text;
 v jsonb;
 m jsonb;
begin
 if not teamwork.is_member() then raise exception '팀원만 실행할 수 있습니다'; end if;
 if details is null or jsonb_typeof(details) <> 'object' or octet_length(details::text) > 400000 then
  raise exception '잘못된 리포트 정보입니다';
 end if;
 for k in select jsonb_object_keys(details) loop
  if k not in ('highlights','task_meta','draft','report_model') then raise exception '허용되지 않은 항목입니다: %', k; end if;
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
 if details ? 'draft' and jsonb_typeof(details->'draft') <> 'boolean' then raise exception '잘못된 초안 표시입니다'; end if;
 if details ? 'report_model' then
  m := details->'report_model';
  if jsonb_typeof(m) <> 'object' then raise exception '잘못된 보고서 본문입니다'; end if;
  for k in select jsonb_object_keys(m) loop
   if k not in ('v','title','dateLine','metaLine','summary','sections') then raise exception '보고서 본문에 허용되지 않은 항목입니다: %', k; end if;
  end loop;
  if jsonb_typeof(m->'title') is distinct from 'string' or length(m->>'title') not between 1 and 200
     or length(coalesce(m->>'dateLine','')) > 200 or length(coalesce(m->>'metaLine','')) > 300 then
   raise exception '보고서 제목·머리글을 확인해주세요';
  end if;
  if jsonb_typeof(m->'summary') is distinct from 'array' or jsonb_array_length(m->'summary') > 20
     or exists(select 1 from jsonb_array_elements(m->'summary') x where jsonb_typeof(x) <> 'string' or length(x #>> '{}') > 1000) then
   raise exception '보고요약 형식 오류';
  end if;
  if jsonb_typeof(m->'sections') is distinct from 'array' or jsonb_array_length(m->'sections') > 12
     or exists(select 1 from jsonb_array_elements(m->'sections') x where jsonb_typeof(x) <> 'object'
        or jsonb_typeof(x->'title') is distinct from 'string' or jsonb_typeof(x->'body') is distinct from 'string'
        or length(x->>'title') > 200 or length(x->>'body') > 30000 or length(coalesce(x->>'key','')) > 20
        or exists(select 1 from jsonb_object_keys(x) kk where kk not in ('key','title','body'))) then
   raise exception '보고서 섹션 형식 오류';
  end if;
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
