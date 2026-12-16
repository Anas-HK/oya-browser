-- Keep each read on its own index path. A CASE over both the predicate and the sort
-- made even an empty delivery poll scan the whole event history on the command database.
create or replace function oya_browser.control_read_events(
  target_project text, after_seq bigint, lim integer, latest boolean, seqs jsonb
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  ids bigint[];
  result jsonb;
begin
  if seqs is not null then
    -- The service delivers one batch across projects. As with IN, duplicates and
    -- missing IDs add no rows, and project pagination never limits this batch.
    ids := array(select value::bigint from jsonb_array_elements_text(seqs));
    if cardinality(ids) = 0 then return '[]'::jsonb; end if;
    select jsonb_agg(to_jsonb(e) order by e.id) into result from (
      select seq as id, project, type, session_id as "sessionId", at, detail
      from oya_browser.control_events where seq = any(ids)
    ) e;
  elsif latest then
    -- Take the newest page via a backward index scan, then return it chronologically.
    select jsonb_agg(to_jsonb(e) order by e.id) into result from (
      select seq as id, project, type, session_id as "sessionId", at, detail
      from oya_browser.control_events
      where project = target_project and seq > coalesce(after_seq, 0)
      order by seq desc limit lim
    ) e;
  else
    select jsonb_agg(to_jsonb(e) order by e.id) into result from (
      select seq as id, project, type, session_id as "sessionId", at, detail
      from oya_browser.control_events
      where project = target_project and seq > coalesce(after_seq, 0)
      order by seq limit lim
    ) e;
  end if;
  return coalesce(result, '[]'::jsonb);
end $$;

revoke all on function oya_browser.control_read_events(text, bigint, integer, boolean, jsonb) from public, anon, authenticated;
grant execute on function oya_browser.control_read_events(text, bigint, integer, boolean, jsonb) to service_role;
