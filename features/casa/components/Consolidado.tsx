import { brl } from "@/features/financas/components/formato";
import { FAIXAS, ehCortavel } from "../faixas";
import { diaMes, mesCurto } from "../parametros";
import type { Consolidado as Dados } from "../queries";
import { Barras, Quadro, Secao, Variacao } from "./Pecas";

const pct = (v: number, t: number) =>
  `${((v / t) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

export function Consolidado({
  dados,
  mes,
  mesAnterior,
}: {
  dados: Dados;
  mes: string;
  mesAnterior: string;
}) {
  const { atual, anterior } = dados;
  if (!atual)
    return (
      <p className="text-muted-foreground text-sm">Sem fatura neste mês.</p>
    );

  const porFaixa = new Map(dados.faixas.map((f) => [f.faixa, f.total]));
  const total = dados.faixas.reduce((s, f) => s + f.total, 0);
  const cortavel = dados.faixas
    .filter((f) => ehCortavel(f.faixa))
    .reduce((s, f) => s + f.total, 0);

  return (
    <div className="flex flex-col gap-4">
      <Quadro
        celulas={[
          {
            rotulo: `Consumo em ${mesCurto(mes)}`,
            valor: brl(atual.consumo),
            nota: (
              <Variacao
                atual={atual.consumo}
                anterior={anterior?.consumo ?? null}
                contra={mesCurto(mesAnterior)}
              />
            ),
          },
          {
            rotulo: `A pagar (faturas de ${mesCurto(mes)})`,
            valor: brl(atual.aPagar),
            nota: (
              <span className="text-muted-foreground">
                vence {diaMes(dados.vencimento)}
              </span>
            ),
          },
          {
            rotulo: "Juros e encargos",
            valor: brl(atual.encargos),
            nota: (
              <Variacao
                atual={atual.encargos}
                anterior={anterior?.encargos ?? null}
                contra={mesCurto(mesAnterior)}
              />
            ),
          },
          {
            rotulo: "Dívida parcelada a vencer",
            valor: atual.dividaFutura == null ? "—" : brl(atual.dividaFutura),
            nota:
              anterior?.dividaFutura != null ? (
                <span className="text-muted-foreground">
                  era {brl(anterior.dividaFutura)}
                </span>
              ) : undefined,
          },
        ]}
      />

      <Secao
        titulo="Para que serviu o dinheiro"
        sub="Cada lançamento numa faixa de 5 (essencial) a 1 (supérfluo)."
      >
        {dados.comItens && dados.faixas.every((f) => f.faixa == null) ? (
          <p className="text-muted-foreground text-sm">
            A essencialidade deste mês ainda não foi calculada no Domus.
          </p>
        ) : dados.comItens ? (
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
                    {f.k ?? "?"} · {pct(v, total)}
                  </span>
                );
              })}
            </div>
            {cortavel > 0 && (
              <p className="text-right text-xs text-(--e1)">
                cortável (faixas 1 e 2) {brl(cortavel)} · {pct(cortavel, total)}
              </p>
            )}
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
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
        ) : (
          <p className="text-muted-foreground text-sm">
            As faturas deste mês só têm o resumo, sem os lançamentos.
          </p>
        )}
      </Secao>

      {dados.categorias.length > 0 && (
        <Secao titulo="Categorias" sub="Consumo de todas as faturas do mês.">
          <Barras linhas={dados.categorias} total={total} />
        </Secao>
      )}
    </div>
  );
}
