import { brl } from "@/features/financas/components/formato";
import { FAIXAS, ehCortavel } from "../faixas";
import { mesCurto } from "../parametros";
import { percentual, type Relatorio as Dados, type Tom } from "../relatorio";

// O relatório do mês no desenho dos HTML do Domus (skill brain-invoice):
// cabeçalho laranja, KPIs, donut, barras, cards de atenção, worklist,
// fora da regra, comparativo, sugestões e parcelas futuras. Funciona no tema
// claro e no escuro; o laranja é o mesmo dos relatórios.

const LARANJA = "#ff7a00";
const CORES = [
  LARANJA,
  "#0ea5e9",
  "#a855f7",
  "#10b981",
  "#f59e0b",
  "#6366f1",
  "#14b8a6",
  "#ef4444",
  "#94a3b8",
  "#f472b6",
  "#84cc16",
  "#f97316",
  "#0891b2",
  "#7c3aed",
];
// Cor estável por pessoa, sem nome no código: o repo é público.
const corPessoa = (nome: string) =>
  CORES[
    1 +
      ([...nome].reduce((h, c) => h + c.charCodeAt(0), 0) % (CORES.length - 1))
  ];

const pctLimite = (v: number | null) =>
  v == null
    ? "—"
    : `${(v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// Texto do relatório: só **negrito** e quebra de linha. Nada vira HTML.
export function Md({ texto }: { texto: string }) {
  return texto.split("\n").map((linha, i) => (
    <span key={i}>
      {i > 0 && <br />}
      {linha
        .split(/(\*\*[^*]+\*\*)/)
        .map((p, j) =>
          p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
            <strong key={j}>{p.slice(2, -2)}</strong>
          ) : (
            p
          ),
        )}
    </span>
  ));
}

function Card({
  titulo,
  sub,
  children,
}: {
  titulo: string;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="bg-card rounded-2xl border p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-extrabold tracking-tight">{titulo}</h2>
      {sub && <p className="text-muted-foreground mt-1 text-sm">{sub}</p>}
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

function Barras({
  linhas,
  total,
  rotulo = "sm:w-40",
}: {
  linhas: { nome: string; total: number }[];
  total: number;
  rotulo?: string;
}) {
  const max = Math.max(...linhas.map((l) => l.total), 0);
  return (
    <ul className="flex flex-col gap-3">
      {linhas.map((l, i) => (
        <li
          key={l.nome}
          className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
        >
          <span className={`${rotulo} shrink-0 text-sm font-semibold`}>
            {l.nome}
          </span>
          <span className="bg-muted relative h-7 flex-1 overflow-hidden rounded-lg">
            <span
              className={`flex h-full min-w-fit items-center justify-end rounded-lg px-2.5 text-xs font-bold whitespace-nowrap text-white ${i === 0 ? "bg-linear-to-r from-[#ff7a00] to-[#e85d00]" : "bg-linear-to-r from-slate-300 to-slate-400 dark:from-slate-600 dark:to-slate-500"}`}
              style={{ width: `${max ? (l.total / max) * 100 : 0}%` }}
            >
              {brl(l.total)} · {percentual(l.total, total)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Tabela({
  cabecalho,
  linhas,
  total,
  numericas,
  larga,
}: {
  cabecalho: string[];
  linhas: React.ReactNode[][];
  total?: React.ReactNode[];
  numericas: number[];
  larga?: boolean;
}) {
  const alinha = (j: number) =>
    numericas.includes(j) ? "text-right tabular-nums" : "text-left";
  return (
    <div className="overflow-x-auto">
      <table className={`w-full text-sm ${larga ? "min-w-[40rem]" : ""}`}>
        <thead>
          <tr className="border-b">
            {cabecalho.map((c, j) => (
              <th
                key={c}
                className={`text-muted-foreground px-3 py-2.5 text-xs font-bold tracking-wide uppercase ${alinha(j)}`}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className="border-b last:border-0">
              {l.map((c, j) => (
                <td key={j} className={`px-3 py-2.5 align-top ${alinha(j)}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {total && (
            <tr className="border-t font-extrabold">
              {total.map((c, j) => (
                <td key={j} className={`px-3 py-2.5 ${alinha(j)}`}>
                  {c}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// Gasto que caiu é bom (verde); que subiu, ruim.
function Delta({ atual, anterior }: { atual: number; anterior: number }) {
  const d = atual - anterior;
  const p =
    d === 0
      ? "0%"
      : anterior === 0
        ? "novo"
        : atual === 0
          ? "sumiu"
          : `${d > 0 ? "+" : "−"}${Math.abs(Math.round((d / anterior) * 100))}%`;
  return (
    <span
      className={`font-bold ${d > 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}
    >
      {d > 0 ? "↑" : d < 0 ? "↓" : "="} {d < 0 ? "−" : ""}
      {brl(Math.abs(d))} · {p}
    </span>
  );
}

const TOM_ATENCAO: Record<Tom, string> = {
  alerta:
    "border-l-red-500 bg-red-50/70 dark:bg-red-950/30 dark:border-l-red-400",
  positivo:
    "border-l-teal-500 bg-teal-50/70 dark:bg-teal-950/30 dark:border-l-teal-400",
  neutro:
    "border-l-amber-500 bg-amber-50/70 dark:bg-amber-950/30 dark:border-l-amber-400",
};

export function Relatorio({
  r,
  mes,
  mesAnterior,
}: {
  r: Dados;
  mes: string;
  mesAnterior: string;
}) {
  const sub = (secao: string, padrao: React.ReactNode) => {
    const t = Object.entries(r.subtitulos).find(([k]) =>
      k.startsWith(secao),
    )?.[1];
    return t ? <Md texto={t} /> : padrao;
  };
  // Paradas do donut: % acumulado de cada categoria.
  const fins = r.categorias.map((_, i) =>
    r.base
      ? (r.categorias.slice(0, i + 1).reduce((s, c) => s + c.total, 0) /
          r.base) *
        100
      : 0,
  );
  const donut = r.categorias
    .map(
      (_, i) =>
        `${CORES[i % CORES.length]} ${(fins[i - 1] ?? 0).toFixed(2)}% ${fins[i].toFixed(2)}%`,
    )
    .join(", ");
  const maxParcela = Math.max(...r.parcelas.meses.map((m) => m.total), 0);
  const kpis = [
    {
      rotulo: "Gasto do mês",
      valor: brl(r.kpis.gasto.valor ?? 0),
      nota: r.kpis.gasto.nota,
      barra: "bg-[#ff7a00]",
      cor: "text-muted-foreground",
    },
    {
      rotulo: "Juros / encargos",
      valor: brl(r.kpis.juros.valor ?? 0),
      nota: r.kpis.juros.nota,
      barra: "bg-emerald-500",
      cor: "text-emerald-600 dark:text-emerald-400",
    },
    {
      rotulo: "Limite usado",
      valor: pctLimite(r.kpis.limite.valor),
      nota: r.kpis.limite.nota,
      barra: "bg-amber-500",
      cor: "text-amber-600 dark:text-amber-400",
    },
    {
      rotulo: "Dívida parcelada futura",
      valor: r.kpis.divida.valor == null ? "—" : brl(r.kpis.divida.valor),
      nota: r.kpis.divida.nota,
      barra: "bg-red-500",
      cor: "text-red-600 dark:text-red-400",
    },
  ];
  const cortavel = r.faixas
    .filter((f) => ehCortavel(f.faixa))
    .reduce((s, f) => s + f.total, 0);
  const porFaixa = new Map(r.faixas.map((f) => [f.faixa, f.total]));
  const semFaixa = r.faixas.every((f) => f.faixa == null);

  return (
    <div className="flex flex-col gap-5">
      <header className="rounded-3xl bg-linear-to-br from-[#ff7a00] to-[#e85d00] p-6 text-white shadow-lg shadow-orange-600/25 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-2xl font-extrabold tracking-tight sm:text-[26px]">
              {r.titulo}
            </p>
            <p className="mt-1 text-sm opacity-90 sm:text-[15px]">
              {r.periodo}
            </p>
          </div>
          {r.status && (
            <span className="rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-bold text-emerald-600">
              ● {r.status}
            </span>
          )}
        </div>
        <dl className="mt-6 flex flex-wrap gap-x-7 gap-y-3">
          {[
            ["Fatura do mês", brl(r.cabecalho.totalPagar)],
            ["Vencimento", r.cabecalho.vencimento],
            ["Juros pagos", brl(r.cabecalho.encargos)],
            ["Limite usado", pctLimite(r.cabecalho.limitePct)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs tracking-wide uppercase opacity-85">
                {k}
              </dt>
              <dd className="text-lg font-extrabold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        {kpis.map((k) => (
          <div
            key={k.rotulo}
            className="bg-card relative overflow-hidden rounded-2xl border p-3.5 sm:p-5"
          >
            <span className={`absolute inset-x-0 top-0 h-1 ${k.barra}`} />
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              {k.rotulo}
            </p>
            <p
              className={`mt-1.5 text-[17px] font-extrabold tabular-nums sm:text-2xl ${k.cor === "text-muted-foreground" ? "" : k.cor}`}
            >
              {k.valor}
            </p>
            {k.nota && (
              <p className={`mt-1.5 text-xs ${k.cor}`}>
                <Md texto={k.nota} />
              </p>
            )}
          </div>
        ))}
      </div>

      <Card
        titulo="🧭 Para onde foi o dinheiro"
        sub={sub(
          "Para onde foi",
          "Distribuição por categoria. As regras vão sendo refinadas a cada mês (mapa de estabelecimentos).",
        )}
      >
        {r.categorias.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Sem lançamentos neste mês.
          </p>
        ) : (
          <div className="grid items-center gap-8 md:grid-cols-[240px_1fr]">
            <div
              className="relative mx-auto size-[200px] rounded-full"
              style={{ background: `conic-gradient(${donut})` }}
              role="img"
              aria-label="Consumo por categoria"
            >
              <div className="bg-card absolute inset-[30px] flex flex-col items-center justify-center rounded-full">
                <span className="text-lg font-extrabold tabular-nums">
                  {brl(r.base)}
                </span>
                <span className="text-muted-foreground text-[11px] tracking-wide uppercase">
                  no mês
                </span>
              </div>
            </div>
            <ul className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
              {r.categorias.map((c, i) => (
                <li key={c.nome} className="flex items-center gap-2.5 text-sm">
                  <span
                    className="size-3 shrink-0 rounded-[3px]"
                    style={{ background: CORES[i % CORES.length] }}
                  />
                  <span className="flex-1">{c.nome}</span>
                  <span className="font-bold tabular-nums">{brl(c.total)}</span>
                  <span className="text-muted-foreground w-12 text-right text-xs tabular-nums">
                    {percentual(c.total, r.base)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {r.subcategorias.length > 0 && (
        <Card
          titulo="🔎 Detalhe por subcategoria"
          sub={sub(
            "Detalhe por subcategoria",
            "Abertura das maiores categorias. A soma das subcategorias fecha no total de cada uma.",
          )}
        >
          <div className="flex flex-col gap-6">
            {r.subcategorias.map((s) => (
              <div key={s.mae}>
                <p className="mb-3.5 text-sm font-extrabold">
                  {s.mae} — {brl(s.total)}
                </p>
                <Barras linhas={s.linhas} total={s.total} />
                {s.nota && (
                  <p className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                    <Md texto={s.nota} />
                  </p>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card
        titulo="💳 Gasto por cartão"
        sub={sub(
          "Gasto por cartão",
          r.consolidado
            ? `As ${r.cartoes.length} faturas do ciclo, por valor a pagar. Total: ${brl(r.totalCartoes)}.`
            : `${r.cartoes.length} cartão(ões) nesta fatura.`,
        )}
      >
        <Barras
          linhas={r.cartoes}
          total={r.totalCartoes}
          rotulo={r.consolidado ? "sm:w-44" : "sm:w-20"}
        />
      </Card>

      <Card
        titulo="👨‍👩‍👧‍👦 Gasto por pessoa & Casa"
        sub={sub(
          "Gasto por pessoa",
          "Gastos individuais identificáveis hoje. O resto é compartilhado (Casa).",
        )}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {r.pessoas.map((p) => (
            <div
              key={p.nome}
              className="bg-muted/40 rounded-2xl border px-3 py-4 text-center"
            >
              <span
                className="mx-auto mb-2.5 flex size-11 items-center justify-center rounded-full text-lg font-extrabold text-white"
                style={{
                  background: p.semDono ? "#94a3b8" : corPessoa(p.nome),
                }}
              >
                {p.semDono ? "?" : p.nome[0]}
              </span>
              <p className="text-sm font-bold">
                {p.semDono ? "🕵️ Sem dono" : p.nome}
              </p>
              <p className="mt-1 text-lg font-extrabold tabular-nums">
                {brl(p.total)}
              </p>
              <p className="text-muted-foreground mt-1 text-xs">
                <Md texto={p.nota} />
              </p>
            </div>
          ))}
          <div className="rounded-2xl border border-orange-200 bg-linear-to-br from-orange-50 to-orange-100 px-3 py-4 text-center dark:border-orange-900 dark:from-orange-950/40 dark:to-orange-900/30">
            <span className="mx-auto mb-2.5 flex size-11 items-center justify-center rounded-full bg-[#e85d00] text-lg">
              🏠
            </span>
            <p className="text-sm font-bold">Casa (compartilhado)</p>
            <p className="mt-1 text-lg font-extrabold tabular-nums">
              {brl(r.casa.total)}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              <Md texto={r.casa.nota} />
            </p>
          </div>
        </div>
      </Card>

      <Card
        titulo="🔎 Pontos de atenção"
        sub="Observações pra decidir em conjunto — não são vereditos."
      >
        {r.atencao.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            O relatório deste mês não tem pontos de atenção carregados.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {r.atencao.map((a, i) => (
              <div
                key={i}
                className={`rounded-xl border border-l-4 p-4 ${TOM_ATENCAO[a.tom]}`}
              >
                {a.titulo && (
                  <h3 className="mb-1.5 text-[15px] font-extrabold">
                    {a.titulo}
                  </h3>
                )}
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {a.valor && (
                    <>
                      <span className="text-foreground text-xl font-extrabold">
                        {a.valor}
                      </span>
                      <br />
                    </>
                  )}
                  <Md texto={a.corpo} />
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        titulo="🕵️ A investigar — worklist"
        sub={sub(
          "A investigar",
          r.investigar.linhas.length === 0 ? (
            <>
              <strong>Nada a investigar.</strong> Todos os lançamentos têm
              categoria confirmada.
            </>
          ) : (
            <>
              <strong>
                {r.investigar.linhas.length} lançamento
                {r.investigar.linhas.length > 1 ? "s" : ""},{" "}
                {brl(r.investigar.total)} —{" "}
                {percentual(r.investigar.total, r.base)} do consumo
              </strong>
              {r.investigar.anterior > 0 &&
                `. Era ${brl(r.investigar.anterior)} em ${mesCurto(mesAnterior)}`}
              . Em ordem de data; parcelados no fim.
            </>
          ),
        )}
      >
        {r.investigar.linhas.length > 0 && (
          <Tabela
            larga
            cabecalho={[
              "Estabelecimento",
              r.consolidado ? "Fatura" : "Cartão",
              "Data",
              "Valor",
              "Pista",
            ]}
            numericas={[3]}
            linhas={r.investigar.linhas.map((l) => [
              <strong key="d" className="[overflow-wrap:anywhere]">
                {l.descricao}
              </strong>,
              r.consolidado ? (
                <span key="f">
                  {l.fatura}
                  <br />
                  <span className="text-muted-foreground text-xs">
                    …{l.final}
                  </span>
                </span>
              ) : (
                `…${l.final ?? ""}`
              ),
              <span key="q" className="text-muted-foreground text-xs">
                {l.quando}
              </span>,
              <span key="v" className="whitespace-nowrap">
                {brl(l.valor)}
              </span>,
              l.pista ?? "—",
            ])}
            total={["Total", "", "", brl(r.investigar.total), ""]}
          />
        )}
      </Card>

      {r.foraRegra && (
        <Card
          titulo={
            r.foraRegra.tipo === "consolidado"
              ? "🚦 Fora da regra dos cartões"
              : "🚦 Fora da regra do cartão"
          }
          sub={sub(
            "Fora da regra",
            r.foraRegra.tipo === "consolidado" ? (
              <>
                <strong>
                  {brl(r.foraRegra.linhas.reduce((s, l) => s + l.total, 0))}
                </strong>{" "}
                de {mesCurto(mes)} caíram no cartão errado. &quot;Parcela
                antiga&quot; não dá para mover; fica até acabar.
              </>
            ) : r.foraRegra.itens.length === 0 ? (
              <>
                Papel deste cartão: <strong>{r.foraRegra.papel}</strong>.{" "}
                <strong>Nada fora da regra neste mês.</strong>
              </>
            ) : (
              <>
                Papel deste cartão: <strong>{r.foraRegra.papel}</strong>.{" "}
                <strong>
                  {r.foraRegra.itens.length} lançamentos,{" "}
                  {brl(r.foraRegra.total)}
                </strong>{" "}
                caíram aqui mas pertencem a outro cartão.
              </>
            ),
          )}
        >
          {r.foraRegra.tipo === "consolidado" ? (
            <Tabela
              larga
              cabecalho={[
                "Cartão",
                "Papel",
                "Lanç.",
                "Fora da regra",
                "Novo (mover)",
                "Parcela antiga",
              ]}
              numericas={[2, 3, 4, 5]}
              linhas={r.foraRegra.linhas.map((l) => [
                <strong key="f">{l.fatura}</strong>,
                l.papel,
                l.lancamentos,
                brl(l.total),
                brl(l.novo),
                brl(l.antigo),
              ])}
              total={[
                "Total",
                "",
                r.foraRegra.linhas.reduce((s, l) => s + l.lancamentos, 0),
                brl(r.foraRegra.linhas.reduce((s, l) => s + l.total, 0)),
                brl(r.foraRegra.linhas.reduce((s, l) => s + l.novo, 0)),
                brl(r.foraRegra.linhas.reduce((s, l) => s + l.antigo, 0)),
              ]}
            />
          ) : (
            r.foraRegra.itens.length > 0 && (
              <Tabela
                larga
                cabecalho={[
                  "Lançamento",
                  "Data",
                  "Categoria",
                  "Valor",
                  "Por quê",
                ]}
                numericas={[3]}
                linhas={r.foraRegra.itens.map((x) => [
                  <strong key="d" className="[overflow-wrap:anywhere]">
                    {x.descricao}
                  </strong>,
                  <span key="q" className="text-muted-foreground text-xs">
                    {x.quando}
                  </span>,
                  x.categoria,
                  <span key="v" className="whitespace-nowrap">
                    {brl(x.valor)}
                  </span>,
                  <span key="n">
                    {x.nota}
                    <br />
                    <span className="text-muted-foreground">→ {x.destino}</span>
                  </span>,
                ])}
                total={["Total", "", "", brl(r.foraRegra.total), ""]}
              />
            )
          )}
        </Card>
      )}

      <Card
        titulo="📺 Assinaturas e recorrentes"
        sub={sub(
          "Assinaturas",
          r.consolidado
            ? "Quem vence quando — e em que situação de limite cada cartão está."
            : "Recorrentes desta fatura.",
        )}
      >
        {r.assinaturas.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nenhuma assinatura nesta fatura.
          </p>
        ) : (
          <Tabela
            cabecalho={["Item", "Tipo", "Valor/mês"]}
            numericas={[2]}
            linhas={r.assinaturas.map((a) => [
              <span key="i" className="[overflow-wrap:anywhere]">
                {a.item}
              </span>,
              a.tipo,
              brl(a.valor),
            ])}
            total={
              r.totalAPagar != null
                ? [
                    `TOTAL A PAGAR (${r.cabecalho.vencimento})`,
                    "—",
                    brl(r.totalAPagar),
                  ]
                : undefined
            }
          />
        )}
      </Card>

      <Card
        titulo="📈 Comparativo mensal"
        sub="Mês a mês: o que subiu, o que caiu, e a tendência das categorias."
      >
        {r.comparativo.anterior === 0 ? (
          <p className="text-muted-foreground text-sm">
            Primeira fatura da série: sem mês anterior para comparar.
          </p>
        ) : (
          <>
            <Tabela
              cabecalho={[
                "Categoria",
                mesCurto(mesAnterior),
                mesCurto(mes),
                "Variação",
              ]}
              numericas={[1, 2, 3]}
              linhas={r.comparativo.linhas.map((l) => [
                l.nome,
                brl(l.anterior),
                brl(l.atual),
                <Delta key="d" atual={l.atual} anterior={l.anterior} />,
              ])}
              total={[
                "TOTAL (consumo)",
                brl(r.comparativo.anterior),
                brl(r.base),
                <Delta
                  key="d"
                  atual={r.base}
                  anterior={r.comparativo.anterior}
                />,
              ]}
            />
            <p className="mt-4 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200">
              Base: consumo {r.consolidado ? "das faturas" : "da fatura"} (não o
              valor a pagar).
            </p>
          </>
        )}
      </Card>

      <Card titulo="🎯 Sugestões práticas" sub="Pra conversar em casa.">
        {r.sugestoes.length === 0 && !r.notaPositiva ? (
          <p className="text-muted-foreground text-sm">
            O relatório deste mês não tem sugestões carregadas.
          </p>
        ) : (
          <>
            <ul>
              {r.sugestoes.map((s, i) => (
                <li
                  key={i}
                  className="relative border-b py-3 pl-9 text-sm last:border-0"
                >
                  <span className="absolute top-3 left-0 flex size-[22px] items-center justify-center rounded-full bg-emerald-500 text-xs font-extrabold text-white">
                    ✓
                  </span>
                  <Md texto={s} />
                </li>
              ))}
            </ul>
            {r.notaPositiva && (
              <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                ✅ <Md texto={r.notaPositiva} />
              </p>
            )}
          </>
        )}
      </Card>

      <Card
        titulo="🗓️ Parcelas futuras — planejamento"
        sub={
          <>
            Parcela <strong>já contratada</strong> que cai em cada mês,{" "}
            <strong>sem contar gastos novos</strong>. Total comprometido:{" "}
            <strong>{brl(r.parcelas.banco ?? r.parcelas.soma)}</strong>.
          </>
        }
      >
        {r.parcelas.meses.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nenhuma parcela a vencer.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <div
                className="flex h-[230px] min-w-[40rem] items-end gap-2 pt-6"
                role="img"
                aria-label="Parcelas a pagar por mês"
              >
                {r.parcelas.meses.map((m, i) => (
                  <div
                    key={m.nome}
                    className="flex h-full flex-1 flex-col items-center justify-end"
                  >
                    <span className="mb-1.5 text-[11px] font-bold whitespace-nowrap tabular-nums">
                      {brl(m.total)}
                    </span>
                    <span
                      className={`w-full max-w-12 rounded-t-lg ${i === 0 ? "bg-linear-to-b from-red-300 to-red-500" : "bg-linear-to-b from-orange-300 to-[#ff7a00]"}`}
                      style={{
                        height: `${maxParcela ? Math.max((m.total / maxParcela) * 180, 4) : 0}px`,
                      }}
                    />
                    <span className="text-muted-foreground mt-2 text-[11px] font-semibold">
                      {m.nome}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-5 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-200">
              {r.parcelas.nota && (
                <>
                  <Md texto={r.parcelas.nota} />{" "}
                </>
              )}
              {!r.parcelas.nota && r.parcelas.banco != null && (
                <span className="text-muted-foreground">
                  Conferência: soma das parcelas {brl(r.parcelas.soma)} contra{" "}
                  {brl(r.parcelas.banco)} declarados pelo banco
                  {Math.abs(r.parcelas.soma - r.parcelas.banco) >= 0.01 &&
                    ` (Δ ${brl(r.parcelas.soma - r.parcelas.banco)})`}
                  .
                </span>
              )}
            </p>
            <div className="mt-4">
              <Tabela
                cabecalho={["Mês", "Parcelas a pagar"]}
                numericas={[1]}
                linhas={r.parcelas.meses.map((m) => [m.nome, brl(m.total)])}
                total={["Total", brl(r.parcelas.soma)]}
              />
            </div>
          </>
        )}
      </Card>

      <Card
        titulo="🎚️ Essencialidade"
        sub="Cada lançamento numa faixa de 5 (essencial) a 1 (supérfluo). O relatório completo é o de essencialidade do mês."
      >
        {semFaixa ? (
          <p className="text-muted-foreground text-sm">
            A essencialidade deste mês ainda não foi calculada no Domus.
          </p>
        ) : (
          <>
            <div
              className="flex h-11 gap-0.5 overflow-hidden rounded-md"
              role="img"
              aria-label="Consumo por faixa de essencialidade"
            >
              {FAIXAS.map((f) => {
                const v = porFaixa.get(f.k) ?? 0;
                if (!v) return null;
                return (
                  <span
                    key={String(f.k)}
                    className="flex items-center overflow-hidden px-2 text-xs font-semibold whitespace-nowrap text-white dark:text-[#04121b]"
                    style={{ background: f.cor, flexGrow: v }}
                    title={`${f.nome}: ${brl(v)}`}
                  >
                    {f.k ?? "?"} · {percentual(v, r.base)}
                  </span>
                );
              })}
            </div>
            {cortavel > 0 && (
              <p className="mt-2 text-right text-xs text-(--e1)">
                cortável (faixas 1 e 2) {brl(cortavel)} ·{" "}
                {percentual(cortavel, r.base)}
              </p>
            )}
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {FAIXAS.map((f) => (
                <li key={String(f.k)} className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-sm"
                    style={{ background: f.cor }}
                  />
                  {f.k ?? ""} {f.nome}{" "}
                  <strong className="tabular-nums">
                    {brl(porFaixa.get(f.k) ?? 0)}
                  </strong>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
