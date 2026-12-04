-- Controle financeiro (notas fiscais, imposto e parcelas do acordo) do /admin.
--
-- Tabelas prefixadas `vitor_fin_` no Supabase PESSOAL do Vitor, compartilhado
-- com outras apps. Migration ADITIVA: não toca em nenhuma tabela existente.
--
-- Segurança (mesma disciplina da 0002):
--   * RLS habilitado nas três + REVOKE de anon/authenticated.
--   * Um papel de login próprio, `financas_app`, sem senha aqui (o Vitor roda
--     `alter role ... password` ao aplicar):
--       - notas e parcelas: SELECT/INSERT/UPDATE. SEM DELETE (cancela-se, não apaga).
--       - eventos (trilha): SELECT/INSERT. SEM UPDATE e SEM DELETE: a trilha é
--         append-only, nem o próprio app reescreve o histórico.
--   * Acesso por GRANT + policy por papel, não BYPASSRLS.
--
-- Nenhum dado real mora aqui: a importação das NFs e parcelas é feita à parte.
-- Idempotente: rodar de novo não quebra nem duplica.

create table if not exists public.vitor_fin_notas (
  id uuid primary key default gen_random_uuid(),
  numero text not null,
  data_emissao date not null,
  valor numeric(14, 2) not null check (valor > 0),
  aliquota numeric(5, 4) not null default 0.07 check (aliquota >= 0 and aliquota <= 1),
  -- Valor efetivamente pago do imposto (pode diferir do calculado). Status PAGO
  -- = imposto_pago não nulo; imposto_pago_em é a data, e os dois andam juntos.
  imposto_pago numeric(14, 2) check (imposto_pago > 0),
  imposto_pago_em date,
  cancelada_em timestamptz,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (numero, data_emissao),
  check ((imposto_pago is null) = (imposto_pago_em is null))
);
create index if not exists vitor_fin_notas_emissao_idx
  on public.vitor_fin_notas (data_emissao desc);

create table if not exists public.vitor_fin_parcelas (
  id uuid primary key default gen_random_uuid(),
  numero int not null unique check (numero > 0),
  valor numeric(14, 2) not null check (valor > 0),
  -- `valor` é o previsto. O pago real varia (parcial, quitada com imposto de NF,
  -- adiantamento): status PAGA = valor_pago não nulo, e o total pago soma ele.
  vencimento date not null,
  valor_pago numeric(14, 2) check (valor_pago > 0),
  paga_em date,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((valor_pago is null) = (paga_em is null))
);
create index if not exists vitor_fin_parcelas_vencimento_idx
  on public.vitor_fin_parcelas (vencimento);

-- Trilha: quem fez o quê, com o registro antes e depois. `ator_email` vem da
-- sessão no servidor, nunca do form.
create table if not exists public.vitor_fin_eventos (
  id uuid primary key default gen_random_uuid(),
  entidade text not null check (entidade in ('nota', 'parcela')),
  entidade_id uuid not null,
  acao text not null check (acao in ('criar', 'editar', 'pagar_imposto', 'cancelar', 'pagar_parcela')),
  ator_email text not null,
  antes jsonb,
  depois jsonb,
  created_at timestamptz not null default now()
);
create index if not exists vitor_fin_eventos_created_idx
  on public.vitor_fin_eventos (created_at desc);

-- O default de `updated_at` só vale no INSERT.
create or replace function public.vitor_fin_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists vitor_fin_notas_touch_updated_at on public.vitor_fin_notas;
create trigger vitor_fin_notas_touch_updated_at
  before update on public.vitor_fin_notas
  for each row execute function public.vitor_fin_touch_updated_at();
drop trigger if exists vitor_fin_parcelas_touch_updated_at on public.vitor_fin_parcelas;
create trigger vitor_fin_parcelas_touch_updated_at
  before update on public.vitor_fin_parcelas
  for each row execute function public.vitor_fin_touch_updated_at();

alter table public.vitor_fin_notas enable row level security;
alter table public.vitor_fin_parcelas enable row level security;
alter table public.vitor_fin_eventos enable row level security;

revoke all on public.vitor_fin_notas from anon, authenticated;
revoke all on public.vitor_fin_parcelas from anon, authenticated;
revoke all on public.vitor_fin_eventos from anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'financas_app') then
    create role financas_app login noinherit;
  end if;
end
$$;

grant usage on schema public to financas_app;

grant select, insert, update on
  public.vitor_fin_notas,
  public.vitor_fin_parcelas
to financas_app;

grant select, insert on public.vitor_fin_eventos to financas_app;

-- Policies por papel. Em eventos só há policy de select e insert: sem policy
-- de update/delete, a RLS também nega, além do GRANT.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'vitor_fin_notas' and policyname = 'vitor_fin_notas_app') then
    create policy vitor_fin_notas_app on public.vitor_fin_notas
      for all to financas_app using (true) with check (true);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'vitor_fin_parcelas' and policyname = 'vitor_fin_parcelas_app') then
    create policy vitor_fin_parcelas_app on public.vitor_fin_parcelas
      for all to financas_app using (true) with check (true);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'vitor_fin_eventos' and policyname = 'vitor_fin_eventos_select') then
    create policy vitor_fin_eventos_select on public.vitor_fin_eventos
      for select to financas_app using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public'
      and tablename = 'vitor_fin_eventos' and policyname = 'vitor_fin_eventos_insert') then
    create policy vitor_fin_eventos_insert on public.vitor_fin_eventos
      for insert to financas_app with check (true);
  end if;
end
$$;
