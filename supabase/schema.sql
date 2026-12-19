-- ReceiptFlow database schema (Supabase / Postgres)
-- Run once in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- ---------- Tables ----------
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My business',
  owner_name text not null default '',
  currency text not null default 'KES',
  fiscal_start text not null default 'January',
  plan text not null default 'free' check (plan in ('free', 'pro', 'business')),
  plan_status text not null default 'active',
  paddle_customer_id text,
  paddle_subscription_id text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  email text not null,
  name text not null default '',
  role text not null default 'Accountant' check (role in ('Owner', 'Admin', 'Accountant', 'Staff (upload only)')),
  status text not null default 'Invited' check (status in ('Active', 'Invited')),
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create table if not exists public.categories (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  primary key (workspace_id, name)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  date date not null,
  vendor text not null,
  description text not null default '',
  category text not null default 'Other',
  method text not null default 'M-Pesa',
  amount numeric(14, 2) not null check (amount >= 0),
  type text not null check (type in ('income', 'expense')),
  status text not null default 'Needs review' check (status in ('Needs review', 'Verified', 'Matched')),
  reference text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  kind text not null default 'Receipt' check (kind in ('Receipt', 'Invoice')),
  date date not null,
  vendor text not null default '',
  amount numeric(14, 2) not null default 0,
  txn_id uuid references public.transactions (id) on delete set null,
  file_path text,
  file_type text,
  created_at timestamptz not null default now()
);

create table if not exists public.imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source text not null,
  file text not null,
  rows integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.rejected_matches (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  txn_id uuid not null references public.transactions (id) on delete cascade,
  primary key (document_id, txn_id)
);

-- One row per AI receipt read, used for plan limits and cost tracking.
create table if not exists public.ai_reads (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);

create index if not exists transactions_ws_date on public.transactions (workspace_id, date desc);
create index if not exists documents_ws on public.documents (workspace_id);
create index if not exists members_user on public.members (user_id);
create index if not exists members_email on public.members (lower(email));
create index if not exists ai_reads_ws_month on public.ai_reads (workspace_id, created_at);

-- ---------- Helpers ----------
create or replace function public.is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m where m.workspace_id = ws and m.user_id = auth.uid() and m.status = 'Active');
$$;

create or replace function public.is_admin(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m where m.workspace_id = ws and m.user_id = auth.uid()
                 and m.status = 'Active' and m.role in ('Owner', 'Admin'));
$$;

-- Called by the app after sign-in. Accepts pending invites for this email,
-- or creates a new workspace with the default categories. Returns the workspace id.
create or replace function public.ensure_workspace(p_name text default null, p_owner text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  uemail text := lower(coalesce(auth.jwt() ->> 'email', ''));
  ws uuid;
begin
  if uid is null then raise exception 'Not signed in'; end if;

  update members set user_id = uid, status = 'Active'
   where lower(email) = uemail and user_id is null;

  select workspace_id into ws from members
   where user_id = uid and status = 'Active'
   order by (role = 'Owner') desc, created_at limit 1;
  if ws is not null then return ws; end if;

  insert into workspaces (name, owner_name, created_by)
  values (coalesce(nullif(p_name, ''), 'My business'), coalesce(p_owner, ''), uid)
  returning id into ws;

  insert into members (workspace_id, user_id, email, name, role, status)
  values (ws, uid, uemail, coalesce(p_owner, ''), 'Owner', 'Active');

  insert into categories (workspace_id, name)
  select ws, unnest(array['Inventory & stock', 'Fuel', 'Transport', 'Rent', 'Utilities', 'Salaries',
                          'Marketing', 'Office expenses', 'Maintenance', 'Other']);
  return ws;
end;
$$;

-- ---------- Row level security ----------
alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.documents enable row level security;
alter table public.imports enable row level security;
alter table public.rejected_matches enable row level security;
alter table public.ai_reads enable row level security;

-- API access: signed-in users only (row level security below decides which rows).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.members, public.categories, public.transactions,
  public.documents, public.imports, public.rejected_matches to authenticated;
grant select on public.workspaces, public.ai_reads to authenticated;
grant execute on function public.is_member(uuid), public.is_admin(uuid), public.ensure_workspace(text, text) to authenticated;
revoke execute on function public.ensure_workspace(text, text) from anon, public;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Workspaces: members read; admins edit name/currency (plan fields are changed only by the Paddle webhook).
drop policy if exists ws_select on public.workspaces;
create policy ws_select on public.workspaces for select using (public.is_member(id));
drop policy if exists ws_update on public.workspaces;
create policy ws_update on public.workspaces for update using (public.is_admin(id)) with check (public.is_admin(id));
grant update (name, owner_name, currency, fiscal_start) on public.workspaces to authenticated;

-- Members: members read; admins invite/remove (never the owner row).
drop policy if exists mem_select on public.members;
create policy mem_select on public.members for select using (public.is_member(workspace_id));
drop policy if exists mem_insert on public.members;
create policy mem_insert on public.members for insert
  with check (public.is_admin(workspace_id) and role <> 'Owner' and status = 'Invited' and user_id is null);
drop policy if exists mem_delete on public.members;
create policy mem_delete on public.members for delete using (public.is_admin(workspace_id) and role <> 'Owner');

-- Workspace data: any active member can read and write.
do $$
declare t text;
begin
  foreach t in array array['categories', 'transactions', 'documents', 'imports', 'rejected_matches'] loop
    execute format('drop policy if exists %1$s_all on public.%1$s', t);
    execute format('create policy %1$s_all on public.%1$s for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id))', t);
  end loop;
end $$;

drop policy if exists ai_select on public.ai_reads;
create policy ai_select on public.ai_reads for select using (public.is_member(workspace_id));

-- ---------- File storage ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 10485760)
on conflict (id) do nothing;

-- Files live at <workspace_id>/<file name>
drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select
  using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists docs_write on storage.objects;
create policy docs_write on storage.objects for insert
  with check (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists docs_delete on storage.objects;
create policy docs_delete on storage.objects for delete
  using (bucket_id = 'documents' and public.is_member(((storage.foldername(name))[1])::uuid));
