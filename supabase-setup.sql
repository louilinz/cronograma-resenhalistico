-- ==========================================================================
-- CRONOGRAMA RESENHALÍSTICO — SUPABASE GOOGLE AUTH + SALAS PRIVADAS (RLS)
-- Já aplicado automaticamente no projeto dabpxgzhfjolmdzzmidr (louilinz's Project)
-- ==========================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.cronograma_salas (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(trim(name)) between 1 and 100),
    owner_id uuid not null references auth.users(id) on delete cascade,
    invite_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
    payload jsonb not null default '{}'::jsonb check (pg_column_size(payload) <= 2097152),
    updated_by text,
    updated_at timestamptz not null default now(),
    created_at timestamptz not null default now()
);

create index if not exists cronograma_salas_owner_id_idx on public.cronograma_salas (owner_id);

create table if not exists public.cronograma_membros (
    sala_id uuid not null references public.cronograma_salas(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    user_email text,
    user_name text,
    role text not null default 'editor' check (role in ('owner', 'editor')),
    joined_at timestamptz not null default now(),
    primary key (sala_id, user_id)
);

create index if not exists cronograma_membros_user_id_idx on public.cronograma_membros (user_id);

-- Zero acesso anônimo: somente usuários autenticados via Google/Supabase Auth
revoke all on table public.cronograma_salas from public, anon;
revoke all on table public.cronograma_membros from public, anon;

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.cronograma_salas to authenticated;
grant select, delete on table public.cronograma_membros to authenticated;

alter table public.cronograma_salas enable row level security;
alter table public.cronograma_membros enable row level security;
