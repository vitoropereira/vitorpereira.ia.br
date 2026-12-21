import { brl } from "@/features/financas/components/formato";
import { PAPEL } from "./faixas";
import { diaMes, mesCurto, mesLongo } from "./parametros";

// O relatório do mês (consolidado ou de uma fatura), no formato dos HTML do
// Domus (skill brain-invoice). As regras são as de
// memory/financeiro/scripts/fichas_core.py e consolidado_core.py: tudo que é
// número sai dos itens; só o texto escrito à mão (selo, atenção, sugestões,
// notas) vem de casa_fin.insight, carregado pelo casa:etl.

// Categorias que o relatório mostra juntas (MERGE e MERGE_C do Domus).
const MERGE_FATURA: Record<string, string> = {
  "📺 Assinaturas": "📺 Assinaturas / contas",
  "💊 Saúde / seguro": "💊 Saúde (+ seguro)",
  "💊 Saúde": "💊 Saúde (+ seguro)",
};
const MERGE_CONSOLIDADO: Record<string, string> = {
  ...MERGE_FATURA,
  "💼 Trabalho / educação": "💼 Trabalho (Vitor)",
  "💼 Trabalho / SaaS": "💼 Trabalho (Vitor)",
};
// Abertura padrão da skill quando o relatório do mês não escolheu outra.
const SUB_PADRAO = [
  "🚗 Carro / transporte",
  "🛒 Mercado",
  "🍔 Delivery + restaurantes",
];
const SEM_CATEGORIA = "Sem categoria";
const INVESTIGAR = "🕵️";
const ESTORNO = "CRED PARC LOJ";

export type FaturaMes = {
  id: string;
  cartaoContaId: string;
  apelido: string;
  papel: string | null;
  papelDesde: string | null; // AAAA-MM-DD
  vencimento: string; // AAAA-MM-DD
  totalPagar: number;
  consumo: number;
  juros: number;
  multa: number;
  limiteTotal: number | null;
  limiteUsado: number | null;
  saldoAberto: number | null;
};

export type ItemMes = {
  faturaId: string;
  data: string | null; // AAAA-MM-DD
  descricao: string;
  parcelaAtual: number | null;
  parcelaTotal: number | null;
  valor: number;
  mae: string | null;
  sub: string | null;
  pessoa: string | null; // null = sem dono
  centroCusto: string | null;
  final: string | null;
  pista: string | null;
  faixa: number | null;
};

export type Tom = "alerta" | "positivo" | "neutro";

export type Texto = {
  escopo: "consolidado" | "fatura";
  faturaId: string | null;
  tipo: string;
  tom: Tom;
  titulo: string | null;
  valorRotulo: string | null;
  corpo: string;
};

export type CategoriaAnterior = {
  cartaoContaId: string;
  mae: string | null;
  total: number;
};

export type Entrada = {
  mes: string; // AAAA-MM
  mesAnterior: string;
  faturaId: string | null; // null = consolidado
  faturas: FaturaMes[]; // do mês
  anteriores: FaturaMes[]; // do mês anterior
  itens: ItemMes[]; // do mês, todas as faturas
  categoriasAnteriores: CategoriaAnterior[];
  textos: Texto[];
};

export type Linha = { nome: string; total: number };
export type Kpi = { valor: number | null; nota: string };
export type LinhaInvestigar = {
  descricao: string;
  fatura: string;
  final: string | null;
  quando: string;
  parcelado: boolean;
  valor: number;
  pista: string | null;
};
export type ItemForaRegra = {
  descricao: string;
  quando: string;
  categoria: string;
  valor: number;
  nota: string;
  destino: string;
};
export type ResumoForaRegra = {
  fatura: string;
  papel: string;
  lancamentos: number;
  total: number;
  novo: number;
  antigo: number;
};

export type Relatorio = {
  consolidado: boolean;
  titulo: string;
  periodo: string;
  status: string | null;
  cabecalho: {
    totalPagar: number;
    vencimento: string;
    encargos: number;
    limitePct: number | null;
  };
  kpis: { gasto: Kpi; juros: Kpi; limite: Kpi; divida: Kpi };
  base: number;
  categorias: Linha[];
  subcategorias: {
    mae: string;
    total: number;
    linhas: Linha[];
    nota: string | null;
  }[];
  cartoes: Linha[];
  totalCartoes: number;
  pessoas: { nome: string; semDono: boolean; total: number; nota: string }[];
  casa: { total: number; nota: string };
  atencao: {
    tom: Tom;
    titulo: string | null;
    valor: string | null;
    corpo: string;
  }[];
  sugestoes: string[];
  notaPositiva: string | null;
  investigar: { linhas: LinhaInvestigar[]; total: number; anterior: number };
  foraRegra:
    | { tipo: "fatura"; papel: string; itens: ItemForaRegra[]; total: number }
    | { tipo: "consolidado"; linhas: ResumoForaRegra[] }
    | null;
  assinaturas: { item: string; tipo: string; valor: number }[];
  totalAPagar: number | null; // linha de total das assinaturas no consolidado
  comparativo: {
    linhas: { nome: string; anterior: number; atual: number }[];
    anterior: number;
  };
  parcelas: {
    meses: Linha[];
    soma: number;
    banco: number | null;
    nota: string | null;
  };
  faixas: { faixa: number | null; total: number }[];
  subtitulos: Record<string, string>;
};

const soma = (xs: number[]) =>
  Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

export const percentual = (v: number, t: number) =>
  t
    ? `${((v / t) * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
    : "—";

function somaPor<T>(xs: T[], chave: (x: T) => string, valor: (x: T) => number) {
  const m = new Map<string, number>();
  for (const x of xs) m.set(chave(x), (m.get(chave(x)) ?? 0) + valor(x));
  return [...m]
    .map(([nome, total]) => ({ nome, total: Math.round(total * 100) / 100 }))
    .sort((a, b) => b.total - a.total);
}

const mesSeguinte = (mes: string, k: number) => {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

const quando = (i: ItemMes) =>
  `${diaMes(i.data)}${i.parcelaAtual ? ` · parc. ${i.parcelaAtual}/${i.parcelaTotal}` : ""}`;

const variacao = (
  atual: number,
  anterior: number | null | undefined,
  contra: string,
) => {
  if (!anterior) return "";
  const d = atual - anterior;
  const p = (d / anterior) * 100;
  return `${d <= 0 ? "↓" : "↑"} ${brl(Math.abs(d))} contra ${contra} (${d <= 0 ? "−" : "+"}${Math.abs(p).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)`;
};

// Parcelas já contratadas, mês a mês (projecao() do Domus): parcelas
// distintas do mesmo contrato no ciclo = antecipação (vale a maior); a mesma
// parcela repetida = contratos gêmeos. Contrato com o valor de um crédito
// "CRED PARC LOJ" saiu do saldo do banco (estorno) e sai daqui também.
export function projecao(itens: ItemMes[]): number[] {
  const estornos = new Set(
    itens
      .filter((i) => i.valor < 0 && i.descricao.includes(ESTORNO))
      .map((i) => (-i.valor).toFixed(2)),
  );
  const grupos = new Map<string, { y: number; v: number; xs: number[] }>();
  for (const i of itens) {
    if (
      !i.parcelaAtual ||
      !i.parcelaTotal ||
      i.valor <= 0 ||
      estornos.has(i.valor.toFixed(2))
    )
      continue;
    const k = JSON.stringify([i.descricao, i.parcelaTotal, i.valor.toFixed(2)]);
    const g = grupos.get(k) ?? { y: i.parcelaTotal, v: i.valor, xs: [] };
    g.xs.push(i.parcelaAtual);
    grupos.set(k, g);
  }
  const pm: number[] = [];
  for (const { y, v, xs } of grupos.values()) {
    const mx = Math.max(...xs);
    const n = xs.filter((x) => x === mx).length;
    for (let j = 0; j < y - mx; j++) pm[j] = (pm[j] ?? 0) + v * n;
  }
  return Array.from(pm, (v) => Math.round((v ?? 0) * 100) / 100);
}

// 🚦 Fora da regra (CARTOES.md do Domus): o papel vale para fatura que vence
// a partir da data da regra. Juros, IOF, pagamentos e dívida do próprio
// cartão ficam fora.
function foraDaRegra(
  f: FaturaMes,
  itens: ItemMes[],
  destinos: { trabalho: string; casa: string },
  mae: (nome: string | null) => string,
) {
  if (!f.papel || !f.papelDesde || f.vencimento < f.papelDesde) return null;
  const out: ItemForaRegra[] = [];
  for (const i of itens) {
    const cc = i.centroCusto;
    if (cc === "interno" || cc === "divida") continue;
    let nota: string;
    if (f.papel === "trabalho" && cc !== "trabalho")
      nota =
        cc === "naosei"
          ? "a identificar — conferir o papel"
          : "pessoal/casa no cartão de trabalho";
    else if (f.papel === "casa_pessoal" && cc === "trabalho")
      nota = "trabalho no cartão da casa";
    else if (f.papel === "nao_usar")
      nota = "compra/assinatura nova neste cartão";
    else continue;
    if (i.parcelaAtual && i.parcelaAtual > 1)
      nota = "parcela antiga — fica até acabar";
    out.push({
      descricao: i.descricao,
      quando: quando(i),
      categoria: mae(i.mae),
      valor: i.valor,
      nota,
      destino: cc === "trabalho" ? destinos.trabalho : destinos.casa,
    });
  }
  return out;
}

export function montarRelatorio(e: Entrada): Relatorio | null {
  const consolidado = e.faturaId == null;
  const faturas = consolidado
    ? e.faturas
    : e.faturas.filter((f) => f.id === e.faturaId);
  if (faturas.length === 0) return null;
  const ids = new Set(faturas.map((f) => f.id));
  const contas = new Set(faturas.map((f) => f.cartaoContaId));
  const apelido = new Map(e.faturas.map((f) => [f.id, f.apelido]));
  const doEscopo = e.itens.filter((i) => ids.has(i.faturaId));
  const its = doEscopo.filter((i) => i.valor > 0);
  const merge = consolidado ? MERGE_CONSOLIDADO : MERGE_FATURA;
  const mae = (nome: string | null) =>
    nome ? (merge[nome] ?? nome) : SEM_CATEGORIA;
  const base = soma(its.map((i) => i.valor));
  const anteriores = e.anteriores.filter((f) => contas.has(f.cartaoContaId));
  const contra = mesCurto(e.mesAnterior);

  const textos = e.textos.filter((t) =>
    consolidado
      ? t.escopo === "consolidado"
      : t.escopo === "fatura" && t.faturaId === e.faturaId,
  );
  const vaga = (titulo: string) =>
    textos.find((t) => t.tipo === "nota_kpi" && t.titulo === titulo)?.corpo ??
    null;
  const subtitulos: Record<string, string> = {};
  for (const t of textos)
    if (t.tipo === "nota_kpi" && t.titulo?.startsWith("secao:"))
      subtitulos[t.titulo.slice(6)] = t.corpo;

  // Cabeçalho e KPIs: números do banco (tabela fatura).
  const totalPagar = soma(faturas.map((f) => f.totalPagar));
  const encargos = soma(faturas.map((f) => f.juros + f.multa));
  const comLimite = faturas.filter(
    (f) => f.limiteTotal != null && f.limiteUsado != null,
  );
  const limiteTotal = soma(comLimite.map((f) => f.limiteTotal!));
  const limiteUsado = soma(comLimite.map((f) => f.limiteUsado!));
  const limitePct = limiteTotal ? limiteUsado / limiteTotal : null;
  const comSaldo = faturas.filter((f) => f.saldoAberto != null);
  const saldo = comSaldo.length
    ? soma(comSaldo.map((f) => f.saldoAberto!))
    : null;
  const antes = (k: (f: FaturaMes) => number | null) =>
    anteriores.length ? soma(anteriores.map((f) => k(f) ?? 0)) : null;
  const vencs = [...new Set(faturas.map((f) => diaMes(f.vencimento)))].sort();

  // Categorias, como no donut.
  const categorias = somaPor(
    its,
    (i) => mae(i.mae),
    (i) => i.valor,
  );

  // Subcategorias: as que o relatório do mês abriu; sem relatório, o padrão.
  const escolhidas = textos
    .filter((t) => t.tipo === "nota_kpi" && t.titulo?.startsWith("sub:"))
    .map((t) => t.titulo!.slice(4));
  const anteriorPorMae = new Map(
    somaPor(
      e.categoriasAnteriores.filter((c) => contas.has(c.cartaoContaId)),
      (c) => mae(c.mae),
      (c) => c.total,
    ).map((l) => [l.nome, l.total]),
  );
  const subcategorias = (escolhidas.length ? escolhidas : SUB_PADRAO).flatMap(
    (m) => {
      const linhas = somaPor(
        its.filter((i) => mae(i.mae) === m),
        (i) => i.sub ?? "Outros",
        (i) => i.valor,
      );
      if (!linhas.length) return [];
      const total = soma(linhas.map((l) => l.total));
      const ant = anteriorPorMae.get(m);
      return [
        {
          mae: m,
          total,
          linhas,
          nota:
            vaga(`sub:${m}`) ??
            (ant
              ? `${brl(total)}, contra ${brl(ant)} em ${contra} (${total - ant <= 0 ? "−" : "+"}${brl(Math.abs(total - ant))}).`
              : null),
        },
      ];
    },
  );

  // Gasto por cartão: no consolidado, cada fatura pelo valor a pagar; na
  // fatura, cada final de cartão pelo consumo.
  const cartoes = consolidado
    ? faturas
        .map((f) => ({ nome: f.apelido, total: f.totalPagar }))
        .sort((a, b) => b.total - a.total)
    : somaPor(
        its,
        (i) => (i.final ? `…${i.final}` : "sem cartão"),
        (i) => i.valor,
      );

  // Pessoas: o que é claramente de alguém; "Casa" é o compartilhado.
  const porPessoa = somaPor(
    its,
    (i) => i.pessoa ?? "",
    (i) => i.valor,
  );
  const pessoas = porPessoa
    .filter((p) => p.nome !== "Casa")
    .map((p) => {
      const semDono = p.nome === "";
      const nome = semDono ? "Sem dono" : p.nome;
      const n = its.filter((i) => (i.pessoa ?? "") === p.nome).length;
      return {
        nome,
        semDono,
        total: p.total,
        nota: vaga(`pessoa:${nome}`) ?? `${n} lançamento${n > 1 ? "s" : ""}`,
      };
    });
  const casaTotal = porPessoa.find((p) => p.nome === "Casa")?.total ?? 0;

  // Worklist: tudo que caiu em "Não sei".
  const wl = its.filter((i) => i.mae?.startsWith(INVESTIGAR));
  const ordemData = (i: ItemMes) => i.data ?? "";
  const linhasWl = (
    consolidado
      ? [...wl].sort(
          (a, b) =>
            Number(!!a.parcelaAtual) - Number(!!b.parcelaAtual) ||
            ordemData(a).localeCompare(ordemData(b)),
        )
      : [
          ...wl
            .filter((i) => !i.parcelaAtual)
            .sort(
              (a, b) =>
                ordemData(a).localeCompare(ordemData(b)) || b.valor - a.valor,
            ),
          ...wl
            .filter((i) => i.parcelaAtual)
            .sort((a, b) => ordemData(a).localeCompare(ordemData(b))),
        ]
  ).map((i) => ({
    descricao: i.descricao,
    fatura: apelido.get(i.faturaId) ?? "",
    final: i.final,
    quando: quando(i),
    parcelado: !!i.parcelaAtual,
    valor: i.valor,
    pista: i.pista,
  }));
  const wlAnterior = soma(
    e.categoriasAnteriores
      .filter(
        (c) => contas.has(c.cartaoContaId) && c.mae?.startsWith(INVESTIGAR),
      )
      .map((c) => c.total),
  );

  // Fora da regra.
  const destinos = {
    trabalho:
      e.faturas.find((f) => f.papel === "trabalho")?.apelido ??
      "cartão de trabalho",
    casa:
      e.faturas.find((f) => f.papel === "casa_pessoal")?.apelido ??
      "cartão da casa",
  };
  const antiga = (x: ItemForaRegra) => x.nota.startsWith("parcela antiga");
  let foraRegra: Relatorio["foraRegra"] = null;
  if (consolidado) {
    const linhas = faturas.flatMap((f) => {
      const fr = foraDaRegra(
        f,
        its.filter((i) => i.faturaId === f.id),
        destinos,
        mae,
      );
      if (!fr) return [];
      return [
        {
          fatura: f.apelido,
          papel: PAPEL[f.papel!] ?? f.papel!,
          lancamentos: fr.length,
          total: soma(fr.map((x) => x.valor)),
          novo: soma(fr.filter((x) => !antiga(x)).map((x) => x.valor)),
          antigo: soma(fr.filter(antiga).map((x) => x.valor)),
        },
      ];
    });
    if (linhas.length) foraRegra = { tipo: "consolidado", linhas };
  } else {
    const fr = foraDaRegra(faturas[0], its, destinos, mae);
    if (fr)
      foraRegra = {
        tipo: "fatura",
        papel: PAPEL[faturas[0].papel!] ?? faturas[0].papel!,
        itens: fr,
        total: soma(fr.map((x) => x.valor)),
      };
  }

  // Assinaturas: na fatura, os lançamentos 📺; no consolidado, quem vence quando.
  const assinaturas = consolidado
    ? [...faturas]
        .sort((a, b) => b.totalPagar - a.totalPagar)
        .map((f) => ({
          item: f.apelido,
          tipo: `Venc. ${diaMes(f.vencimento)}${f.limiteTotal && f.limiteUsado != null ? ` · limite ${percentual(f.limiteUsado, f.limiteTotal)}` : ""}`,
          valor: f.totalPagar,
        }))
    : its
        .filter((i) => i.mae?.startsWith("📺"))
        .map((i) => ({
          item: `${i.descricao}${i.parcelaAtual ? ` (parc. ${i.parcelaAtual}/${i.parcelaTotal})` : ""}`,
          tipo: i.sub ?? "Recorrente",
          valor: i.valor,
        }));

  // Comparativo: categoria a categoria contra o mês anterior.
  const atualPorMae = new Map(categorias.map((c) => [c.nome, c.total]));
  const nomes = [...new Set([...atualPorMae.keys(), ...anteriorPorMae.keys()])];
  const comparativo = {
    linhas: nomes
      .map((nome) => ({
        nome,
        anterior: anteriorPorMae.get(nome) ?? 0,
        atual: atualPorMae.get(nome) ?? 0,
      }))
      .sort(
        (a, b) => Math.max(b.atual, b.anterior) - Math.max(a.atual, a.anterior),
      ),
    anterior: soma([...anteriorPorMae.values()]),
  };

  // Parcelas futuras: soma das projeções de cada fatura.
  const projecoes = faturas.map((f) =>
    projecao(doEscopo.filter((i) => i.faturaId === f.id)),
  );
  const n = Math.max(0, ...projecoes.map((p) => p.length));
  const meses = Array.from({ length: n }, (_, j) => ({
    nome: mesCurto(mesSeguinte(e.mes, j + 1)),
    total: soma(projecoes.map((p) => p[j] ?? 0)),
  }));

  const faixas = somaPor(
    its,
    (i) => String(i.faixa),
    (i) => i.valor,
  ).map((l) => ({
    faixa: l.nome === "null" ? null : Number(l.nome),
    total: l.total,
  }));

  const ultimaParcela = meses.at(-1)?.nome;
  const mesTitulo = mesLongo(e.mes);
  return {
    consolidado,
    titulo: consolidado ? "Consolidado da casa" : faturas[0].apelido,
    periodo: `${consolidado ? `${faturas.length} faturas · ` : ""}${mesTitulo[0].toUpperCase()}${mesTitulo.slice(1)} (venc. ${vencs.join(" e ")})`,
    status: textos.find((t) => t.tipo === "status")?.corpo ?? null,
    cabecalho: {
      totalPagar,
      vencimento: vencs.join(" e "),
      encargos,
      limitePct,
    },
    kpis: {
      gasto: {
        valor: base,
        nota:
          vaga("kpi:Gasto do mês") ??
          variacao(
            base,
            antes((f) => f.consumo),
            contra,
          ),
      },
      juros: {
        valor: encargos,
        nota:
          vaga("kpi:Juros / encargos") ??
          (anteriores.length
            ? `era ${brl(antes((f) => f.juros + f.multa)!)}`
            : ""),
      },
      limite: {
        valor: limitePct,
        nota:
          vaga("kpi:Limite usado") ??
          (limiteTotal
            ? `${brl(limiteTotal - limiteUsado)} livres de ${brl(limiteTotal)}`
            : "sem limite informado"),
      },
      divida: {
        valor: saldo,
        nota:
          vaga("kpi:Dívida parcelada futura") ??
          [
            anteriores.length ? `era ${brl(antes((f) => f.saldoAberto)!)}` : "",
            ultimaParcela ? `acaba ${ultimaParcela}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
      },
    },
    base,
    categorias,
    subcategorias,
    cartoes,
    totalCartoes: soma(cartoes.map((c) => c.total)),
    pessoas,
    casa: {
      total: casaTotal,
      nota: vaga("pessoa:Casa") ?? "o resto, compartilhado",
    },
    atencao: textos
      .filter((t) => t.tipo === "atencao")
      .map((t) => ({
        tom: t.tom,
        titulo: t.titulo,
        valor: t.valorRotulo,
        corpo: t.corpo,
      })),
    sugestoes: textos
      .filter((t) => t.tipo === "recomendacao")
      .map((t) => t.corpo),
    notaPositiva: textos.find((t) => t.tipo === "nota_positiva")?.corpo ?? null,
    investigar: {
      linhas: linhasWl,
      total: soma(wl.map((i) => i.valor)),
      anterior: wlAnterior,
    },
    foraRegra,
    assinaturas,
    totalAPagar: consolidado ? totalPagar : null,
    comparativo,
    parcelas: {
      meses,
      soma: soma(meses.map((m) => m.total)),
      banco: saldo,
      nota: vaga("parcelas"),
    },
    faixas,
    subtitulos,
  };
}
