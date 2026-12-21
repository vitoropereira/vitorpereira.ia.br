// ETL do financeiro da casa: SQLite do Domus → schema casa_fin (migration 0005).
//
//   node scripts/casa-etl.ts --sqlite <financeiro.db> --domus <memory/financeiro> --mapa <mapa.json>
//   node scripts/casa-etl.ts ... --apply          # grava (o padrão é simular e dar rollback)
//   node scripts/casa-etl.ts --sqlite <financeiro.db> --gerar-mapa <mapa.json>
//
// Conexão: CASA_ETL_DATABASE_URL (papel casa_etl), uso local, nunca na Vercel.
// CASA_ETL_DATABASE_CA (PEM) opcional verifica o certificado. Não escreve nada
// no Domus: o .db é copiado para um diretório temporário antes de abrir, e o
// fechamento.py só é executado para leitura (checagem C5).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import {
  bate,
  chavesDeOrigem,
  codigoCartaoConta,
  competencia,
  dataCompra,
  dinheiro,
  faltasNoMapa,
  finalCartao,
  internoTipo,
  partesItem,
  partesLancamento,
  rascunhoMapa,
  semMudanca,
  SEM_PESSOA,
  type Contagem,
  type LinhaFatura,
  type LinhaItem,
  type LinhaLancamento,
  type Mapa,
} from "./casa-etl-core.ts";
import {
  arquivoRelatorio,
  chaveCartao,
  lerRelatorio,
  type Arquivo,
  type Pista,
  type Texto,
} from "./casa-relatorio.ts";

type Q = (
  text: string,
  params?: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;
type Fonte = {
  faturas: LinhaFatura[];
  itens: LinhaItem[];
  lancamentos: LinhaLancamento[];
  sqlite: DatabaseSync;
  sha256: string;
};
type Checagem = { id: string; ok: boolean; detalhe: string };
type Relatorio = {
  nome: string;
  arquivo: Arquivo;
  textos: Texto[];
  pistas: Pista[];
};

// Relatórios HTML do mês (relatorios/ do Domus): só leitura.
function lerRelatorios(domus: string): Relatorio[] {
  const dir = join(domus, "relatorios");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((nome) => {
      const arquivo = arquivoRelatorio(nome);
      return arquivo
        ? [
            {
              nome,
              arquivo,
              ...lerRelatorio(readFileSync(join(dir, nome), "utf8")),
            },
          ]
        : [];
    });
}

function lerFonte(caminho: string, dir: string): Fonte {
  const copia = join(dir, "financeiro.db");
  copyFileSync(caminho, copia);
  const sqlite = new DatabaseSync(copia, { readOnly: true });
  const todas = <T>(sql: string) => sqlite.prepare(sql).all() as T[];
  return {
    sqlite,
    sha256: createHash("sha256").update(readFileSync(copia)).digest("hex"),
    faturas: todas<LinhaFatura>("select * from fatura order by id"),
    itens: todas<LinhaItem>("select * from fatura_item order by id"),
    lancamentos: todas<LinhaLancamento>("select * from lancamento order by id"),
  };
}

// Insere/atualiza em lote via jsonb e conta o que mudou: só volta linha
// inserida ou atualizada de fato (o update tem `where ... is distinct from`).
async function upsert(
  q: Q,
  sql: string,
  linhas: unknown[],
): Promise<{ contagem: Contagem; rows: Record<string, unknown>[] }> {
  if (linhas.length === 0)
    return {
      contagem: { inseridas: 0, atualizadas: 0, removidas: 0 },
      rows: [],
    };
  const { rows } = await q(sql, [JSON.stringify(linhas)]);
  const inseridas = rows.filter((r) => r.inserida).length;
  return {
    contagem: { inseridas, atualizadas: rows.length - inseridas, removidas: 0 },
    rows,
  };
}

const idsPor = async (q: Q, sql: string, params: unknown[] = []) =>
  new Map(
    (await q(sql, params)).rows.map((r) => [String(r.chave), String(r.id)]),
  );

async function carregar(
  q: Q,
  f: Fonte,
  mapa: Mapa,
  importacaoId: string,
  relatorios: Relatorio[],
) {
  const c: Record<string, Contagem> = {};
  const faturasPorId = new Map(f.faturas.map((x) => [x.id, x]));

  // Dimensões.
  const pessoas = Object.entries(mapa.pessoas).map(([nome, tipo]) => ({
    nome,
    tipo,
  }));
  c.pessoa = (
    await upsert(
      q,
      `insert into casa_fin.pessoa (nome, tipo)
         select nome, tipo from jsonb_to_recordset($1::jsonb) as x(nome text, tipo text)
       on conflict (nome) do update set tipo = excluded.tipo
         where pessoa.tipo is distinct from excluded.tipo
       returning (xmax = 0) as inserida`,
      pessoas,
    )
  ).contagem;
  const instituicoes = [
    ...new Set([
      ...Object.values(mapa.contas).map((x) => x.instituicao),
      ...Object.values(mapa.cartao_contas).map((x) => x.instituicao),
    ]),
  ].map((nome) => ({ nome }));
  c.instituicao = (
    await upsert(
      q,
      `insert into casa_fin.instituicao (nome)
         select nome from jsonb_to_recordset($1::jsonb) as x(nome text)
       on conflict (nome) do nothing
       returning (xmax = 0) as inserida`,
      instituicoes,
    )
  ).contagem;

  const titularDaConta = new Map(
    f.lancamentos.map((l) => [l.conta, l.titular]),
  );
  c.conta = (
    await upsert(
      q,
      `insert into casa_fin.conta (instituicao_id, titular_id, tipo, apelido, final, codigo_origem)
         select i.id, p.id, x.tipo, x.apelido, x.final, x.codigo
           from jsonb_to_recordset($1::jsonb)
                as x(codigo text, instituicao text, titular text, tipo text, apelido text, final text)
           join casa_fin.instituicao i on i.nome = x.instituicao
           join casa_fin.pessoa p on p.nome = x.titular
       on conflict (codigo_origem) do update set
         instituicao_id = excluded.instituicao_id, titular_id = excluded.titular_id,
         tipo = excluded.tipo, apelido = excluded.apelido, final = excluded.final
         where (conta.instituicao_id, conta.titular_id, conta.tipo, conta.apelido, conta.final)
           is distinct from (excluded.instituicao_id, excluded.titular_id, excluded.tipo,
                             excluded.apelido, excluded.final)
       returning (xmax = 0) as inserida`,
      [...titularDaConta].map(([codigo, titular]) => ({
        codigo,
        titular,
        ...mapa.contas[codigo],
        final: mapa.contas[codigo].final ?? null,
      })),
    )
  ).contagem;

  const cartaoContas = new Map(
    f.faturas.map((x) => [codigoCartaoConta(x), x.titular]),
  );
  c.cartao_conta = (
    await upsert(
      q,
      `insert into casa_fin.cartao_conta (instituicao_id, titular_id, apelido, papel, papel_desde, codigo_origem)
         select i.id, p.id, x.apelido, x.papel, x.papel_desde, x.codigo
           from jsonb_to_recordset($1::jsonb)
                as x(codigo text, instituicao text, titular text, apelido text, papel text, papel_desde date)
           join casa_fin.instituicao i on i.nome = x.instituicao
           join casa_fin.pessoa p on p.nome = x.titular
       on conflict (codigo_origem) do update set
         instituicao_id = excluded.instituicao_id, titular_id = excluded.titular_id,
         apelido = excluded.apelido, papel = excluded.papel, papel_desde = excluded.papel_desde
         where (cartao_conta.instituicao_id, cartao_conta.titular_id, cartao_conta.apelido,
                cartao_conta.papel, cartao_conta.papel_desde)
           is distinct from (excluded.instituicao_id, excluded.titular_id, excluded.apelido,
                             excluded.papel, excluded.papel_desde)
       returning (xmax = 0) as inserida`,
      [...cartaoContas].map(([codigo, titular]) => ({
        codigo,
        titular,
        ...mapa.cartao_contas[codigo],
      })),
    )
  ).contagem;
  const idCartaoConta = await idsPor(
    q,
    "select codigo_origem as chave, id from casa_fin.cartao_conta",
  );

  const cartoes = new Map<
    string,
    { cartao_conta_id: string; final: string; usuario: string | null }
  >();
  for (const i of f.itens) {
    const final = finalCartao(i.cartao);
    if (!final) continue;
    const cc = idCartaoConta.get(
      codigoCartaoConta(faturasPorId.get(i.fatura_id)!),
    )!;
    cartoes.set(`${cc}/${final}`, {
      cartao_conta_id: cc,
      final,
      usuario: mapa.cartoes?.[final]?.usuario ?? null,
    });
  }
  c.cartao = (
    await upsert(
      q,
      `insert into casa_fin.cartao (cartao_conta_id, final, usuario_id)
         select x.cartao_conta_id, x.final, p.id
           from jsonb_to_recordset($1::jsonb) as x(cartao_conta_id uuid, final text, usuario text)
           left join casa_fin.pessoa p on p.nome = x.usuario
       on conflict (cartao_conta_id, final) do update set usuario_id = excluded.usuario_id
         where cartao.usuario_id is distinct from excluded.usuario_id
       returning (xmax = 0) as inserida`,
      [...cartoes.values()],
    )
  ).contagem;
  const idCartao = await idsPor(
    q,
    "select cartao_conta_id || '/' || final as chave, id from casa_fin.cartao",
  );

  // Categoria: mãe sem pai; a subcategoria do item vira filha.
  const maes = new Set<string>();
  const filhas = new Map<string, { pai: string; nome: string }>();
  for (const i of f.itens) {
    if (i.categoria) maes.add(i.categoria);
    if (i.categoria && i.subcategoria)
      filhas.set(JSON.stringify([i.categoria, i.subcategoria]), {
        pai: i.categoria,
        nome: i.subcategoria,
      });
  }
  for (const l of f.lancamentos) if (l.categoria) maes.add(l.categoria);
  const cMae = await upsert(
    q,
    `insert into casa_fin.categoria (nome)
       select nome from jsonb_to_recordset($1::jsonb) as x(nome text)
     on conflict (coalesce(pai_id, '00000000-0000-0000-0000-000000000000'::uuid), nome) do nothing
     returning (xmax = 0) as inserida`,
    [...maes].map((nome) => ({ nome })),
  );
  const cFilha = await upsert(
    q,
    `insert into casa_fin.categoria (nome, pai_id)
       select x.nome, m.id from jsonb_to_recordset($1::jsonb) as x(pai text, nome text)
       join casa_fin.categoria m on m.nome = x.pai and m.pai_id is null
     on conflict (coalesce(pai_id, '00000000-0000-0000-0000-000000000000'::uuid), nome) do nothing
     returning (xmax = 0) as inserida`,
    [...filhas.values()],
  );
  c.categoria = {
    inseridas: cMae.contagem.inseridas + cFilha.contagem.inseridas,
    atualizadas: 0,
    removidas: 0,
  };
  // A chave é montada no JS dos dois lados: o texto do json do Postgres tem
  // espaço depois da vírgula e não bate com o JSON.stringify.
  const idCategoria = new Map(
    (
      await q(`select c.id, c.nome, m.nome as pai
                 from casa_fin.categoria c left join casa_fin.categoria m on m.id = c.pai_id`)
    ).rows.map((r) => [
      JSON.stringify(r.pai == null ? [r.nome] : [r.pai, r.nome]),
      String(r.id),
    ]),
  );
  const categoriaDe = (cat: string | null, sub: string | null) =>
    !cat
      ? null
      : (idCategoria.get(JSON.stringify(sub ? [cat, sub] : [cat])) ?? null);
  const idPessoa = await idsPor(
    q,
    "select nome as chave, id from casa_fin.pessoa",
  );

  // Faturas: sem item = só cabeçalho (granularidade resumo).
  const comItens = new Set(f.itens.map((i) => i.fatura_id));
  c.fatura = (
    await upsert(
      q,
      `insert into casa_fin.fatura (cartao_conta_id, competencia, vencimento, total_pagar, consumo,
                                    juros, multa, limite_total, limite_usado, saldo_aberto,
                                    granularidade, importacao_id)
         select x.cartao_conta_id, x.competencia, x.vencimento, x.total_pagar, x.consumo, x.juros,
                x.multa, x.limite_total, x.limite_usado, x.saldo_aberto, x.granularidade,
                '${importacaoId}'::uuid
           from jsonb_to_recordset($1::jsonb) as x(
             cartao_conta_id uuid, competencia date, vencimento date, total_pagar numeric,
             consumo numeric, juros numeric, multa numeric, limite_total numeric,
             limite_usado numeric, saldo_aberto numeric, granularidade text)
       on conflict (cartao_conta_id, competencia) do update set
         vencimento = excluded.vencimento, total_pagar = excluded.total_pagar,
         consumo = excluded.consumo, juros = excluded.juros, multa = excluded.multa,
         limite_total = excluded.limite_total, limite_usado = excluded.limite_usado,
         saldo_aberto = excluded.saldo_aberto, granularidade = excluded.granularidade,
         importacao_id = excluded.importacao_id
         where (fatura.vencimento, fatura.total_pagar, fatura.consumo, fatura.juros, fatura.multa,
                fatura.limite_total, fatura.limite_usado, fatura.saldo_aberto, fatura.granularidade)
           is distinct from (excluded.vencimento, excluded.total_pagar, excluded.consumo,
                excluded.juros, excluded.multa, excluded.limite_total, excluded.limite_usado,
                excluded.saldo_aberto, excluded.granularidade)
       returning (xmax = 0) as inserida`,
      f.faturas.map((x) => ({
        cartao_conta_id: idCartaoConta.get(codigoCartaoConta(x)),
        competencia: competencia(x.comp),
        vencimento: x.vencimento,
        total_pagar: dinheiro(x.total_pagar),
        consumo: dinheiro(x.consumo),
        juros: dinheiro(x.juros),
        multa: dinheiro(x.multa),
        limite_total: x.limite_total == null ? null : dinheiro(x.limite_total),
        limite_usado: x.limite_usado == null ? null : dinheiro(x.limite_usado),
        saldo_aberto: x.saldo_aberto == null ? null : dinheiro(x.saldo_aberto),
        granularidade: comItens.has(x.id) ? "itens" : "resumo",
      })),
    )
  ).contagem;
  const idFatura = await idsPor(
    q,
    "select cartao_conta_id || '/' || competencia as chave, id from casa_fin.fatura",
  );
  const faturaPg = (x: LinhaFatura) =>
    idFatura.get(
      `${idCartaoConta.get(codigoCartaoConta(x))}/${competencia(x.comp)}`,
    )!;

  // Itens: por chave de origem; o que sumiu de uma fatura do SQLite sai.
  const chaveItem = chavesDeOrigem(f.itens, partesItem(faturasPorId));
  const itens = f.itens.map((i) => {
    const fat = faturasPorId.get(i.fatura_id)!;
    const final = finalCartao(i.cartao);
    return {
      fatura_id: faturaPg(fat),
      origem_chave: chaveItem.get(i.id),
      cartao_id: final
        ? idCartao.get(`${idCartaoConta.get(codigoCartaoConta(fat))}/${final}`)
        : null,
      data_compra: dataCompra(i.data, fat.comp),
      descricao: i.desc,
      parcela_atual: i.parcela_x,
      parcela_total: i.parcela_y,
      valor: dinheiro(i.valor),
      categoria_id: categoriaDe(i.categoria, i.subcategoria),
      pessoa_id:
        i.pessoa && i.pessoa !== SEM_PESSOA ? idPessoa.get(i.pessoa) : null,
      centro_custo: i.centro_custo,
      essencialidade: i.essencial,
      essencialidade_motivo: i.essencial_nota,
    };
  });
  c.fatura_item = (
    await upsert(
      q,
      `insert into casa_fin.fatura_item (fatura_id, origem_chave, cartao_id, data_compra, descricao,
         parcela_atual, parcela_total, valor, categoria_id, pessoa_id, centro_custo,
         essencialidade, essencialidade_motivo, importacao_id)
         select x.*, '${importacaoId}'::uuid from jsonb_to_recordset($1::jsonb) as x(
           fatura_id uuid, origem_chave text, cartao_id uuid, data_compra date, descricao text,
           parcela_atual smallint, parcela_total smallint, valor numeric, categoria_id uuid,
           pessoa_id uuid, centro_custo text, essencialidade smallint, essencialidade_motivo text)
       on conflict (origem_chave) do update set
         fatura_id = excluded.fatura_id, cartao_id = excluded.cartao_id,
         data_compra = excluded.data_compra, descricao = excluded.descricao,
         parcela_atual = excluded.parcela_atual, parcela_total = excluded.parcela_total,
         valor = excluded.valor, categoria_id = excluded.categoria_id,
         pessoa_id = excluded.pessoa_id, centro_custo = excluded.centro_custo,
         essencialidade = excluded.essencialidade,
         essencialidade_motivo = excluded.essencialidade_motivo,
         importacao_id = excluded.importacao_id
         where (fatura_item.fatura_id, fatura_item.cartao_id, fatura_item.data_compra,
                fatura_item.categoria_id, fatura_item.pessoa_id, fatura_item.centro_custo,
                fatura_item.essencialidade, fatura_item.essencialidade_motivo)
           is distinct from (excluded.fatura_id, excluded.cartao_id, excluded.data_compra,
                excluded.categoria_id, excluded.pessoa_id, excluded.centro_custo,
                excluded.essencialidade, excluded.essencialidade_motivo)
       returning (xmax = 0) as inserida`,
      itens,
    )
  ).contagem;
  c.fatura_item.removidas = (
    await q(
      `delete from casa_fin.fatura_item
        where fatura_id = any($1::uuid[]) and origem_chave <> all($2::text[])
        returning 1`,
      [f.faturas.map(faturaPg), itens.map((i) => i.origem_chave)],
    )
  ).rows.length;

  // Extratos.
  const idConta = await idsPor(
    q,
    "select codigo_origem as chave, id from casa_fin.conta",
  );
  const chaveLanc = chavesDeOrigem(f.lancamentos, partesLancamento);
  const lancs = f.lancamentos.map((l) => {
    if (!l.fluxo)
      throw new Error(`lançamento sem fluxo (id ${l.id} no SQLite)`);
    return {
      conta_id: idConta.get(l.conta),
      origem_chave: chaveLanc.get(l.id),
      competencia: competencia(l.comp),
      data: l.data,
      descricao: l.desc,
      detalhe: l.detalhe,
      valor: dinheiro(l.valor),
      categoria_id: categoriaDe(l.categoria, null),
      fluxo: l.fluxo,
      interno_tipo:
        l.fluxo === "interno"
          ? internoTipo(l.categoria, l.desc, mapa.interno_reembolso_padrao)
          : null,
      essencialidade: l.essencial,
      essencialidade_motivo: l.essencial_nota,
    };
  });
  c.lancamento = (
    await upsert(
      q,
      `insert into casa_fin.lancamento (conta_id, origem_chave, competencia, data, descricao, detalhe,
         valor, categoria_id, fluxo, interno_tipo, essencialidade, essencialidade_motivo, importacao_id)
         select x.*, '${importacaoId}'::uuid from jsonb_to_recordset($1::jsonb) as x(
           conta_id uuid, origem_chave text, competencia date, data date, descricao text,
           detalhe text, valor numeric, categoria_id uuid, fluxo text, interno_tipo text,
           essencialidade smallint, essencialidade_motivo text)
       on conflict (origem_chave) do update set
         competencia = excluded.competencia, categoria_id = excluded.categoria_id,
         fluxo = excluded.fluxo, interno_tipo = excluded.interno_tipo,
         essencialidade = excluded.essencialidade,
         essencialidade_motivo = excluded.essencialidade_motivo,
         importacao_id = excluded.importacao_id
         where (lancamento.competencia, lancamento.categoria_id, lancamento.fluxo,
                lancamento.interno_tipo, lancamento.essencialidade, lancamento.essencialidade_motivo)
           is distinct from (excluded.competencia, excluded.categoria_id, excluded.fluxo,
                excluded.interno_tipo, excluded.essencialidade, excluded.essencialidade_motivo)
       returning (xmax = 0) as inserida`,
      lancs,
    )
  ).contagem;
  const presentes = [
    ...new Set(lancs.map((l) => `${l.conta_id}/${l.competencia}`)),
  ];
  c.lancamento.removidas = (
    await q(
      `delete from casa_fin.lancamento
        where conta_id || '/' || competencia = any($1::text[]) and origem_chave <> all($2::text[])
        returning 1`,
      [presentes, lancs.map((l) => l.origem_chave)],
    )
  ).rows.length;

  // Status das competências, quando o mapa diz.
  const status = Object.entries(mapa.competencia_status ?? {}).map(
    ([comp, s]) => ({
      competencia: competencia(comp),
      ...s,
    }),
  );
  c.competencia_status = (
    await upsert(
      q,
      `insert into casa_fin.competencia_status (competencia, faturas, extratos, fechamento, essencialidade, motivo)
         select x.competencia, coalesce(x.faturas, 'pendente'), coalesce(x.extratos, 'pendente'),
                coalesce(x.fechamento, 'pendente'), coalesce(x.essencialidade, 'pendente'), x.motivo
           from jsonb_to_recordset($1::jsonb) as x(competencia date, faturas text, extratos text,
                fechamento text, essencialidade text, motivo text)
       on conflict (competencia) do update set
         faturas = excluded.faturas, extratos = excluded.extratos, fechamento = excluded.fechamento,
         essencialidade = excluded.essencialidade, motivo = excluded.motivo, atualizado_em = now()
         where (competencia_status.faturas, competencia_status.extratos, competencia_status.fechamento,
                competencia_status.essencialidade, competencia_status.motivo)
           is distinct from (excluded.faturas, excluded.extratos, excluded.fechamento,
                excluded.essencialidade, excluded.motivo)
       returning (xmax = 0) as inserida`,
      status,
    )
  ).contagem;

  if (relatorios.length)
    Object.assign(c, await carregarRelatorios(q, relatorios, importacaoId));
  return c;
}

// Fatura do relatório: "bancoana/2026-11-01" → id. Sem fatura carregada
// (mês fora do SQLite), o relatório fica de fora.
async function faturasDosRelatorios(q: Q) {
  const { rows } = await q(
    `select cc.codigo_origem, to_char(f.competencia, 'YYYY-MM-DD') as competencia, f.id
       from casa_fin.fatura f join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id`,
  );
  const id = new Map<string, string>();
  const meses = new Set<string>();
  for (const r of rows) {
    id.set(
      `${chaveCartao(String(r.codigo_origem))}/${r.competencia}`,
      String(r.id),
    );
    meses.add(String(r.competencia));
  }
  return { id, meses };
}

// Texto escrito à mão dos relatórios → insight (origem domus_md) e a pista de
// cada item da worklist → fatura_item.pista. O resto do relatório o site
// calcula dos itens. Idempotente: só conta o que mudou.
async function carregarRelatorios(
  q: Q,
  relatorios: Relatorio[],
  importacaoId: string,
) {
  const { id, meses } = await faturasDosRelatorios(q);
  const insights: Record<string, unknown>[] = [];
  const pistas: Record<string, unknown>[] = [];
  const faturasComRelatorio: string[] = [];
  for (const r of relatorios) {
    const a = r.arquivo;
    const faturaId =
      a.escopo === "fatura" ? id.get(`${a.cartao}/${a.competencia}`) : null;
    if (a.escopo === "fatura" ? !faturaId : !meses.has(a.competencia)) continue;
    for (const t of r.textos)
      insights.push({
        ...t,
        competencia: a.competencia,
        escopo: a.escopo,
        fatura_id: faturaId,
        fonte_arquivo: r.nome,
      });
    if (faturaId) {
      faturasComRelatorio.push(faturaId);
      for (const p of r.pistas) pistas.push({ ...p, fatura_id: faturaId });
    }
  }
  const zero = "'00000000-0000-0000-0000-000000000000'::uuid";
  const insight = (
    await upsert(
      q,
      `insert into casa_fin.insight (competencia, escopo, fatura_id, tipo, tom, titulo, valor_rotulo,
         corpo_md, ordem, origem, fonte_arquivo, importacao_id)
         select x.competencia, x.escopo, x.fatura_id, x.tipo, x.tom, x.titulo, x.valor_rotulo,
                x.corpo_md, x.ordem, 'domus_md', x.fonte_arquivo, '${importacaoId}'::uuid
           from jsonb_to_recordset($1::jsonb) as x(competencia date, escopo text, fatura_id uuid,
                tipo text, tom text, titulo text, valor_rotulo text, corpo_md text, ordem int,
                fonte_arquivo text)
       on conflict (competencia, escopo, coalesce(fatura_id, ${zero}), tipo, ordem) do update set
         tom = excluded.tom, titulo = excluded.titulo, valor_rotulo = excluded.valor_rotulo,
         corpo_md = excluded.corpo_md, origem = excluded.origem,
         fonte_arquivo = excluded.fonte_arquivo, importacao_id = excluded.importacao_id,
         atualizado_em = now()
         where (insight.tom, insight.titulo, insight.valor_rotulo, insight.corpo_md, insight.origem,
                insight.fonte_arquivo)
           is distinct from (excluded.tom, excluded.titulo, excluded.valor_rotulo,
                excluded.corpo_md, excluded.origem, excluded.fonte_arquivo)
       returning (xmax = 0) as inserida`,
      insights,
    )
  ).contagem;
  // Texto que saiu do relatório sai do banco; o escrito no admin fica.
  insight.removidas = (
    await q(
      `delete from casa_fin.insight i
        where i.origem = 'domus_md'
          and not exists (select 1 from jsonb_to_recordset($1::jsonb) as x(competencia date,
                escopo text, fatura_id uuid, tipo text, ordem int)
                where x.competencia = i.competencia and x.escopo = i.escopo
                  and coalesce(x.fatura_id, ${zero}) = coalesce(i.fatura_id, ${zero})
                  and x.tipo = i.tipo and x.ordem = i.ordem)
        returning 1`,
      [JSON.stringify(insights)],
    )
  ).rows.length;
  // Pista: a do relatório para o item de mesma descrição e valor; nas faturas
  // com relatório, item fora da worklist fica sem pista.
  const pista = (
    await q(
      `with p as (select * from jsonb_to_recordset($1::jsonb)
                    as x(fatura_id uuid, descricao text, valor numeric, pista text)),
            alvo as (select i.id, (select p.pista from p where p.fatura_id = i.fatura_id
                       and p.descricao = i.descricao and p.valor = i.valor limit 1) as nova
                       from casa_fin.fatura_item i where i.fatura_id = any($2::uuid[]))
       update casa_fin.fatura_item i set pista = alvo.nova from alvo
        where alvo.id = i.id and i.pista is distinct from alvo.nova
       returning 1`,
      [JSON.stringify(pistas), faturasComRelatorio],
    )
  ).rows.length;
  return {
    insight,
    pista: { inseridas: 0, atualizadas: pista, removidas: 0 },
  };
}

// C12: a pista da worklist casa com um item da fatura. Aviso, não trava: os
// relatórios montados à mão até ago/26 mostram o total do contrato ou "(2×)",
// ou o item já foi identificado depois. Perder a pista não perde dado.
async function checarPistas(q: Q, relatorios: Relatorio[]): Promise<Checagem> {
  const { id } = await faturasDosRelatorios(q);
  const falhas: string[] = [];
  let total = 0;
  for (const r of relatorios) {
    const a = r.arquivo;
    const faturaId =
      a.escopo === "fatura" ? id.get(`${a.cartao}/${a.competencia}`) : null;
    if (!faturaId) continue;
    for (const p of r.pistas) {
      total++;
      const { rows } = await q(
        `select 1 from casa_fin.fatura_item where fatura_id = $1 and descricao = $2 and valor = $3 and pista = $4`,
        [faturaId, p.descricao, p.valor, p.pista],
      );
      // Só o arquivo e a posição: a descrição é dado da família.
      if (!rows.length) falhas.push(`${r.nome}#${r.pistas.indexOf(p) + 1}`);
    }
  }
  return {
    id: "C12 pistas da worklist casam com itens",
    ok: true,
    detalhe: `${total - falhas.length} de ${total} casaram${falhas.length ? `; aviso, sem item: ${falhas.join(", ")}` : ""}`,
  };
}

async function checar(
  q: Q,
  f: Fonte,
  domus: string | undefined,
): Promise<Checagem[]> {
  const out: Checagem[] = [];
  const registra = (id: string, falhas: string[], total: number) =>
    out.push({
      id,
      ok: falhas.length === 0,
      detalhe: falhas.length
        ? falhas.slice(0, 10).join("; ")
        : `${total} conferidos`,
    });
  const sq = <T>(sql: string) => f.sqlite.prepare(sql).all() as T[];

  // C1 e C2: por fatura.
  type PorFatura = {
    chave: string;
    consumo: string;
    n: string;
    soma: string;
    soma_pos: string;
    granularidade: string;
  };
  const pg1 = new Map(
    (
      await q(`select cc.codigo_origem || '|' || to_char(f.competencia, 'YYYY-MM') as chave,
                      f.consumo, f.granularidade, count(i.id) as n,
                      coalesce(sum(i.valor), 0) as soma,
                      coalesce(sum(i.valor) filter (where i.valor > 0), 0) as soma_pos
                 from casa_fin.fatura f
                 join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id
                 left join casa_fin.fatura_item i on i.fatura_id = f.id
                group by 1, 2, 3`)
    ).rows.map((r) => [String(r.chave), r as unknown as PorFatura]),
  );
  const sq1 = sq<{ chave: string; n: number; soma: number }>(
    `select f.banco || '/' || f.titular || '|' || f.comp as chave, count(i.id) as n,
            coalesce(sum(i.valor), 0) as soma
       from fatura f left join fatura_item i on i.fatura_id = f.id group by f.id`,
  );
  const c1: string[] = [];
  const c2: string[] = [];
  for (const s of sq1) {
    const p = pg1.get(s.chave);
    if (!p) {
      c2.push(`${s.chave}: fatura ausente`);
      continue;
    }
    if (p.granularidade === "itens" && !bate(p.consumo, p.soma_pos, 0.01))
      c1.push(
        `${s.chave}: consumo difere de Σ itens > 0 em ${dinheiro(Number(p.consumo) - Number(p.soma_pos))}`,
      );
    if (Number(p.n) !== s.n || !bate(p.soma, s.soma, 0.01))
      c2.push(`${s.chave}: itens ${p.n} × ${s.n}`);
  }
  if (pg1.size !== sq1.length) c2.push(`faturas ${pg1.size} × ${sq1.length}`);
  registra("C1 consumo = Σ itens > 0", c1, sq1.length);
  registra("C2 itens por fatura", c2, sq1.length);

  // C3: lançamentos por conta e competência.
  const pg3 = new Map(
    (
      await q(`select c.codigo_origem || '|' || to_char(l.competencia, 'YYYY-MM') as chave,
                      count(*) as n, sum(l.valor) as soma
                 from casa_fin.lancamento l join casa_fin.conta c on c.id = l.conta_id group by 1`)
    ).rows.map((r) => [String(r.chave), r]),
  );
  const sq3 = sq<{ chave: string; n: number; soma: number }>(
    "select conta || '|' || comp as chave, count(*) as n, sum(valor) as soma from lancamento group by 1",
  );
  const c3 = sq3
    .filter((s) => {
      const p = pg3.get(s.chave);
      return !p || Number(p.n) !== s.n || !bate(p.soma as string, s.soma, 0.01);
    })
    .map((s) => `${s.chave}: diverge`);
  if (pg3.size !== sq3.length) c3.push(`grupos ${pg3.size} × ${sq3.length}`);
  registra("C3 lançamentos por conta e mês", c3, sq3.length);

  // C4: v_cartao_mes.
  const campos4 = [
    "a_pagar",
    "consumo",
    "encargos",
    "divida_futura",
    "limite_usado",
    "limite_total",
  ];
  const pg4 = new Map(
    (
      await q(
        "select to_char(competencia, 'YYYY-MM') as comp, * from casa_fin.v_cartao_mes",
      )
    ).rows.map((r) => [String(r.comp), r]),
  );
  const sq4 = sq<Record<string, number | string | null>>(
    "select * from v_cartao_mes",
  );
  const c4: string[] = [];
  for (const s of sq4)
    for (const k of campos4)
      if (!bate(pg4.get(String(s.comp))?.[k] as string, s[k], 0.01))
        c4.push(`${s.comp}.${k}`);
  registra("C4 v_cartao_mes", c4, sq4.length);

  // C5: v_fechamento × fechamento.py --json (o mesmo número dos relatórios).
  if (!domus) {
    out.push({
      id: "C5 v_fechamento × fechamento.py",
      ok: false,
      detalhe: "sem --domus",
    });
  } else {
    const pg5 = new Map(
      (
        await q(
          "select to_char(competencia, 'YYYY-MM') as comp, * from casa_fin.v_fechamento",
        )
      ).rows.map((r) => [String(r.comp), r]),
    );
    const c5: string[] = [];
    const comps = [...new Set(f.lancamentos.map((l) => l.comp))].sort();
    for (const comp of comps) {
      const py = JSON.parse(
        execFileSync(
          "python3",
          ["-I", join(domus, "db", "fechamento.py"), comp, "--json"],
          {
            encoding: "utf8",
          },
        ),
      );
      const p = pg5.get(comp);
      if (!p) {
        c5.push(`${comp}: ausente`);
        continue;
      }
      const pares: [string, unknown, unknown, number][] = [
        ["deficit", p.deficit_operacional, py.deficit_operacional, 0.02],
        ["variacao", p.variacao_saldo, py.variacao_saldo, 0.02],
        ["poupanca", p.poupanca, py.financiamento.poupanca, 0.02],
        ["emprestimo", p.emprestimo, py.financiamento.emprestimo, 0.02],
        // a chave do reembolso no JSON do Domus leva um nome; acha pelo prefixo
        [
          "reembolso",
          p.reembolso,
          Object.entries(py.financiamento).find(([k]) =>
            k.startsWith("reembolso"),
          )?.[1],
          0.02,
        ],
        ["outros", p.financiamento_outros, py.financiamento.outros, 0.02],
        [
          "resultado_competencia",
          p.resultado_competencia,
          py.resultado_competencia,
          0.02,
        ],
        ["cobertura", p.cobertura, py.cobertura, 0.05],
      ];
      for (const [nome, a, b, tol] of pares)
        if (!bate(a as string, b as number, tol)) c5.push(`${comp}.${nome}`);
      if (Boolean(p.confere) !== Boolean(py.confere))
        c5.push(`${comp}.confere`);
    }
    registra("C5 v_fechamento × fechamento.py", c5, comps.length);
  }

  // C6: essencialidade, soma por competência e faixa (itens de consumo).
  const pg6 = new Map(
    (
      await q(`select to_char(f.competencia, 'YYYY-MM') || '|' || coalesce(i.essencialidade::text, 'nc') as chave,
                      sum(i.valor) as soma
                 from casa_fin.fatura_item i join casa_fin.fatura f on f.id = i.fatura_id
                where i.valor > 0 group by 1`)
    ).rows.map((r) => [String(r.chave), r.soma as string]),
  );
  const sq6 = sq<{ chave: string; soma: number }>(
    `select f.comp || '|' || coalesce(cast(i.essencial as text), 'nc') as chave, sum(i.valor) as soma
       from fatura_item i join fatura f on f.id = i.fatura_id where i.valor > 0 group by 1`,
  );
  const c6 = sq6
    .filter((s) => !bate(pg6.get(s.chave), s.soma, 0.01))
    .map((s) => s.chave);
  if (pg6.size !== sq6.length) c6.push(`faixas ${pg6.size} × ${sq6.length}`);
  registra("C6 essencialidade por faixa", c6, sq6.length);

  // C11: nada que tem categoria, dono ou cartão no SQLite fica sem no banco.
  // Em sequência: um pg.Client não aceita queries em paralelo.
  const semCat = await q(
    "select count(*) as n from casa_fin.fatura_item where categoria_id is null",
  );
  const semPessoa = await q(
    "select count(*) as n from casa_fin.fatura_item where pessoa_id is null",
  );
  const semCartao = await q(
    "select count(*) as n from casa_fin.fatura_item where cartao_id is null",
  );
  const semCatLanc = await q(
    "select count(*) as n from casa_fin.lancamento where categoria_id is null",
  );

  const esperado = (sql: string) => sq<{ n: number }>(sql)[0]?.n ?? 0;
  const c11: string[] = [];
  const confere11 = (nome: string, pgN: unknown, sqlite: number) => {
    if (Number((pgN as { rows: { n: string }[] }).rows[0].n) !== sqlite)
      c11.push(
        `${nome}: ${(pgN as { rows: { n: string }[] }).rows[0].n} × ${sqlite}`,
      );
  };
  confere11(
    "item sem categoria",
    semCat,
    esperado("select count(*) as n from fatura_item where categoria is null"),
  );
  confere11(
    "item sem pessoa",
    semPessoa,
    esperado(
      `select count(*) as n from fatura_item where pessoa is null or pessoa = '${SEM_PESSOA}'`,
    ),
  );
  confere11(
    "item sem cartão",
    semCartao,
    f.itens.filter((i) => !finalCartao(i.cartao)).length,
  );
  confere11(
    "lançamento sem categoria",
    semCatLanc,
    esperado("select count(*) as n from lancamento where categoria is null"),
  );
  registra("C11 categoria, pessoa e cartão não se perdem", c11, 4);

  return out;
}

async function main() {
  const { values } = parseArgs({
    options: {
      sqlite: { type: "string" },
      domus: { type: "string" },
      mapa: { type: "string" },
      apply: { type: "boolean", default: false },
      "gerar-mapa": { type: "string" },
    },
  });
  if (!values.sqlite) throw new Error("informe --sqlite <financeiro.db>");
  const dir = mkdtempSync(join(tmpdir(), "casa-etl-"));
  try {
    const fonte = lerFonte(values.sqlite, dir);

    if (values["gerar-mapa"]) {
      if (existsSync(values["gerar-mapa"]))
        throw new Error("o arquivo do mapa já existe; não sobrescrevo");
      writeFileSync(
        values["gerar-mapa"],
        JSON.stringify(
          rascunhoMapa(fonte.faturas, fonte.itens, fonte.lancamentos),
          null,
          2,
        ) + "\n",
        { mode: 0o600 },
      );
      console.log(
        `rascunho do mapa gravado; revise tipos, instituições, papéis e o padrão de reembolso`,
      );
      return;
    }

    if (!values.mapa)
      throw new Error("informe --mapa <mapa.json> (fora do git)");
    const mapa = JSON.parse(readFileSync(values.mapa, "utf8")) as Mapa;
    const faltas = faltasNoMapa(
      mapa,
      fonte.faturas,
      fonte.itens,
      fonte.lancamentos,
    );
    if (faltas.length)
      throw new Error(`o mapa não cobre: ${faltas.join(", ")}`);

    const url = process.env.CASA_ETL_DATABASE_URL;
    if (!url) throw new Error("defina CASA_ETL_DATABASE_URL (papel casa_etl)");
    const ca = process.env.CASA_ETL_DATABASE_CA;
    const client = new pg.Client({
      connectionString: url,
      ssl: /sslmode=disable/.test(url)
        ? false
        : ca
          ? { ca, rejectUnauthorized: true }
          : { rejectUnauthorized: false },
    });
    await client.connect();
    const q: Q = (text, params) => client.query(text, params);
    let sucesso = false;
    try {
      await q("begin");
      const { rows } = await q(
        `insert into casa_fin.importacao (fonte, descricao, sha256, ator)
         values ('domus_sqlite', 'carga do financeiro.db', $1, 'domus-etl') returning id`,
        [fonte.sha256],
      );
      const importacaoId = String(rows[0].id);
      const relatorios = values.domus ? lerRelatorios(values.domus) : [];
      const contagem = await carregar(q, fonte, mapa, importacaoId, relatorios);
      const checagens = await checar(q, fonte, values.domus);
      if (relatorios.length) checagens.push(await checarPistas(q, relatorios));
      // C10: rodar de novo na mesma transação não pode mudar nada.
      const segunda = await carregar(q, fonte, mapa, importacaoId, relatorios);
      checagens.push({
        id: "C10 idempotência",
        ok: semMudanca(segunda),
        detalhe: semMudanca(segunda)
          ? "2ª passada sem mudança"
          : JSON.stringify(segunda),
      });
      sucesso = checagens.every((c) => c.ok);
      const resumo = { contagem, checagens, sqlite_sha256: fonte.sha256 };
      await q(
        "update casa_fin.importacao set resumo = $1, status = $2, concluida_em = now() where id = $3",
        [
          JSON.stringify(resumo),
          values.apply ? "ok" : "simulada",
          importacaoId,
        ],
      );

      console.log(
        `modo: ${values.apply ? "APPLY" : "simulação (rollback no fim)"}`,
      );
      console.log("tabela              inseridas atualizadas removidas");
      for (const [t, x] of Object.entries(contagem))
        console.log(
          `${t.padEnd(20)}${String(x.inseridas).padStart(9)}${String(x.atualizadas).padStart(12)}${String(x.removidas).padStart(10)}`,
        );
      for (const ch of checagens)
        console.log(`${ch.ok ? "ok  " : "FALHA"} ${ch.id}: ${ch.detalhe}`);

      if (values.apply && sucesso) {
        await q("commit");
        console.log(`gravado. importacao ${importacaoId}`);
      } else {
        await q("rollback");
        console.log(
          sucesso
            ? "nada gravado (simulação)."
            : "checagem falhou: nada gravado.",
        );
      }
    } catch (e) {
      await q("rollback").catch(() => {});
      throw e;
    } finally {
      await client.end();
    }
    if (!sucesso) process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e: unknown) => {
  console.error(`erro: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
