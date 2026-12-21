import { brl } from "@/features/financas/components/formato";
import { faixaDe } from "../faixas";
import { diaMes } from "../parametros";
import type { ItemMes } from "../relatorio";

// Todos os lançamentos da fatura, recolhidos: o relatório fica em cima e o
// detalhe linha a linha abre quando precisa.
export function Lancamentos({ itens }: { itens: ItemMes[] }) {
  return (
    <details className="bg-card rounded-2xl border p-5 sm:p-6">
      <summary className="cursor-pointer text-lg font-extrabold tracking-tight">
        🧾 Lançamentos{" "}
        <span className="text-muted-foreground text-sm font-normal">
          {itens.length} nesta fatura
        </span>
      </summary>
      <div className="mt-4 overflow-x-auto">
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
                    {i.parcelaAtual && (
                      <span className="text-muted-foreground text-xs">
                        {i.parcelaAtual}/{i.parcelaTotal}
                      </span>
                    )}
                  </td>
                  <td className="hidden py-2 pr-3 md:table-cell">
                    {i.sub ?? i.mae ?? "—"}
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
    </details>
  );
}
