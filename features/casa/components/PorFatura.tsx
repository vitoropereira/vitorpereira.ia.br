import Link from "next/link";
import { brl } from "@/features/financas/components/formato";
import { PAPEL, faixaDe } from "../faixas";
import { diaMes, href, mesCurto } from "../parametros";
import type { Fatura, Item } from "../queries";
import { Barras, Quadro, Secao, Variacao } from "./Pecas";

export function PorFatura({
  faturas,
  escolhida,
  itens,
  mes,
  mesAnterior,
}: {
  faturas: Fatura[];
  escolhida: Fatura | null;
  itens: Item[];
  mes: string;
  mesAnterior: string;
}) {
  if (!escolhida)
    return (
      <p className="text-muted-foreground text-sm">Sem fatura neste mês.</p>
    );

  const consumo = itens.filter((i) => i.valor > 0);
  const totalConsumo = consumo.reduce((s, i) => s + i.valor, 0);
  const porCategoria = new Map<string, number>();
  for (const i of consumo) {
    const k = i.categoria ?? "Sem categoria";
    porCategoria.set(k, (porCategoria.get(k) ?? 0) + i.valor);
  }
  const categorias = [...porCategoria]
    .map(([nome, total]) => ({ nome, total }))
    .sort((a, b) => b.total - a.total);
  const usoLimite =
    escolhida.limiteTotal && escolhida.limiteUsado != null
      ? escolhida.limiteUsado / escolhida.limiteTotal
      : null;

  return (
    <div className="flex flex-col gap-4">
      <nav
        aria-label="Cartões"
        className="bg-card flex w-fit flex-wrap gap-1 rounded-lg border p-1 text-sm"
      >
        {faturas.map((f) => (
          <Link
            key={f.id}
            href={href({ mes, aba: "fatura", cartao: f.id })}
            aria-current={f.id === escolhida.id ? "page" : undefined}
            className={`rounded-md px-3 py-1 ${f.id === escolhida.id ? "bg-muted font-semibold" : "text-muted-foreground"}`}
          >
            {f.apelido}
          </Link>
        ))}
      </nav>

      <Quadro
        celulas={[
          {
            rotulo: `Total da fatura de ${mesCurto(mes)}`,
            valor: brl(escolhida.totalPagar),
            nota: (
              <Variacao
                atual={escolhida.totalPagar}
                anterior={escolhida.anterior}
                contra={mesCurto(mesAnterior)}
              />
            ),
          },
          {
            rotulo: "Vencimento",
            valor: diaMes(escolhida.vencimento),
            nota: escolhida.papel ? (
              <span className="text-muted-foreground">
                regra do cartão: {PAPEL[escolhida.papel] ?? escolhida.papel}
              </span>
            ) : undefined,
          },
          {
            rotulo: "Limite usado",
            valor:
              usoLimite == null
                ? "—"
                : `${(usoLimite * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`,
            nota:
              usoLimite == null ? undefined : (
                <span className="flex flex-col gap-1">
                  <span className="bg-muted h-1.5 rounded-full">
                    <span
                      className={`block h-full rounded-full ${usoLimite > 0.9 ? "bg-destructive" : "bg-primary"}`}
                      style={{ width: `${Math.min(usoLimite, 1) * 100}%` }}
                    />
                  </span>
                  <span className="text-muted-foreground">
                    de {brl(escolhida.limiteTotal!)}
                  </span>
                </span>
              ),
          },
          {
            rotulo: "Parcelado a vencer",
            valor:
              escolhida.saldoAberto == null ? "—" : brl(escolhida.saldoAberto),
            nota: (
              <span className="text-muted-foreground">
                soma das parcelas restantes
              </span>
            ),
          },
        ]}
      />

      {escolhida.granularidade === "resumo" ? (
        <p className="text-muted-foreground text-sm">
          Esta fatura só tem o resumo, sem os lançamentos.
        </p>
      ) : (
        <>
          <Secao titulo="Categorias desta fatura">
            <Barras linhas={categorias} total={totalConsumo} />
          </Secao>
          <Secao titulo="Lançamentos" sub={`${itens.length} lançamentos`}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-muted-foreground text-left text-xs">
                  <tr className="border-b">
                    <th className="hidden py-2 pr-3 font-normal sm:table-cell">
                      Data
                    </th>
                    <th className="py-2 pr-3 font-normal">Estabelecimento</th>
                    <th className="hidden py-2 pr-3 font-normal md:table-cell">
                      Categoria
                    </th>
                    <th className="hidden py-2 pr-3 font-normal sm:table-cell">
                      Pessoa
                    </th>
                    <th className="py-2 pr-3 font-normal">Faixa</th>
                    <th className="py-2 text-right font-normal">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {itens.map((i, n) => {
                    const f = faixaDe(i.faixa);
                    return (
                      <tr key={n} className="border-b last:border-0">
                        <td className="hidden py-2 pr-3 tabular-nums sm:table-cell">
                          {diaMes(i.data)}
                        </td>
                        <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                          {i.descricao}{" "}
                          {i.parcela && (
                            <span className="text-muted-foreground text-xs">
                              {i.parcela}
                            </span>
                          )}
                        </td>
                        <td className="hidden py-2 pr-3 md:table-cell">
                          {i.categoria ?? "—"}
                        </td>
                        <td className="hidden py-2 pr-3 sm:table-cell">
                          {i.pessoa ?? "Sem dono"}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className="inline-block min-w-5 rounded px-1 text-center text-xs font-semibold text-white dark:text-[#04121b]"
                            style={{ background: f.cor }}
                            title={f.nome}
                          >
                            {f.k ?? "?"}
                          </span>
                        </td>
                        <td
                          className={`py-2 text-right whitespace-nowrap tabular-nums ${i.valor < 0 ? "text-(--ok)" : ""}`}
                        >
                          {brl(i.valor)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Secao>
        </>
      )}
    </div>
  );
}
