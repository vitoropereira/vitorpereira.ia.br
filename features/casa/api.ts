import { createHash, timingSafeEqual } from "node:crypto";
import { alertasDe } from "./alertas";
import { casaConfigurado, getCasaDb, type Query } from "./db";
import { chaveLinha, conciliar, lerOrcamento, montarMes } from "./orcamento";
import { lerGuardar } from "./previsoes";

// API só de leitura dos dados da casa para o agente do dono (/api/financas/*).
// Um token próprio (CASA_API_TOKEN), sem relação com o login do /admin.

const hash = (s: string) => createHash("sha256").update(s).digest();

export function tokenValido(
  authorization: string | null,
  esperado = process.env.CASA_API_TOKEN,
): boolean {
  // Sem env, ou com token curto demais, ninguém entra.
  if (!esperado || esperado.length < 32) return false;
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  return token != null && timingSafeEqual(hash(token), hash(esperado));
}

const json = (corpo: unknown, status = 200) =>
  Response.json(corpo, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;

// Token e mês conferidos antes de qualquer query; `null` = não encontrado.
export async function responder(
  request: Request,
  ler: (q: Query, mes: string | undefined) => Promise<object | null>,
): Promise<Response> {
  if (!tokenValido(request.headers.get("authorization")))
    return json({ erro: "não autorizado" }, 401);
  const mes = new URL(request.url).searchParams.get("mes") ?? undefined;
  if (mes != null && !MES.test(mes))
    return json({ erro: "mes deve ser AAAA-MM" }, 400);
  if (!casaConfigurado()) return json({ erro: "banco não configurado" }, 503);
  try {
    const dados = await ler(getCasaDb().query, mes);
    return dados ? json(dados) : json({ erro: "mês fora da janela" }, 404);
  } catch {
    // Sem detalhe: a mensagem do pg pode citar dado.
    return json({ erro: "não foi possível ler os dados agora" }, 500);
  }
}

// CPF, CNPJ, conta, telefone e e-mail vêm colados na descrição do banco.
export const mascarar = (s: string | null) =>
  s
    ?.replace(/\S+@\S+/g, "***")
    .replace(/\d{2,3}\.\d{3}\.\d{3}(\/\d{4})?-\d{2}/g, "***")
    .replace(/\d{5,}/g, "***") ?? null;

export async function orcamentoApi(q: Query, pedido: string | undefined) {
  const [o, guardar] = await Promise.all([
    lerOrcamento(q, pedido),
    lerGuardar(q),
  ]);
  // A tela cai no mês corrente; aqui responder outro mês enganaria o agente.
  if (pedido && o.mes !== pedido) return null;
  const m = montarMes(o.linhas, guardar);
  const situacoes = conciliar(o.mes, o.linhas, o.base);
  const linha = (l: (typeof o.linhas)[number]) => ({
    descricao: l.descricao,
    previsto: l.previsto,
    realizado: l.realizado,
    certeza: l.certeza,
    situacao: situacoes[chaveLinha(l)]?.status ?? null,
  });
  return {
    mes: o.mes,
    mesAtual: o.atual,
    mesesDisponiveis: o.meses.map((x) => x.mes),
    extratoCarregadoAte: o.base.carregadoAte,
    sobra: m.sobra,
    guardar,
    blocos: m.blocos.map((b) => ({
      titulo: b.titulo,
      tipo: b.saida ? "saida" : "entrada",
      total: b.total,
      linhas: b.linhas.map(linha),
    })),
    excecoes: m.excecoes.map((l) => ({
      tipo: l.grupo === "excecao_entrada" ? "entrada" : "saida",
      ...linha(l),
    })),
    avisosDoMes: m.avisos,
    alertasDeAgora: (await alertasDe(q, o, guardar)).map((a) => ({
      nivel: a.nivel,
      texto: a.texto.replaceAll("**", ""),
    })),
  };
}

// Gastos que pesam no mês: Pix e boletos do extrato e as compras das faturas
// que VENCEM nele, a mesma regra do Orçamento (0010).
export async function gastosApi(q: Query, mes: string) {
  const [faturas, compras, extrato] = await Promise.all([
    q<{ cartao: string; vencimento: string; total: string }>(
      `select cc.apelido as cartao, to_char(f.vencimento, 'YYYY-MM-DD') as vencimento,
              f.total_pagar as total
         from casa_fin.fatura f
         join casa_fin.cartao_conta cc on cc.id = f.cartao_conta_id
        where date_trunc('month', f.vencimento) = to_date($1, 'YYYY-MM')
        order by f.vencimento, cc.apelido`,
      [mes],
    ),
    q<{
      data: string | null;
      descricao: string;
      parcela: string | null;
      valor: string;
      categoria: string | null;
      pessoa: string | null;
      cartao: string;
    }>(
      `select to_char(i.data_compra, 'YYYY-MM-DD') as data, i.descricao,
              i.parcela_atual || '/' || i.parcela_total as parcela, i.valor,
              coalesce(m.nome, c.nome) as categoria, p.nome as pessoa, cc.apelido as cartao
         from casa_fin.v_item i
         join casa_fin.fatura f on f.id = i.fatura_id
         join casa_fin.cartao_conta cc on cc.id = i.cartao_conta_id
         left join casa_fin.categoria c on c.id = i.categoria_id
         left join casa_fin.categoria m on m.id = c.pai_id
         left join casa_fin.pessoa p on p.id = i.pessoa_id
        where date_trunc('month', f.vencimento) = to_date($1, 'YYYY-MM')
          -- pagamento da fatura anterior não é compra; estorno (negativo) fica
          and not (i.valor < 0 and i.centro_custo is not distinct from 'interno')
        order by i.data_compra nulls last, i.descricao`,
      [mes],
    ),
    q<{
      data: string;
      descricao: string;
      contraparte: string | null;
      valor: string;
      categoria: string | null;
      conta: string;
    }>(
      `select to_char(l.data, 'YYYY-MM-DD') as data, l.descricao, l.contraparte,
              -l.valor as valor, coalesce(m.nome, c.nome) as categoria, k.apelido as conta
         from casa_fin.v_lancamento l
         join casa_fin.conta k on k.id = l.conta_id
         left join casa_fin.categoria c on c.id = l.categoria_id
         left join casa_fin.categoria m on m.id = c.pai_id
        where l.competencia = to_date($1, 'YYYY-MM') and l.valor < 0
          and l.fluxo in ('despesa', 'sem_nome')
        order by l.data, l.descricao`,
      [mes],
    ),
  ]);
  return {
    mes,
    faturasQueVencemNoMes: faturas.rows.map((r) => ({
      ...r,
      total: Number(r.total),
    })),
    comprasDessasFaturas: compras.rows.map((r) => ({
      ...r,
      descricao: mascarar(r.descricao),
      valor: Number(r.valor),
    })),
    pixEBoletos: extrato.rows.map((r) => ({
      ...r,
      descricao: mascarar(r.descricao),
      contraparte: mascarar(r.contraparte),
      valor: Number(r.valor),
    })),
  };
}
