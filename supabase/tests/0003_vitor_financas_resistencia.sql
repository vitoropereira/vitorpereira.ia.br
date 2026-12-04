begin;

-- Teste de resistência da 0003_vitor_financas. Rodar como `postgres` (SQL
-- Editor), DEPOIS de aplicar a migration. Saída esperada: só `NOTICE ok: ...`.
-- Qualquer `ERROR` = alguma permissão está errada; o script para no primeiro.
--
-- Cada caso negativo executa a operação e, se ela PASSAR, dá raise exception
-- (fora do handler, então ninguém engole). Só insufficient_privilege é aceito
-- como "barrado". Tudo termina em rollback: não fica dado nem grant.

grant financas_app to current_user;

-- 1. financas_app cria nota e evento (casos que PRECISAM passar).
set local role financas_app;
do $$
declare
  v_nota uuid;
begin
  insert into public.vitor_fin_notas (numero, data_emissao, valor)
    values ('teste-resist', date '2026-01-01', 100)
    returning id into v_nota;
  update public.vitor_fin_notas
    set imposto_pago = 7, imposto_pago_em = date '2026-01-10' where id = v_nota;
  insert into public.vitor_fin_eventos (entidade, entidade_id, acao, ator_email)
    values ('nota', v_nota, 'criar', 'teste@example.com');
  raise notice 'ok: financas_app grava nota, atualiza e registra evento';
end
$$;
reset role;

-- 2. financas_app não altera a trilha.
set local role financas_app;
do $$
begin
  update public.vitor_fin_eventos set ator_email = 'forjado@example.com';
  raise exception 'FALHA: financas_app fez UPDATE em vitor_fin_eventos';
exception when insufficient_privilege then
  raise notice 'ok: financas_app UPDATE em vitor_fin_eventos barrado';
end
$$;
reset role;

-- 3. financas_app não apaga a trilha.
set local role financas_app;
do $$
begin
  delete from public.vitor_fin_eventos;
  raise exception 'FALHA: financas_app fez DELETE em vitor_fin_eventos';
exception when insufficient_privilege then
  raise notice 'ok: financas_app DELETE em vitor_fin_eventos barrado';
end
$$;
reset role;

-- 4. financas_app não apaga nota nem parcela.
set local role financas_app;
do $$
begin
  delete from public.vitor_fin_notas;
  raise exception 'FALHA: financas_app fez DELETE em vitor_fin_notas';
exception when insufficient_privilege then
  raise notice 'ok: financas_app DELETE em vitor_fin_notas barrado';
end
$$;
do $$
begin
  delete from public.vitor_fin_parcelas;
  raise exception 'FALHA: financas_app fez DELETE em vitor_fin_parcelas';
exception when insufficient_privilege then
  raise notice 'ok: financas_app DELETE em vitor_fin_parcelas barrado';
end
$$;
reset role;

-- 5. financas_app não enxerga tabela fora das vitor_fin_*.
set local role financas_app;
do $$
begin
  perform (select count(*) from public.vitor_social_posts);
  raise exception 'FALHA: financas_app fez SELECT em vitor_social_posts';
exception when insufficient_privilege then
  raise notice 'ok: financas_app SELECT em vitor_social_posts barrado';
end
$$;
reset role;

-- 6. anon (chave publishable) não lê nenhuma das três.
set local role anon;
do $$
begin
  perform (select count(*) from public.vitor_fin_notas);
  raise exception 'FALHA: anon fez SELECT em vitor_fin_notas';
exception when insufficient_privilege then
  raise notice 'ok: anon SELECT em vitor_fin_notas barrado';
end
$$;
do $$
begin
  perform (select count(*) from public.vitor_fin_parcelas);
  raise exception 'FALHA: anon fez SELECT em vitor_fin_parcelas';
exception when insufficient_privilege then
  raise notice 'ok: anon SELECT em vitor_fin_parcelas barrado';
end
$$;
do $$
begin
  perform (select count(*) from public.vitor_fin_eventos);
  raise exception 'FALHA: anon fez SELECT em vitor_fin_eventos';
exception when insufficient_privilege then
  raise notice 'ok: anon SELECT em vitor_fin_eventos barrado';
end
$$;
reset role;

-- 7. authenticated (usuário logado via Supabase Auth) também não lê.
set local role authenticated;
do $$
begin
  perform (select count(*) from public.vitor_fin_notas);
  raise exception 'FALHA: authenticated fez SELECT em vitor_fin_notas';
exception when insufficient_privilege then
  raise notice 'ok: authenticated SELECT em vitor_fin_notas barrado';
end
$$;
reset role;

rollback;
