-- 팀워크 개인 목표: 팀원이 본인 개인 목표를 직접 작성·수정할 수 있게 합니다.
--  · 관리자/책임자(kpi_can_manage): 지금처럼 전체 팀원 목표 입력·수정
--  · 팀원: 본인(user_id = 로그인한 사람) 세트만 추가·수정. 다른 사람 세트로 바꾸거나 남의 세트를 고칠 수 없음
--  · 검사 규칙(1세트 5행, 행마다 개인목표·방법·평가지표·목표일정·비중 1~100, 비중 합계 100%)은 그대로
-- Nhost 대시보드 > Database > SQL Editor에서 한 번 실행하세요(여러 번 실행해도 안전).
begin;
drop policy if exists personal_goals_add on teamwork.personal_goal_sets;
create policy personal_goals_add on teamwork.personal_goal_sets for insert
 with check (created_by = teamwork.uid() and (teamwork.kpi_can_manage() or (teamwork.is_member() and user_id = teamwork.uid())));
drop policy if exists personal_goals_edit on teamwork.personal_goal_sets;
create policy personal_goals_edit on teamwork.personal_goal_sets for update
 using (teamwork.kpi_can_manage() or (teamwork.is_member() and user_id = teamwork.uid()))
 with check (teamwork.kpi_can_manage() or (teamwork.is_member() and user_id = teamwork.uid()));

create or replace function teamwork.validate_personal_goals() returns trigger language plpgsql set search_path to '' as $function$
declare item jsonb;active boolean;filled integer:=0;goal_year integer;score jsonb;field text;w integer;total integer:=0;
begin
 if not (teamwork.kpi_can_manage() or (teamwork.is_member() and new.user_id = teamwork.uid() and (tg_op = 'INSERT' or old.user_id = teamwork.uid()))) then
  raise exception '본인 개인 목표만 작성·수정할 수 있습니다';
 end if;
 if tg_op='UPDATE' and new.created_by is distinct from old.created_by then raise exception '작성자 변경 불가';end if;
 if jsonb_typeof(new.rows) is distinct from 'array' or jsonb_array_length(new.rows) <> 5 then raise exception '1세트는 개인 목표 5개 행입니다';end if;
 for item in select value from jsonb_array_elements(new.rows) loop
  if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'scores') is distinct from 'object' then raise exception '잘못된 개인 목표 행';end if;
  active:=false;
  foreach field in array array['business_goal_id','strategy_id','personal_goal','weight','method','indicator','target_date','remarks'] loop
   if coalesce(length(trim(item->>field)),0)>0 then active:=true;end if;
  end loop;
  for score in select value from jsonb_each(item->'scores') loop
   if jsonb_typeof(score)<>'string' or length(score#>>'{}')>1000 then raise exception '평가 기준 형식 오류';end if;
   if length(trim(score#>>'{}'))>0 then active:=true;end if;
  end loop;
  if not active then continue;end if;
  if coalesce(trim(item->>'strategy_id'),'')<>'' then goal_year:=null;
   select g.year into goal_year from teamwork.team_goal_strategies s join teamwork.team_goals g on g.id=s.goal_id where s.id=(item->>'strategy_id')::uuid;
   if goal_year is null or goal_year<>new.year then raise exception '해당 연도의 실행 계획 선택 필요';end if;
  end if;
  if coalesce(trim(item->>'business_goal_id'),'')<>'' then goal_year:=null;
   select b.year into goal_year from teamwork.business_goals b where b.id=(item->>'business_goal_id')::uuid;
   if goal_year is null or goal_year<>new.year then raise exception '해당 연도의 사업부 목표 선택 필요';end if;
  end if;
  foreach field in array array['personal_goal','method','indicator'] loop
   if coalesce(length(trim(item->>field)),0) not between 1 and 4000 then raise exception '개인목표·방법·평가지표 입력 필요';end if;
  end loop;
  if coalesce(item->>'target_date','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '목표일정 입력 필요';end if;
  perform (item->>'target_date')::date;
  if coalesce(length(item->>'remarks'),0)>2000 then raise exception '비고 2000자 초과';end if;
  if coalesce(item->>'weight','') !~ '^\d{1,3}$' then raise exception '업무별 비중(1~100 정수) 입력 필요';end if;
  w:=(item->>'weight')::integer;
  if w<1 or w>100 then raise exception '업무별 비중은 1~100 사이';end if;
  total:=total+w;filled:=filled+1;
 end loop;
 if filled=0 then raise exception '개인 목표 한 개 이상 입력 필요';end if;
 if total<>100 then raise exception '업무별 비중 합계는 100%%여야 합니다 (현재 %)',total||'%';end if;
 new.updated_at=clock_timestamp();return new;
end $function$;
commit;
