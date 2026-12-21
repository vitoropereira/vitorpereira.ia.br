begin;

-- Teste de resistência da 0007_casa_orcamento. Rodar como `postgres` (SQL
-- Editor), DEPOIS de aplicar 0005, 0006 e 0007. Saída esperada: só
-- `NOTICE ok: ...`. Qualquer `ERROR` = permissão ou conta errada; o script para
-- no primeiro. Tudo termina em rollback. Dados sintéticos de 2000, nenhum real:
-- as sugestões de um mês só olham meses anteriores a ele, então os dados reais
-- (de 2026 em diante) não entram nas contas de 2000.

grant financas_app, casa_app, casa_etl, anon, authenticated to current_user;

-- Base sintética pelo casa_etl, de 2000-01 a 2000-05:
--   salário      receita  5000 todo mês                  → entrada confirmada
--   bico         receita  1000/3000/2000/4000 (01 a 04)   → entrada incerta, média 2500
--   aluguel      despesa  2000 (2050 em 04)               → fixa, média 2012,50
--   imposto      despesa  300 de 01 a 03, acabou          → fixa em 04, fora em 05
--   mercado      fatura 300/600/900 (02 a 04) + padaria (filha) 100 no extrato de 04
--   parcela      2/3 de 50 na fatura de 04                → 50 projetado em 05
--   avulso       receita 150 sem categoria em 05          → entrada só no realizado
set local role casa_etl;
insert into casa_fin.importacao (id, fonte, ator)
  values ('00000000-0000-0000-0000-000000000001', 'domus_sqlite', 'teste-resistencia');
insert into casa_fin.pessoa (id, nome, tipo)
  values ('00000000-0000-0000-0000-0000000000a1', 'Titular teste', 'titular');
insert into casa_fin.instituicao (id, nome)
  values ('00000000-0000-0000-0000-0000000000b1', 'Banco teste');
insert into casa_fin.conta (id, instituicao_id, titular_id, tipo, apelido, codigo_origem)
  values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1',
          '00000000-0000-0000-0000-0000000000a1', 'corrente', 'CC teste', 'teste-cc');
insert into casa_fin.cartao_conta (id, instituicao_id, titular_id, apelido, codigo_origem)
  values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1',
          '00000000-0000-0000-0000-0000000000a1', 'Cartão teste', 'teste/cartao');
insert into casa_fin.categoria (id, nome, pai_id) values
  ('00000000-0000-0000-0000-0000000000f1', 'teste salário', null),
  ('00000000-0000-0000-0000-0000000000f2', 'teste bico', null),
  ('00000000-0000-0000-0000-0000000000f3', 'teste aluguel', null),
  ('00000000-0000-0000-0000-0000000000f4', 'teste imposto', null),
  ('00000000-0000-0000-0000-0000000000f5', 'teste mercado', null),
  ('00000000-0000-0000-0000-0000000000f6', 'teste padaria', '00000000-0000-0000-0000-0000000000f5');
insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, valor,
                                 categoria_id, fluxo, importacao_id)
select '00000000-0000-0000-0000-0000000000c1', 'teste-l-' || row_number() over (), m::date,
       m::date + 4, 'teste', v, ('00000000-0000-0000-0000-0000000000f' || k)::uuid,
       case when v > 0 then 'receita' else 'despesa' end, '00000000-0000-0000-0000-000000000001'
  from (values
    ('2000-01-01', 1, 5000), ('2000-02-01', 1, 5000), ('2000-03-01', 1, 5000),
    ('2000-04-01', 1, 5000), ('2000-05-01', 1, 5000),
    ('2000-01-01', 2, 1000), ('2000-02-01', 2, 3000), ('2000-03-01', 2, 2000), ('2000-04-01', 2, 4000),
    ('2000-01-01', 3, -2000), ('2000-02-01', 3, -2000), ('2000-03-01', 3, -2000),
    ('2000-04-01', 3, -2050), ('2000-05-01', 3, -2000),
    ('2000-01-01', 4, -300), ('2000-02-01', 4, -300), ('2000-03-01', 4, -300),
    ('2000-04-01', 6, -100)) as x(m, k, v);
-- entrada avulsa, sem categoria e sem previsão
insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, valor,
                                 fluxo, importacao_id)
  values ('00000000-0000-0000-0000-0000000000c1', 'teste-l-avulsa', '2000-05-01', '2000-05-09',
          'teste', 150, 'receita', '00000000-0000-0000-0000-000000000001');
insert into casa_fin.fatura (id, cartao_conta_id, competencia, vencimento, total_pagar, consumo,
                             granularidade, importacao_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, '00000000-0000-0000-0000-0000000000d1',
       m::date, m::date + 40, 1, 1, 'itens', '00000000-0000-0000-0000-000000000001'
  from (values (2, '2000-02-01'), (3, '2000-03-01'), (4, '2000-04-01')) as x(n, m);
insert into casa_fin.fatura_item (fatura_id, origem_chave, descricao, parcela_atual, parcela_total,
                                  valor, categoria_id, importacao_id)
select ('00000000-0000-0000-0000-0000000000e' || n)::uuid, 'teste-i-' || n || '-' || coalesce(pa, 0),
       'teste', pa, pt, v, '00000000-0000-0000-0000-0000000000f5', '00000000-0000-0000-0000-000000000001'
  from (values (2, null, null, 300), (3, null, null, 600), (4, null, null, 900), (4, 2, 3, 50))
       as x(n, pa, pt, v);
-- teto por faixa de essencialidade: só a carga cria; o casa_app não pode mexer
insert into casa_fin.orcamento (competencia, faixa_essencialidade, teto) values ('2000-05-01', 3, 10);
reset role;

-- 1. A conta das sugestões, sem nada editado.
set local role casa_app;
do $$
declare r record; n int;
begin
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f1';
  if r.grupo <> 'entrada' or r.previsto <> 5000 or r.certeza <> 'confirmada' or r.realizado <> 5000 then
    raise exception 'FALHA salário: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f2';
  if r.previsto <> 2500 or r.certeza <> 'incerta' or r.realizado <> 0 then
    raise exception 'FALHA bico: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f3';
  if r.grupo <> 'fixa' or r.previsto <> 2012.50 or r.realizado <> 2000 then
    raise exception 'FALHA aluguel: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-04-01' and categoria_id = '00000000-0000-0000-0000-0000000000f4';
  if r.grupo <> 'fixa' or r.previsto <> 300 or r.realizado <> 0 then
    raise exception 'FALHA imposto em 2000-04: %', row_to_json(r);
  end if;
  -- receita sem previsão aparece no realizado das entradas, com previsto 0
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and grupo = 'entrada' and categoria_id is null;
  if r.previsto <> 0 or r.realizado <> 150 then raise exception 'FALHA entrada avulsa: %', row_to_json(r); end if;
  -- o imposto acabou: some das fixas E das variáveis de 2000-05
  select count(*) into n from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f4';
  if n <> 0 then raise exception 'FALHA: imposto que acabou ainda aparece em 2000-05'; end if;
  -- mercado = (300 + 600 + 900 + padaria 100) / 3; sem fatura em 05: realizado null
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and grupo = 'variavel'
     and categoria_id = '00000000-0000-0000-0000-0000000000f5';
  if r.previsto <> 633.33 or r.editado or r.realizado is not null then
    raise exception 'FALHA mercado: %', row_to_json(r);
  end if;
  -- parcela 3/3 projetada da fatura de 04 (só o cartão sintético cai em 2000)
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and grupo = 'parcela';
  if r.previsto <> 50 or r.realizado is not null then
    raise exception 'FALHA parcela: %', row_to_json(r);
  end if;
  -- mês com fatura: realizado de variável e parcela batem com a fatura
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-04-01' and grupo = 'variavel'
     and categoria_id = '00000000-0000-0000-0000-0000000000f5';
  if r.realizado <> 1000 then raise exception 'FALHA mercado realizado 04: %', row_to_json(r); end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-04-01' and grupo = 'parcela';
  if r.realizado <> 50 then raise exception 'FALHA parcela realizada 04: %', row_to_json(r); end if;
end
$$;
reset role;
do $$ begin raise notice 'ok: entradas, fixas (inclusive a que acabou), variáveis e parcelas conferem'; end $$;

-- 2. casa_app grava o que a tela precisa: teto por categoria (insert, upsert,
-- update), valor confirmado de entrada (recorrência com categoria) e exceção.
set local role casa_app;
insert into casa_fin.orcamento (competencia, categoria_id, teto)
  values ('2000-05-01', '00000000-0000-0000-0000-0000000000f5', 650);
insert into casa_fin.orcamento (competencia, categoria_id, teto)
  values ('2000-05-01', '00000000-0000-0000-0000-0000000000f5', 680)
  on conflict (competencia, coalesce(categoria_id, '00000000-0000-0000-0000-000000000000'::uuid),
               coalesce(faixa_essencialidade, -1)) do update set teto = excluded.teto;
update casa_fin.orcamento set teto = 700
 where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f5';
insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, fim, certeza, categoria_id)
  values ('receita', 'teste bico', 3200, '2000-05-01', '2000-05-01', 'confirmada',
          '00000000-0000-0000-0000-0000000000f2'),
         ('despesa', 'teste viagem', 400, '2000-05-01', '2000-05-01', 'confirmada', null);
do $$
declare r record;
begin
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and grupo = 'variavel'
     and categoria_id = '00000000-0000-0000-0000-0000000000f5';
  if r.previsto <> 700 or r.sugerido <> 633.33 or not r.editado then
    raise exception 'FALHA teto editado: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and categoria_id = '00000000-0000-0000-0000-0000000000f2';
  if r.previsto <> 3200 or r.sugerido <> 2500 or r.certeza <> 'confirmada' or not r.editado then
    raise exception 'FALHA entrada confirmada: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-05-01' and grupo = 'excecao_saida';
  if r.previsto <> 400 or r.descricao <> 'teste viagem' then
    raise exception 'FALHA exceção: %', row_to_json(r);
  end if;
  -- a confirmação do mês 05 não vaza para 04
  select * into r from casa_fin.v_orcamento_linha
   where competencia = '2000-04-01' and categoria_id = '00000000-0000-0000-0000-0000000000f2';
  if r.editado then raise exception 'FALHA: confirmação de 05 apareceu em 04'; end if;
end
$$;
reset role;
do $$ begin raise notice 'ok: casa_app grava teto, confirma entrada e lança exceção; a tela reflete'; end $$;

-- 3. casa_app NÃO grava fora do teto por categoria.
do $$
declare s text;
begin
  foreach s in array array[
    -- colunas fora do grant
    'insert into casa_fin.orcamento (competencia, faixa_essencialidade, teto) values (''2000-06-01'', 1, 1)',
    'insert into casa_fin.orcamento (id, competencia, categoria_id, teto) values (gen_random_uuid(), ''2000-06-01'', ''00000000-0000-0000-0000-0000000000f5'', 1)',
    'update casa_fin.orcamento set competencia = ''2000-06-01''',
    'update casa_fin.orcamento set categoria_id = ''00000000-0000-0000-0000-0000000000f6''',
    'update casa_fin.orcamento set faixa_essencialidade = 1',
    'delete from casa_fin.orcamento',
    -- linha nova fora do with check (sem categoria nem faixa)
    'insert into casa_fin.orcamento (competencia, categoria_id, teto) values (''2000-06-01'', null, 1)',
    -- o resto continua só leitura
    'update casa_fin.lancamento set categoria_id = null',
    'update casa_fin.fatura_item set parcela_atual = null',
    'insert into casa_fin.categoria (nome) values (''x'')',
    'update casa_fin.categoria set pai_id = null',
    'update casa_fin.recorrencia set contrato_id = null',
    'update casa_fin.parametro set chave = ''x'''] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: casa_app executou: %', s;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
  raise notice 'ok: casa_app barrado fora do teto por categoria';
end
$$;

-- 4. Linha que a RLS esconde do casa_app: o update passa sem erro e não muda nada.
do $$
declare n int;
begin
  set local role casa_app;
  update casa_fin.orcamento set teto = 0 where faixa_essencialidade is not null;
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'FALHA: casa_app mudou teto por faixa de essencialidade'; end if;

  set local role casa_app;
  update casa_fin.parametro set valor = '100' where chave = 'fixa_tolerancia_pct';
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'FALHA: casa_app mudou a tolerância das fixas'; end if;
  raise notice 'ok: RLS esconde do casa_app o teto por faixa e a tolerância das fixas';
end
$$;

-- 5. anon, authenticated e financas_app não gravam nem leem nada do orçamento.
do $$
declare papel text; s text;
begin
  foreach papel in array array['anon', 'authenticated', 'financas_app'] loop
    foreach s in array array[
      'insert into casa_fin.orcamento (competencia, categoria_id, teto) values (''2000-06-01'', ''00000000-0000-0000-0000-0000000000f5'', 1)',
      'update casa_fin.orcamento set teto = 1',
      'select 1 from casa_fin.orcamento',
      'select 1 from casa_fin.v_orcamento_mes',
      'select 1 from casa_fin.v_orcamento_fixo',
      'select 1 from casa_fin.v_orcamento_variavel',
      'select 1 from casa_fin.v_orcamento_linha'] loop
      begin
        execute format('set local role %I', papel);
        execute s;
        reset role;
        raise exception 'FALHA: % executou: %', papel, s;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
    raise notice 'ok: % barrado na escrita e nas views do orçamento', papel;
  end loop;
end
$$;

rollback;
