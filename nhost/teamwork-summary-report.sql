-- 주간업무요약 리포트 저장 (팀워크 주간 업무 보고 · 2026-12-25)
-- 화면에서 팀원 주간업무성과를 항목별로 요약한 초안을 편집한 뒤 저장합니다.
-- report_documents에 kind='summary'를 추가하고, 관리자(책임자)만 저장 함수로 새로 만들거나(본인 것만) 고칩니다.
-- 여러 번 적용해도 같은 결과가 되도록 작성했습니다.

alter table teamwork.report_documents drop constraint if exists report_documents_kind_check;
alter table teamwork.report_documents add constraint report_documents_kind_check check (kind in ('weekly','monthly','summary'));

create or replace function teamwork.save_summary_report(document_id uuid, document_period text, summary jsonb)
returns teamwork.report_documents
language plpgsql security definer set search_path = teamwork, public as $$
declare
  me uuid := teamwork.uid();
  author_name text;
  d_start date; d_end date;
  k text;
  sec jsonb;
  stamp timestamptz := clock_timestamp();
  result teamwork.report_documents;
  allowed text[] := array['v','kind','start','end','title','dateLine','metaLine','summary','metrics','sections','source'];
begin
  if me is null or not exists(select 1 from teamwork.members where id = me and role = 'admin') then
    raise exception '관리자/책임자만 주간업무요약 리포트를 저장할 수 있습니다';
  end if;
  if document_period is null or document_period !~ '^\d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}$' then
    raise exception '기간 형식이 올바르지 않습니다 (YYYY-MM-DD~YYYY-MM-DD)';
  end if;
  d_start := split_part(document_period, '~', 1)::date;
  d_end := split_part(document_period, '~', 2)::date;
  if d_end < d_start or d_end - d_start > 34 then
    raise exception '기간은 시작일부터 최대 35일까지입니다';
  end if;
  if summary is null or jsonb_typeof(summary) <> 'object' then
    raise exception '요약 리포트 내용이 올바르지 않습니다';
  end if;
  for k in select jsonb_object_keys(summary) loop
    if not (k = any(allowed)) then raise exception '허용되지 않은 항목: %', k; end if;
  end loop;
  if coalesce(summary->>'start','') <> d_start::text or coalesce(summary->>'end','') <> d_end::text then
    raise exception '기간과 내용의 시작·종료일이 다릅니다';
  end if;
  if length(coalesce(summary->>'title','')) not between 1 and 200 then
    raise exception '제목은 1~200자입니다';
  end if;
  if summary ? 'summary' and (jsonb_typeof(summary->'summary') <> 'array' or jsonb_array_length(summary->'summary') > 20) then
    raise exception '보고요약은 20줄 이하의 목록이어야 합니다';
  end if;
  if jsonb_typeof(summary->'sections') <> 'array' or jsonb_array_length(summary->'sections') > 12 then
    raise exception '섹션은 12개 이하의 목록이어야 합니다';
  end if;
  for sec in select jsonb_array_elements(summary->'sections') loop
    if jsonb_typeof(sec) <> 'object' or exists(select 1 from jsonb_object_keys(sec) x where x not in ('key','part','title','body')) then
      raise exception '섹션 형식이 올바르지 않습니다';
    end if;
    if length(coalesce(sec->>'body','')) > 40000 then raise exception '섹션 본문이 너무 깁니다'; end if;
  end loop;
  if octet_length(summary::text) > 600000 then
    raise exception '요약 리포트가 너무 큽니다 (600KB 이하)';
  end if;

  select name into author_name from teamwork.members where id = me;

  if document_id is null then
    insert into teamwork.report_documents(id, kind, period, snapshot, created_by, created_at)
    values (gen_random_uuid(), 'summary', document_period, '{}'::jsonb, me, stamp)
    returning * into result;
    update teamwork.report_documents
      set snapshot = summary || jsonb_build_object('id', result.id, 'kind', 'summary', 'period', document_period, 'author', author_name, 'created_at', stamp, 'updated_at', stamp)
      where id = result.id returning * into result;
  else
    update teamwork.report_documents
      set period = document_period,
          snapshot = summary || jsonb_build_object('id', id, 'kind', 'summary', 'period', document_period,
                       'author', coalesce(snapshot->>'author', author_name), 'created_at', coalesce(snapshot->'created_at', to_jsonb(created_at)), 'updated_at', stamp)
      where id = document_id and kind = 'summary' and created_by = me
      returning * into result;
    if result.id is null then
      raise exception '본인이 만든 주간업무요약 리포트만 수정할 수 있습니다';
    end if;
  end if;
  return result;
end $$;

revoke all on function teamwork.save_summary_report(uuid, text, jsonb) from public;
grant execute on function teamwork.save_summary_report(uuid, text, jsonb) to teamwork_user;
