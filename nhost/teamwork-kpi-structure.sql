-- 팀워크 · KPI 입력 구조 변경 (2026-12)
-- 1) 사업부 목표를 별도 테이블(business_goals)로 분리 저장, 팀 목표는 business_goal_id로 선택 연결(선택 사항)
-- 2) 개인 목표: 실행 계획(팀 목표)·사업부 목표 선택은 선택 사항, 업무별 비중(weight, 1~100 정수) 합계 100% 검증
-- 적용: Nhost 대시보드 > Database > SQL Console에서 한 번 실행. 여러 번 실행해도 안전합니다. 기존 데이터는 지우지 않습니다.
begin;
create table if not exists teamwork.business_goals(
 id uuid primary key default gen_random_uuid(),
 year integer not null check(year between 2000 and 2100),
 category text not null check(category in ('닥터빌','팜빌','공통')),
 business_goal text not null check(length(trim(business_goal)) between 1 and 3000),
 created_by uuid references teamwork.members(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
drop trigger if exists touch_business_goal on teamwork.business_goals;
create trigger touch_business_goal before update on teamwork.business_goals for each row execute function teamwork.touch_team_goal();
alter table teamwork.business_goals enable row level security;
grant select,insert,update on teamwork.business_goals to teamwork_user;
drop policy if exists business_goals_read on teamwork.business_goals;
create policy business_goals_read on teamwork.business_goals for select using(teamwork.is_member());
drop policy if exists business_goals_add on teamwork.business_goals;
create policy business_goals_add on teamwork.business_goals for insert with check(teamwork.kpi_can_manage() and created_by=teamwork.uid());
drop policy if exists business_goals_edit on teamwork.business_goals;
create policy business_goals_edit on teamwork.business_goals for update using(teamwork.kpi_can_manage()) with check(teamwork.kpi_can_manage());

-- 팀 목표: 사업부 목표 연결 열 추가, 사업부 목표 텍스트는 선택(예전 값 호환용으로 유지)
alter table teamwork.team_goals add column if not exists business_goal_id uuid references teamwork.business_goals(id);
alter table teamwork.team_goals drop constraint if exists team_goals_business_goal_check;
alter table teamwork.team_goals alter column business_goal set default '';
alter table teamwork.team_goals add constraint team_goals_business_goal_check check(length(business_goal)<=3000);

-- 기존 팀 목표에 함께 입력돼 있던 사업부 목표를 business_goals로 옮기고 연결
insert into teamwork.business_goals(year,category,business_goal,created_by)
select distinct on (g.year,g.category,trim(g.business_goal)) g.year,g.category,trim(g.business_goal),g.created_by
from teamwork.team_goals g
where trim(g.business_goal)<>'' and g.business_goal_id is null
 and not exists(select 1 from teamwork.business_goals b where b.year=g.year and b.category=g.category and b.business_goal=trim(g.business_goal))
order by g.year,g.category,trim(g.business_goal),g.created_at;
update teamwork.team_goals g set business_goal_id=b.id
from teamwork.business_goals b
where g.business_goal_id is null and b.year=g.year and b.category=g.category and b.business_goal=trim(g.business_goal);

-- 개인 목표 검증: 실행 계획·사업부 목표는 선택(고르면 같은 연도), 업무별 비중 1~100 정수, 입력된 행 합계 100
create or replace function teamwork.validate_personal_goals() returns trigger language plpgsql set search_path to '' as $$
declare item jsonb;active boolean;filled integer:=0;goal_year integer;score jsonb;field text;w integer;total integer:=0;
begin
 if not teamwork.kpi_can_manage() then raise exception '관리자/책임자만 KPI 입력·수정 가능';end if;
 if tg_op='UPDATE' and new.created_by is distinct from old.created_by then raise exception '작성자 변경 불가';end if;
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
  if coalesce(trim(item->>'strategy_id'),'')<>'' then
   goal_year:=null;
   select g.year into goal_year from teamwork.team_goal_strategies s join teamwork.team_goals g on g.id=s.goal_id where s.id=(item->>'strategy_id')::uuid;
   if goal_year is null or goal_year<>new.year then raise exception '해당 연도의 실행 계획 선택 필요';end if;
  end if;
  if coalesce(trim(item->>'business_goal_id'),'')<>'' then
   goal_year:=null;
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
end $$;
commit;
