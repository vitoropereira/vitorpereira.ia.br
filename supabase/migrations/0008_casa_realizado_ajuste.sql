-- Correção à mão do Realizado no Orçamento do mês.
--
-- O valor do extrato/fatura nunca muda: a correção mora numa tabela à parte e
-- a tela mostra a correção no lugar do valor da carga, com o original ao lado.
-- "Voltar ao original" = ativo false (sem delete). As sugestões dos meses
-- seguintes continuam saindo da carga, não da correção.
--
-- Sem função nova. Idempotente (if not exists, drop policy if exists, revoke
-- antes do grant). Aplicar ANTES do deploy: a tela lê esta tabela.

create table if not exists casa_fin.realizado_ajuste (
  id uuid primary key default gen_random_uuid(),
  competencia date not null check (extract(day from competencia) = 1),
  grupo text not null check (grupo in ('entrada', 'fixa', 'variavel')),
  categoria_id uuid references casa_fin.categoria (id),   -- null = a linha "sem categoria"
  valor numeric(14, 2) not null check (valor >= 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create unique index if not exists realizado_ajuste_uq on casa_fin.realizado_ajuste
  (competencia, grupo, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid));

alter table casa_fin.realizado_ajuste enable row level security;
alter table casa_fin.realizado_ajuste force row level security;

revoke all on casa_fin.realizado_ajuste from public, anon, authenticated, casa_app;
grant select on casa_fin.realizado_ajuste to casa_app;
grant insert (competencia, grupo, categoria_id, valor) on casa_fin.realizado_ajuste to casa_app;
grant update (valor, ativo) on casa_fin.realizado_ajuste to casa_app;
grant select, insert, update, delete on casa_fin.realizado_ajuste to casa_etl;

drop policy if exists realizado_ajuste_app_select on casa_fin.realizado_ajuste;
create policy realizado_ajuste_app_select on casa_fin.realizado_ajuste
  for select to casa_app using (true);
drop policy if exists realizado_ajuste_app_insert on casa_fin.realizado_ajuste;
create policy realizado_ajuste_app_insert on casa_fin.realizado_ajuste
  for insert to casa_app with check (true);
drop policy if exists realizado_ajuste_app_update on casa_fin.realizado_ajuste;
create policy realizado_ajuste_app_update on casa_fin.realizado_ajuste
  for update to casa_app using (true) with check (true);
drop policy if exists realizado_ajuste_etl_all on casa_fin.realizado_ajuste;
create policy realizado_ajuste_etl_all on casa_fin.realizado_ajuste
  for all to casa_etl using (true) with check (true);
