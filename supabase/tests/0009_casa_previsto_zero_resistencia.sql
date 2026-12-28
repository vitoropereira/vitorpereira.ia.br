begin;

-- Teste de resistência da 0009_casa_previsto_zero. Rodar como `postgres`,
-- DEPOIS da migration. Saída esperada: só `NOTICE ok: ...`. Termina em rollback.

grant casa_app to current_user;
insert into casa_fin.categoria (nome) values ('zero teste 0009');

-- 1. casa_app grava zero com categoria, criando ou editando.
do $$
declare cat uuid := (select id from casa_fin.categoria where nome = 'zero teste 0009');
begin
  set local role casa_app;
  insert into casa_fin.recorrencia (tipo, descricao, valor, inicio, categoria_id)
    values ('despesa', 'zero 0009', 0, '2000-01-01', cat), ('despesa', 'dez 0009', 10, '2000-02-01', cat);
  update casa_fin.recorrencia set valor = 0 where descricao = 'dez 0009';
  reset role;
  if (select count(*) from casa_fin.recorrencia where descricao like '% 0009' and valor = 0) <> 2 then
    raise exception 'FALHA: zero com categoria não gravou';
  end if;
  raise notice 'ok: zero com categoria entra';
end
$$;

-- 2. Zero sem categoria, tirar a categoria de um zero e negativo não entram.
do $$
declare s text;
begin
  foreach s in array array[
    'insert into casa_fin.recorrencia (tipo, descricao, valor, inicio) values (''despesa'', ''x'', 0, ''2000-01-01'')',
    'update casa_fin.recorrencia set categoria_id = null where descricao = ''zero 0009''',
    'update casa_fin.recorrencia set valor = -1 where descricao = ''zero 0009'''] loop
    begin
      set local role casa_app;
      execute s;
      reset role;
      raise exception 'FALHA: entrou: %', s;
    exception when check_violation then
      reset role;
    end;
  end loop;
  raise notice 'ok: zero sem categoria e negativo barrados';
end
$$;

rollback;
