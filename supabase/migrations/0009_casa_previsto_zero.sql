-- Previsto zero em entrada ou fixa do Orçamento do mês: a conta que não deve
-- contar (já descontada no salário, ou que não vem naquele mês).
--
-- Só com categoria: zero numa exceção avulsa não quer dizer nada, para tirar
-- existe "Remover". Idempotente. Aplicar ANTES do deploy.

alter table casa_fin.recorrencia drop constraint if exists recorrencia_valor_check;
alter table casa_fin.recorrencia add constraint recorrencia_valor_check
  check (valor > 0 or (valor = 0 and categoria_id is not null));
