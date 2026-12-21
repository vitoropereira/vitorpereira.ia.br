-- Fase 2 do Dados financeiros: Previsões ("quanto posso gastar").
--
-- O casa_app, que na 0005 só lia, passa a gravar em quatro lugares e em
-- colunas contadas:
--   recorrencia  insert/update das colunas do formulário "Lançar previsão";
--                sem delete (remover = ativa false), sem contrato_id (fase 4)
--   parametro    update só do valor, e só da chave guardar_por_mes (RLS)
--   conta_saldo  insert/update do saldo, só com fonte 'manual' (RLS)
--   evento       insert da trilha; nunca update nem delete
-- Nada além disso: lançamento, fatura, override, insight, alerta, previsto,
-- conciliação, orçamento e contrato continuam só leitura. A escrita parte de
-- Server Action com requireAdmin("casa"), e o ator da trilha vem da sessão.
--
-- Sem função nova: nada de execute para revogar. Idempotente (create or
-- replace, drop policy if exists, revoke antes do grant).

-- ---------------------------------------------------------------------------
-- Permissões do casa_app (colunas contadas; o resto do grant de select da 0005)

revoke insert, update, delete on casa_fin.recorrencia, casa_fin.parametro,
  casa_fin.conta_saldo, casa_fin.evento from casa_app;

grant insert (tipo, descricao, valor, dia_do_mes, intervalo_meses, inicio, fim, certeza, categoria_id)
  on casa_fin.recorrencia to casa_app;
grant update (descricao, valor, dia_do_mes, intervalo_meses, inicio, fim, certeza, categoria_id, ativa)
  on casa_fin.recorrencia to casa_app;
grant update (valor, atualizado_em) on casa_fin.parametro to casa_app;
grant insert (conta_id, data, saldo, fonte) on casa_fin.conta_saldo to casa_app;
grant update (saldo) on casa_fin.conta_saldo to casa_app;
grant insert (tabela, registro_id, acao, ator_email, antes, depois) on casa_fin.evento to casa_app;

-- Policies de escrita (a de select de cada tabela já existe desde a 0005).
-- Drop + create, não `if not exists`: reaplicar a 0006 sempre restaura a regra.

-- previsão nasce ativa e fora de contrato
drop policy if exists recorrencia_app_insert on casa_fin.recorrencia;
create policy recorrencia_app_insert on casa_fin.recorrencia for insert to casa_app
  with check (contrato_id is null and ativa);

-- recorrência ligada a contrato (fase 4) não é do formulário
drop policy if exists recorrencia_app_update on casa_fin.recorrencia;
create policy recorrencia_app_update on casa_fin.recorrencia for update to casa_app
  using (contrato_id is null) with check (contrato_id is null);

-- horizonte, reserva mínima e tolerâncias seguem só do casa_etl
drop policy if exists parametro_app_update on casa_fin.parametro;
create policy parametro_app_update on casa_fin.parametro for update to casa_app
  using (chave = 'guardar_por_mes') with check (chave = 'guardar_por_mes');

-- saldo de extrato vem da carga; o formulário só grava o manual
drop policy if exists conta_saldo_app_insert on casa_fin.conta_saldo;
create policy conta_saldo_app_insert on casa_fin.conta_saldo for insert to casa_app
  with check (fonte = 'manual');

drop policy if exists conta_saldo_app_update on casa_fin.conta_saldo;
create policy conta_saldo_app_update on casa_fin.conta_saldo for update to casa_app
  using (fonte = 'manual') with check (fonte = 'manual');

drop policy if exists evento_app_insert on casa_fin.evento;
create policy evento_app_insert on casa_fin.evento for insert to casa_app
  with check (true);

-- ---------------------------------------------------------------------------
-- Parcelas de cartão já contratadas, projetadas a partir da última fatura com
-- itens de cada conta de cartão. Mesma regra do projecao() do fichas_core.py
-- do Domus:
--   * parcelas distintas do mesmo contrato no ciclo = antecipação: vale a maior;
--   * a mesma parcela repetida = contratos gêmeos: conta n vezes;
--   * contrato com valor igual a um "CRED PARC LOJ" (estorno do lojista) sai.
-- `competencia` é o mês de consumo em que a parcela cai (como o resto da tela).
create or replace view casa_fin.v_parcela_projetada with (security_invoker = true) as
with ultima as (
  select distinct on (cartao_conta_id) id, cartao_conta_id, competencia
    from casa_fin.fatura
   where granularidade = 'itens'
   order by cartao_conta_id, competencia desc
),
estorno as (
  select i.fatura_id, -i.valor as valor
    from casa_fin.fatura_item i join ultima u on u.id = i.fatura_id
   where i.valor < 0 and i.descricao like '%CRED PARC LOJ%'
),
contrato as (
  select u.cartao_conta_id, u.competencia, i.descricao, i.parcela_total, i.valor,
         max(i.parcela_atual) as maior
    from casa_fin.fatura_item i join ultima u on u.id = i.fatura_id
   where i.parcela_atual is not null and i.valor > 0
     and not exists (select 1 from estorno e
                      where e.fatura_id = i.fatura_id and e.valor = i.valor)
   group by u.id, u.cartao_conta_id, u.competencia, i.descricao, i.parcela_total, i.valor
),
gemeos as (
  select c.*,
         (select count(*) from casa_fin.fatura_item i
            join ultima u on u.id = i.fatura_id and u.cartao_conta_id = c.cartao_conta_id
           where i.descricao = c.descricao and i.parcela_total = c.parcela_total
             and i.valor = c.valor and i.parcela_atual = c.maior) as n
    from contrato c
   where c.parcela_total > c.maior
)
select g.cartao_conta_id,
       (g.competencia + make_interval(months => j))::date as competencia,
       sum(g.valor * g.n) as valor,
       count(*) as contratos
  from gemeos g
  cross join lateral generate_series(1, g.parcela_total - g.maior) as j
 group by 1, 2;

-- Gasto de costume: média do consumo variável (itens positivos sem parcela)
-- dos 3 últimos meses com fatura detalhada.
create or replace view casa_fin.v_gasto_costume with (security_invoker = true) as
with mes as (
  select f.competencia, sum(i.valor) as variavel
    from casa_fin.fatura f
    join casa_fin.fatura_item i on i.fatura_id = f.id
   where f.granularidade = 'itens' and i.valor > 0 and i.parcela_atual is null
   group by f.competencia
   order by f.competencia desc
   limit 3
)
select round(avg(variavel), 2) as costume, count(*)::int as meses,
       min(competencia) as de, max(competencia) as ate
  from mes;

-- Recorrências ativas abertas mês a mês no horizonte: do mês seguinte ao
-- último com fatura, por `horizonte_meses`.
create or replace view casa_fin.v_previsao_mes with (security_invoker = true) as
with base as (
  select (date_trunc('month', max(competencia)) + interval '1 month')::date as inicio,
         coalesce((select (valor #>> '{}')::int from casa_fin.parametro
                    where chave = 'horizonte_meses'), 6) as meses
    from casa_fin.fatura
),
mes as (
  select (b.inicio + make_interval(months => k))::date as competencia
    from base b cross join generate_series(0, b.meses - 1) as k
)
select m.competencia, r.id as recorrencia_id, r.tipo, r.descricao, r.valor, r.certeza
  from mes m
  join casa_fin.recorrencia r
    on r.ativa
   and m.competencia >= date_trunc('month', r.inicio)::date
   and (r.fim is null or m.competencia <= date_trunc('month', r.fim)::date)
   and ((extract(year from m.competencia) - extract(year from r.inicio)) * 12
        + extract(month from m.competencia) - extract(month from r.inicio))::int
       % r.intervalo_meses = 0;

-- Quanto posso gastar, mês a mês: receita − contas − parcelas − guardar.
-- `livre_sem_incerta` tira a receita não confirmada (alerta "depende de
-- receita não confirmada").
create or replace view casa_fin.v_projecao_caixa with (security_invoker = true) as
with base as (
  select (date_trunc('month', max(competencia)) + interval '1 month')::date as inicio,
         coalesce((select (valor #>> '{}')::int from casa_fin.parametro
                    where chave = 'horizonte_meses'), 6) as meses
    from casa_fin.fatura
),
mes as (
  select (b.inicio + make_interval(months => k))::date as competencia
    from base b cross join generate_series(0, b.meses - 1) as k
),
guardar as (
  select coalesce((select (valor #>> '{}')::numeric from casa_fin.parametro
                    where chave = 'guardar_por_mes'), 0) as valor
),
p as (
  select m.competencia,
         coalesce(sum(v.valor) filter (where v.tipo = 'receita'), 0) as receita,
         coalesce(sum(v.valor) filter (where v.tipo = 'receita' and v.certeza <> 'confirmada'), 0)
           as receita_nao_confirmada,
         coalesce(sum(v.valor) filter (where v.tipo = 'despesa'), 0) as contas
    from mes m left join casa_fin.v_previsao_mes v using (competencia)
   group by m.competencia
)
select p.competencia, p.receita, p.receita_nao_confirmada, p.contas,
       coalesce(pp.parcelas, 0) as parcelas, g.valor as guardar,
       p.receita - p.contas - coalesce(pp.parcelas, 0) - g.valor as livre,
       p.receita - p.receita_nao_confirmada - p.contas - coalesce(pp.parcelas, 0) - g.valor
         as livre_sem_incerta
  from p
  cross join guardar g
  left join (select competencia, sum(valor) as parcelas
               from casa_fin.v_parcela_projetada group by competencia) pp using (competencia)
 order by p.competencia;

-- As views novas: leitura para os dois papéis; nada para os outros.
grant select on casa_fin.v_parcela_projetada, casa_fin.v_gasto_costume,
  casa_fin.v_previsao_mes, casa_fin.v_projecao_caixa to casa_app, casa_etl;
revoke all on casa_fin.v_parcela_projetada, casa_fin.v_gasto_costume,
  casa_fin.v_previsao_mes, casa_fin.v_projecao_caixa from public, anon, authenticated;
