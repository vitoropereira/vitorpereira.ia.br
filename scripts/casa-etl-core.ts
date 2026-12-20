import { createHash } from "node:crypto";

// Núcleo puro do ETL Domus → casa_fin (scripts/casa-etl.ts). Sem banco aqui:
// só as regras de transformação, para o teste cobrir sem dado real.

export type LinhaFatura = {
  id: number;
  banco: string;
  titular: string;
  comp: string;
  vencimento: string;
  total_pagar: number;
  consumo: number;
  juros: number;
  multa: number;
  limite_total: number | null;
  limite_usado: number | null;
  saldo_aberto: number | null;
};

export type LinhaItem = {
  id: number;
  fatura_id: number;
  cartao: string | null;
  data: string | null;
  desc: string;
  parcela_x: number | null;
  parcela_y: number | null;
  valor: number;
  categoria: string | null;
  subcategoria: string | null;
  pessoa: string | null;
  centro_custo: string | null;
  essencial: number | null;
  essencial_nota: string | null;
};

export type LinhaLancamento = {
  id: number;
  conta: string;
  titular: string;
  comp: string;
  data: string;
  desc: string;
  detalhe: string | null;
  valor: number;
  categoria: string | null;
  fluxo: string | null;
  essencial: number | null;
  essencial_nota: string | null;
};

export type TipoPessoa = "titular" | "dependente" | "coletivo" | "terceiro";

// Mora fora do git (o repo é público): nomes de exibição e o que o SQLite não
// sabe (tipo de conta, papel do cartão).
export type Mapa = {
  pessoas: Record<string, TipoPessoa>;
  contas: Record<
    string,
    { instituicao: string; tipo: string; apelido: string; final?: string }
  >;
  cartao_contas: Record<
    string,
    {
      instituicao: string;
      apelido: string;
      papel: string | null;
      papel_desde: string | null;
    }
  >;
  cartoes?: Record<string, { usuario?: string }>;
  competencia_status?: Record<string, Record<string, string>>;
  // Trecho da categoria que o fechamento.py conta como reembolso de terceiro.
  interno_reembolso_padrao: string;
};

export const SEM_PESSOA = "—";

// Real do SQLite → centavos inteiros, sem o ruído do float (0.1 + 0.2) e
// arredondando metade para longe do zero nos dois sinais.
export const centavos = (v: number) =>
  Math.sign(v) * Math.round(Math.abs(v) * 100);
export const dinheiro = (v: number) => (centavos(v) / 100).toFixed(2);

export const competencia = (comp: string) => {
  if (!/^\d{4}-\d{2}$/.test(comp)) throw new Error(`competência inválida`);
  return `${comp}-01`;
};

export const codigoCartaoConta = (f: Pick<LinhaFatura, "banco" | "titular">) =>
  `${f.banco}/${f.titular}`;

// O SQLite guarda o cartão em formatos diversos ("1234", "5364****1234"):
// fica só com os 4 últimos dígitos, nunca o número.
export function finalCartao(cartao: string | null): string | null {
  const digitos = (cartao ?? "").replace(/\D/g, "");
  return digitos.length >= 4 ? digitos.slice(-4) : null;
}

// Parte dos itens vem só com "DD/MM" (compra parcelada antiga). O ano é o da
// competência, ou o anterior se o mês da compra vem depois do da competência.
export function dataCompra(data: string | null, comp: string): string | null {
  if (!data) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(data)) return data;
  const m = /^(\d{2})\/(\d{2})$/.exec(data);
  if (!m) throw new Error(`data de compra em formato desconhecido`);
  const [ano, mesComp] = comp.split("-").map(Number);
  const mes = Number(m[2]);
  return `${mes > mesComp ? ano - 1 : ano}-${m[2]}-${m[1]}`;
}

// Mesma ordem de decisão das somas do fechamento.py: empréstimo vence
// poupança; poupança olha categoria OU descrição.
export function internoTipo(
  categoria: string | null,
  desc: string,
  padraoReembolso: string,
): "emprestimo" | "poupanca" | "reembolso" | "transferencia" | "outros" {
  const cat = categoria ?? "";
  if (cat.includes("Empréstimo")) return "emprestimo";
  if (/aplica/i.test(cat) || /poupan/i.test(desc)) return "poupanca";
  if (padraoReembolso && cat.includes(padraoReembolso)) return "reembolso";
  if (/pareada/i.test(cat)) return "transferencia";
  return "outros";
}

// Chave estável sem id do SQLite (o Domus apaga e reinsere). Linhas idênticas
// legítimas (contratos gêmeos) ganham a posição no grupo, na ordem do id.
export function chavesDeOrigem<T extends { id: number }>(
  linhas: T[],
  partes: (l: T) => (string | number | null)[],
): Map<number, string> {
  const vistos = new Map<string, number>();
  const chaves = new Map<number, string>();
  for (const l of [...linhas].sort((a, b) => a.id - b.id)) {
    const base = JSON.stringify(partes(l));
    const n = vistos.get(base) ?? 0;
    vistos.set(base, n + 1);
    chaves.set(l.id, createHash("sha256").update(`${base}#${n}`).digest("hex"));
  }
  return chaves;
}

export const partesItem =
  (faturas: Map<number, LinhaFatura>) =>
  (i: LinhaItem): (string | number | null)[] => {
    const f = faturas.get(i.fatura_id)!;
    return [
      "fatura_item",
      codigoCartaoConta(f),
      f.comp,
      i.data,
      i.desc,
      i.parcela_x,
      i.parcela_y,
      centavos(i.valor),
    ];
  };

export const partesLancamento = (l: LinhaLancamento) => [
  "lancamento",
  l.conta,
  l.comp,
  l.data,
  l.desc,
  l.detalhe,
  centavos(l.valor),
];

// O que o SQLite tem e o mapa não cobre. Valor sem entrada aborta a carga:
// o ETL não inventa nome nem papel.
export function faltasNoMapa(
  mapa: Mapa,
  faturas: LinhaFatura[],
  itens: LinhaItem[],
  lancamentos: LinhaLancamento[],
): string[] {
  const faltas = new Set<string>();
  for (const l of lancamentos) {
    if (!mapa.contas[l.conta]) faltas.add(`contas.${l.conta}`);
    if (!mapa.pessoas[l.titular]) faltas.add(`pessoas.${l.titular}`);
  }
  for (const f of faturas) {
    if (!mapa.cartao_contas[codigoCartaoConta(f)])
      faltas.add(`cartao_contas.${codigoCartaoConta(f)}`);
    if (!mapa.pessoas[f.titular]) faltas.add(`pessoas.${f.titular}`);
  }
  for (const i of itens) {
    if (i.pessoa && i.pessoa !== SEM_PESSOA && !mapa.pessoas[i.pessoa])
      faltas.add(`pessoas.${i.pessoa}`);
  }
  return [...faltas].sort();
}

// Rascunho para revisão humana: tudo que precisa de decisão vem marcado.
export function rascunhoMapa(
  faturas: LinhaFatura[],
  itens: LinhaItem[],
  lancamentos: LinhaLancamento[],
): Mapa {
  const titulares = new Set([
    ...lancamentos.map((l) => l.titular),
    ...faturas.map((f) => f.titular),
  ]);
  const pessoas: Mapa["pessoas"] = {};
  for (const t of titulares) pessoas[t] = "titular";
  for (const i of itens) {
    if (!i.pessoa || i.pessoa === SEM_PESSOA || pessoas[i.pessoa]) continue;
    pessoas[i.pessoa] = i.pessoa === "Casa" ? "coletivo" : "dependente";
  }
  const contas: Mapa["contas"] = {};
  for (const l of lancamentos)
    contas[l.conta] ??= {
      instituicao: l.conta,
      tipo: "corrente",
      apelido: `${l.conta} ${l.titular}`,
    };
  const cartao_contas: Mapa["cartao_contas"] = {};
  for (const f of faturas)
    cartao_contas[codigoCartaoConta(f)] ??= {
      instituicao: f.banco,
      apelido: `${f.banco} ${f.titular}`,
      papel: null,
      papel_desde: null,
    };
  return { pessoas, contas, cartao_contas, interno_reembolso_padrao: "" };
}

export type Contagem = {
  inseridas: number;
  atualizadas: number;
  removidas: number;
};

export const semMudanca = (c: Record<string, Contagem>) =>
  Object.values(c).every(
    (x) => x.inseridas === 0 && x.atualizadas === 0 && x.removidas === 0,
  );

// Compara dois números de dinheiro (podem vir null, como no SQLite).
export const bate = (
  a: number | string | null | undefined,
  b: number | string | null | undefined,
  tolerancia: number,
) => {
  if (a == null || b == null) return a == null && b == null;
  return Math.abs(Number(a) - Number(b)) <= tolerancia + 1e-9;
};
