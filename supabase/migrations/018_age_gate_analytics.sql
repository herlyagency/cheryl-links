-- Age-gate events (sheet shown, confirmed, went back), each tied to the 18+ link tapped,
-- and an owner-only funnel for the Analytics "Age gate" card.
alter table public.analytics_events
  drop constraint if exists analytics_events_type_check,
  drop constraint if exists analytics_events_link_check;

alter table public.analytics_events
  add constraint analytics_events_type_check
    check (event_type in ('page_view','link_click','engagement','share','age_gate_view','age_gate_confirm','age_gate_back')),
  add constraint analytics_events_link_check
    check ((event_type in ('link_click','age_gate_view','age_gate_confirm','age_gate_back')) = (link_id is not null));

-- People are counted once per visitor ID. "went_back" and "left" only count people who never confirmed.
-- "opened" counts clicks on links that showed the gate in this range, including returning fans
-- who confirmed on an earlier visit and so skip the sheet.
create or replace function public.age_gate_summary(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_owner() then raise exception 'Owner access required' using errcode = '42501'; end if;
  if p_to <= p_from or p_to - p_from > interval '366 days' then raise exception 'Invalid date range'; end if;
  with
  cur as (
    select * from public.analytics_events e where e.timestamp >= p_from and e.timestamp < p_to
  ),
  people as (
    select visitor,
      bool_or(event_type = 'age_gate_view') as saw,
      bool_or(event_type = 'age_gate_confirm') as confirmed,
      bool_or(event_type = 'age_gate_back') as went_back
    from cur where event_type like 'age_gate_%' group by visitor
  ),
  gated as (select distinct link_id from cur where event_type like 'age_gate_%')
  select jsonb_build_object(
    'saw', count(*) filter (where saw),
    'confirmed', count(*) filter (where saw and confirmed),
    'went_back', count(*) filter (where saw and went_back and not confirmed),
    'opened', (select count(distinct c.visitor) from cur c
        where c.event_type = 'link_click' and c.link_id in (select link_id from gated))
  ) into result from people;
  return result;
end $$;
revoke all on function public.age_gate_summary(timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.age_gate_summary(timestamptz, timestamptz) to authenticated;
