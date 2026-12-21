begin;

-- Teste de resistência da 0006_casa_previsoes. Rodar como `postgres` (SQL
-- Editor), DEPOIS de aplicar a 0005 e a 0006. Saída esperada: só
-- `NOTICE ok: ...`. Qualquer `ERROR` = permissão errada; o script para no
-- primeiro. Tudo termina em rollback. Dados sintéticos de 2000, nenhum real.
--
-- Substitui o caso 3 da resistência da 0005 ("casa_app só lê"), que deixa de
-- valer depois da 0006: o casa_app passa a gravar previsão, guardar por mês,
-- saldo manual e trilha.
--
-- Escrita barrada aparece de dois jeitos, e os dois contam:
--   * insufficient_privilege: sem grant na tabela ou na coluna, ou a linha
--     nova não passa no with check da RLS;
--   * 0 linhas afetadas: o using da RLS esconde a linha (update/delete).

grant financas_app, casa_app, casa_etl, anon, authenticated to current_user;

-- Base sintética pelo casa_etl: uma conta de cartão com fatura em 2000-01.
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
insert into casa_fin.fatura (id, cartao_conta_id, competencia, vencimento, total_pagar, consumo,
                             granularidade, importacao_id)
  values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1',
          '2000-01-01', '2000-02-10', 1000, 1000, 'itens', '00000000-0000-0000-0000-000000000001');
-- Itens: 600 variável; contrato A 2/4 com antecipação da 3/4 (vale a 3: 1 mês
-- a mais), contrato B gêmeo 1/3 duas vezes, e um C estornado ("CRED PARC LOJ").
insert into casa_fin.fatura_item (fatura_id, origem_chave, descricao, parcela_atual, parcela_total,
                                  valor, importacao_id)
select '00000000-0000-0000-0000-0000000000e1', 'teste-' || n, d, pa, pt, v,
       '00000000-0000-0000-0000-000000000001'
  from (values (1, 'MERCADO', null, null, 600),
               (2, 'LOJA A', 2, 4, 100), (3, 'LOJA A', 3, 4, 100),
               (4, 'LOJA B', 1, 3, 50), (5, 'LOJA B', 1, 3, 50),
               (6, 'LOJA C', 1, 5, 70), (7, 'CRED PARC LOJ', null, null, -70))
       as x(n, d, pa, pt, v);
reset role;

-- 1. casa_app grava o que o formulário precisa.
set local role casa_app;
insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, fim, certeza)
  values ('receita', 'salário teste', 5000, '2000-02-01', null, 'confirmada'),
         ('receita', 'freela teste', 800, '2000-03-01', '2000-03-01', 'provavel'),
         ('despesa', 'aluguel teste', 2000, '2000-02-01', '2000-04-01', 'confirmada');
update casa_fin.recorrencia set valor = 5100 where descricao = 'salário teste';
update casa_fin.parametro set valor = '300', atualizado_em = now() where chave = 'guardar_por_mes';
insert into casa_fin.conta_saldo (conta_id, data, saldo, fonte)
  values ('00000000-0000-0000-0000-0000000000c1', '2000-01-31', 1234.56, 'manual');
update casa_fin.conta_saldo set saldo = 1200 where conta_id = '00000000-0000-0000-0000-0000000000c1';
insert into casa_fin.evento (tabela, registro_id, acao, ator_email)
  values ('recorrencia', '00000000-0000-0000-0000-0000000000f1', 'criar', 'teste@exemplo');
reset role;
do $$ begin raise notice 'ok: casa_app grava previsão, guardar por mês, saldo manual e trilha'; end $$;

-- 2. A conta da projeção com a base acima (horizonte 6: 2000-02 a 2000-07).
-- As parcelas são por conta de cartão e conferem sempre. Costume e projeção
-- olham os últimos meses do banco inteiro: só conferem num banco sem fatura
-- real (Postgres local); em produção essa parte é pulada com aviso.
set local role casa_app;
do $$
declare r record; c record; pp numeric;
begin
  -- parcelas: A 100 em 2000-02 (sobra a 4/4); B 2×50 em 2000-02 e 2000-03; C sai.
  select coalesce(sum(valor), 0) into pp from casa_fin.v_parcela_projetada
   where cartao_conta_id = '00000000-0000-0000-0000-0000000000d1' and competencia = '2000-02-01';
  if pp <> 200 then raise exception 'FALHA parcelas 2000-02: %', pp; end if;
  select coalesce(sum(valor), 0) into pp from casa_fin.v_parcela_projetada
   where cartao_conta_id = '00000000-0000-0000-0000-0000000000d1' and competencia = '2000-03-01';
  if pp <> 100 then raise exception 'FALHA parcelas 2000-03: %', pp; end if;
  -- Só o cartão sintético: em produção há parcelas reais de 2026 em diante.
  if exists (select 1 from casa_fin.v_parcela_projetada
              where cartao_conta_id = '00000000-0000-0000-0000-0000000000d1' and competencia >= '2000-04-01') then
    raise exception 'FALHA: parcela projetada depois do fim (ou o estorno não saiu)';
  end if;

  if exists (select 1 from casa_fin.fatura where competencia > '2000-12-01') then
    raise notice 'ok: parcelas (antecipação, gêmeos, estorno) conferem; projeção e costume pulados (banco com fatura real)';
    return;
  end if;

  select * into c from casa_fin.v_gasto_costume;
  if c.costume <> 600 or c.meses <> 1 then raise exception 'FALHA costume: %', row_to_json(c); end if;

  select * into r from casa_fin.v_projecao_caixa where competencia = '2000-03-01';
  -- 5100 + 800 − 2000 − 100 − 300 = 3500; sem a receita provável, 2700
  if r.livre <> 3500 or r.livre_sem_incerta <> 2700 or r.receita_nao_confirmada <> 800 then
    raise exception 'FALHA projeção 2000-03: %', row_to_json(r);
  end if;
  select * into r from casa_fin.v_projecao_caixa where competencia = '2000-05-01';
  -- aluguel acabou em 2000-04; sem parcelas: 5100 − 300
  if r.livre <> 4800 then raise exception 'FALHA projeção 2000-05: %', row_to_json(r); end if;
  if (select count(*) from casa_fin.v_projecao_caixa) <> 6 then
    raise exception 'FALHA: horizonte não tem 6 meses';
  end if;
  raise notice 'ok: projeção, parcelas (antecipação, gêmeos, estorno) e costume conferem';
end
$$;
reset role;

-- 3. casa_app NÃO grava fora de previsão e parâmetros: tabela, coluna e
-- delete sem grant dão insufficient_privilege.
do $$
declare s text;
begin
  foreach s in array array[
    'insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, valor, fluxo, importacao_id) values (''00000000-0000-0000-0000-0000000000c1'', ''x'', ''2000-01-01'', ''2000-01-02'', ''x'', 1, ''receita'', ''00000000-0000-0000-0000-000000000001'')',
    'update casa_fin.lancamento set valor = 0',
    'update casa_fin.fatura set total_pagar = 0',
    'update casa_fin.fatura_item set valor = 0',
    'delete from casa_fin.fatura_item',
    'insert into casa_fin.override (alvo, origem_chave, fonte) values (''lancamento'', ''x'', ''x'')',
    'insert into casa_fin.insight (competencia, escopo, tipo, corpo_md, ordem, origem) values (''2000-01-01'', ''consolidado'', ''atencao'', ''x'', 1, ''admin'')',
    'update casa_fin.alerta set visto_em = now()',
    'insert into casa_fin.previsto (tipo, descricao, valor, data_prevista) values (''receita'', ''x'', 1, ''2000-02-01'')',
    'update casa_fin.contrato set tipo = tipo',
    'delete from casa_fin.contrato',
    'insert into casa_fin.orcamento (competencia, faixa_essencialidade, teto) values (''2000-01-01'', 1, 1)',
    'insert into casa_fin.alerta_regra (tipo) values (''fatura_vencendo'')',
    -- colunas de autoridade
    'insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, contrato_id) values (''despesa'', ''x'', 1, ''2000-02-01'', null)',
    'insert into casa_fin.recorrencia (id, tipo, descricao, valor, inicio) values (gen_random_uuid(), ''despesa'', ''x'', 1, ''2000-02-01'')',
    'update casa_fin.recorrencia set contrato_id = null',
    'update casa_fin.recorrencia set tipo = ''despesa''',
    'update casa_fin.parametro set chave = ''x''',
    'update casa_fin.conta_saldo set fonte = ''extrato''',
    'update casa_fin.conta_saldo set data = ''2000-02-01''',
    'update casa_fin.evento set acao = ''x''',
    -- sem delete em nada
    'delete from casa_fin.recorrencia',
    'delete from casa_fin.parametro',
    'delete from casa_fin.conta_saldo',
    'delete from casa_fin.evento',
    -- linha nova fora do with check da RLS
    'insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, ativa) values (''despesa'', ''x'', 1, ''2000-02-01'', false)',
    'insert into casa_fin.conta_saldo (conta_id, data, saldo, fonte) values (''00000000-0000-0000-0000-0000000000c1'', ''2000-02-28'', 1, ''extrato'')'] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: casa_app executou: %', s;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
  raise notice 'ok: casa_app barrado fora de previsão, parâmetros, saldo manual e trilha';
end
$$;

-- 4. Linha que a RLS esconde do casa_app: o update passa sem erro e não muda nada.
do $$
declare n int;
begin
  set local role casa_etl;
  insert into casa_fin.conta_saldo (conta_id, data, saldo, fonte)
    values ('00000000-0000-0000-0000-0000000000c1', '2000-01-15', 999, 'extrato');
  reset role;

  set local role casa_app;
  update casa_fin.parametro set valor = '1' where chave = 'horizonte_meses';
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'FALHA: casa_app mudou horizonte_meses'; end if;

  set local role casa_app;
  update casa_fin.parametro set valor = '1' where chave = 'reserva_minima';
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'FALHA: casa_app mudou reserva_minima'; end if;

  set local role casa_app;
  update casa_fin.conta_saldo set saldo = 0 where fonte = 'extrato';
  get diagnostics n = row_count;
  reset role;
  if n <> 0 then raise exception 'FALHA: casa_app mudou saldo de extrato'; end if;
  raise notice 'ok: RLS esconde do casa_app parâmetros de sistema e saldo de extrato';
end
$$;

-- 5. anon, authenticated e financas_app não gravam (nem leem) nada da casa.
do $$
declare papel text; s text;
begin
  foreach papel in array array['anon', 'authenticated', 'financas_app'] loop
    foreach s in array array[
      'insert into casa_fin.recorrencia (tipo, descricao, valor, inicio) values (''receita'', ''x'', 1, ''2000-02-01'')',
      'update casa_fin.recorrencia set valor = 1',
      'update casa_fin.parametro set valor = ''1'' where chave = ''guardar_por_mes''',
      'insert into casa_fin.conta_saldo (conta_id, data, saldo, fonte) values (''00000000-0000-0000-0000-0000000000c1'', ''2000-03-31'', 1, ''manual'')',
      'insert into casa_fin.evento (tabela, registro_id, acao, ator_email) values (''x'', gen_random_uuid(), ''x'', ''x'')',
      'select 1 from casa_fin.v_projecao_caixa',
      'select 1 from casa_fin.v_parcela_projetada',
      'select 1 from casa_fin.v_gasto_costume',
      'select 1 from casa_fin.v_previsao_mes'] loop
      begin
        execute format('set local role %I', papel);
        execute s;
        reset role;
        raise exception 'FALHA: % executou: %', papel, s;
      exception when insufficient_privilege then
        reset role;
      end;
    end loop;
    raise notice 'ok: % barrado na escrita e nas views novas', papel;
  end loop;
end
$$;

rollback;
