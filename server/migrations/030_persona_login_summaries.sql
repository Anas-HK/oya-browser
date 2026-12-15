-- What each persona's login state holds: how many cookies, which sites, when it
-- last changed. The server keeps these in memory for every persona, so a list
-- of personas never has to open their login state (persona_logins), which is
-- now read one persona at a time, when a browser needs it.
--
-- Sealed by the server like the login state itself: the sites a persona is
-- signed in to are not held in the clear.

create table if not exists oya_browser.persona_login_summaries (
  id text primary key,              -- persona id
  value text not null,
  updated_at timestamptz not null default now()
);

grant all on oya_browser.persona_login_summaries to service_role;

-- Server-written only; no client policy, as with persona_logins.
alter table oya_browser.persona_login_summaries enable row level security;
