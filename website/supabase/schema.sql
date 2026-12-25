-- Run once in the Supabase SQL editor. Safe to run again.
-- Browsers never read these tables: row security is on and there are no
-- policies, so only the site's functions, which hold the secret key, can.

create table if not exists public.people (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null
);
create table if not exists public.entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  student_until timestamptz,
  subscription_id text,
  subscription_created timestamptz,
  subscription_status text,
  customer_id text,
  period text check (period in ('month', 'year')),
  paid_until timestamptz,
  ending boolean not null default false,
  updated_at timestamptz not null default now()
);
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  code text unique,
  secret_hash text not null,
  name text not null default 'Windows PC',
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  seen_at timestamptz
);
create index if not exists devices_user on public.devices (user_id);

alter table public.people enable row level security;
alter table public.entitlements enable row level security;
alter table public.devices enable row level security;
revoke all on public.people, public.entitlements, public.devices from anon, authenticated;
grant select, insert, update, delete on public.people, public.entitlements, public.devices to service_role;

-- Keep a copy of each address, so a licence can say whose it is.
create or replace function public.remember_person() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.people (id, email) values (new.id, coalesce(new.email, ''))
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;
revoke execute on function public.remember_person() from public, anon, authenticated;
drop trigger if exists remember_person on auth.users;
create trigger remember_person after insert or update of email on auth.users
  for each row execute function public.remember_person();
insert into public.people (id, email) select id, coalesce(email, '') from auth.users on conflict (id) do nothing;
