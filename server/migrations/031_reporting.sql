-- Separate reporting identities. Neither table references anonymous license reports.
create table if not exists oya_browser.desktop_reporting (
  id text primary key,
  last_day text not null default '',
  stopped_at timestamptz,
  stopped_by text,
  reason text
);
create table if not exists oya_browser.registered_servers (
  id text primary key,
  user_id uuid not null,
  name text not null,
  digest text unique not null,
  created_at timestamptz not null,
  last_seen timestamptz,
  browsers integer,
  version text,
  revoked_at timestamptz
);
create index if not exists registered_servers_operator on oya_browser.registered_servers(user_id,created_at);
alter table oya_browser.desktop_reporting enable row level security;
alter table oya_browser.registered_servers enable row level security;
-- Plain PostgreSQL skips account tables. Only the hosted receiver admits registrations.
do $$
begin
  if to_regclass('oya_browser.profiles') is not null and not exists (
    select 1 from pg_constraint where conrelid = 'oya_browser.registered_servers'::regclass
      and conname = 'registered_servers_operator_fk'
  ) then
    alter table oya_browser.registered_servers add constraint registered_servers_operator_fk
      foreign key (user_id) references oya_browser.profiles(id) on delete cascade;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on oya_browser.desktop_reporting, oya_browser.registered_servers to service_role;
  end if;
end $$;
