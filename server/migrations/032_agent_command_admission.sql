-- Admit ready agents with one row update. The locked fallback distinguishes
-- missing gates from refusals and checks human expiry only after any lock wait.
create or replace function oya_browser.control_begin(session_id text, actor text, caller_instance text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  admitted_fence bigint;
  gate oya_browser.control_gates%rowtype;
begin
  if actor is null then
    update oya_browser.control_gates
       set in_flight = in_flight + 1
     where id = session_id and state = 'ready' and mode = 'agent'
       and (owner is null or owner = caller_instance)
    returning fence into admitted_fence;
    if found then return admitted_fence; end if;
  end if;

  -- A concurrent takeover or return may have changed the gate while we waited.
  select * into gate from oya_browser.control_gates where id = session_id for update;
  if not found then return null; end if;
  if (gate.owner is not null and gate.owner is distinct from caller_instance)
     or gate.state <> 'ready'
     or not coalesce(
       (gate.mode = 'agent' and actor is null) or
       (gate.mode = 'human' and gate.holder = actor
        and gate.expires_at > extract(epoch from clock_timestamp()) * 1000),
       false
     ) then
    raise exception 'control_paused';
  end if;
  update oya_browser.control_gates set in_flight = in_flight + 1 where id = session_id;
  return gate.fence;
end $$;

revoke all on function oya_browser.control_begin(text, text, text) from public, anon, authenticated;
grant execute on function oya_browser.control_begin(text, text, text) to service_role;
