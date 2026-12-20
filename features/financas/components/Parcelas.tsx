import { cancelarPagamento, editarParcela, lancarPagamento } from "../actions";
import {
  diaSP,
  distribuir,
  imposto,
  resumoParcelas,
  statusParcela,
  type Nota,
  type OrigemPagamento,
  type Pagamento,
  type Parcela,
} from "../calculos";
import { FormAcao } from "./FormAcao";
import { Card } from "./Notas";
import { campo } from "./estilos";
import { brl, dataBR } from "./formato";

const COR: Record<string, string> = {
  PAGA: "text-green-700",
  PARCIAL: "text-amber-700",
  ATRASADA: "text-destructive",
  "A VENCER": "text-muted-foreground",
};

const ORIGEM: Record<OrigemPagamento, string> = {
  dinheiro: "Dinheiro",
  imposto_nf: "Imposto NF",
  acordo: "Acordo",
};

const origemDe = (p: Pagamento) =>
  p.origem === "imposto_nf"
    ? `Imposto NF ${p.nota_numero ?? "?"}`
    : ORIGEM[p.origem];

export function Parcelas({
  parcelas,
  pagamentos,
  notas,
  agora,
}: {
  parcelas: Parcela[];
  pagamentos: Pagamento[];
  notas: Nota[];
  agora: Date;
}) {
  const d = distribuir(parcelas, pagamentos);
  const r = resumoParcelas(d, agora);
  const hoje = diaSP(agora);
  const notasAtivas = notas.filter((n) => !n.cancelada_em);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card titulo="Pago" valor={brl(r.pago)} />
        <Card titulo="Parcelas pagas" valor={`${r.pagas}/${r.total}`} />
        <Card
          titulo="Próxima em aberto"
          valor={
            r.proxima
              ? `#${r.proxima.numero} · falta ${brl(r.proxima.falta)}`
              : "—"
          }
        />
        <Card
          titulo="Atrasadas"
          valor={String(r.atrasadas)}
          destaque={r.atrasadas > 0}
        />
      </div>

      <p className="text-muted-foreground text-xs">
        Cada pagamento completa a parcela mais antiga em aberto; o que sobra
        passa para a próxima. O acordo é diferente: só paga parcelas inteiras,
        então pula a que já começou a ser paga. A parcela só fica PAGA com o
        valor inteiro.
      </p>
      {r.sobra > 0 && (
        <p role="alert" className="text-destructive text-sm">
          Recebido {brl(r.sobra)} além do total das parcelas.
        </p>
      )}

      <section className="rounded-md border p-3">
        <h2 className="mb-2 text-sm font-semibold">Lançar pagamento</h2>
        <FormAcao action={lancarPagamento} rotulo="Lançar">
          <label className="flex flex-col gap-1 text-xs">
            Data
            <input
              type="date"
              name="pago_em"
              required
              defaultValue={hoje}
              className={campo}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            Valor (R$)
            <input
              name="valor"
              required
              inputMode="decimal"
              className={`${campo} w-28`}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            Origem
            <select name="origem" required className={campo}>
              {Object.entries(ORIGEM).map(([v, rotulo]) => (
                <option key={v} value={v}>
                  {rotulo}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            NF (se for imposto)
            <select name="nota_id" defaultValue="" className={campo}>
              <option value="">—</option>
              {notasAtivas.map((n) => (
                <option key={n.id} value={n.id}>
                  NF {n.numero} · {dataBR(n.data_emissao)} · imposto{" "}
                  {brl(imposto(n))}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            Observação
            <input name="observacao" className={`${campo} w-40`} />
          </label>
        </FormAcao>
      </section>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="bg-muted text-left text-xs">
            <tr>
              <th className="p-2">#</th>
              <th className="p-2 text-right">Valor</th>
              <th className="p-2">Vencimento</th>
              <th className="p-2 text-right">Recebido</th>
              <th className="p-2 text-right">Falta</th>
              <th className="p-2">Status</th>
              <th className="p-2">De onde veio</th>
              <th className="p-2">Ações</th>
            </tr>
          </thead>
          <tbody>
            {d.parcelas.length === 0 && (
              <tr>
                <td colSpan={8} className="text-muted-foreground p-3">
                  Nenhuma parcela cadastrada.
                </td>
              </tr>
            )}
            {d.parcelas.map((p) => {
              const st = statusParcela(p, agora);
              return (
                <tr key={p.id} className="border-t align-top">
                  <td className="p-2">{p.numero}</td>
                  <td className="p-2 text-right tabular-nums">
                    {brl(p.valor)}
                  </td>
                  <td className="p-2">{dataBR(p.vencimento)}</td>
                  <td className="p-2 text-right tabular-nums">
                    {brl(p.recebido)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {p.falta > 0 ? brl(p.falta) : "—"}
                  </td>
                  <td className={`p-2 font-medium ${COR[st]}`}>{st}</td>
                  <td className="p-2 text-xs">
                    {p.pedacos.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <ul className="flex flex-col gap-0.5">
                        {p.pedacos.map((x, i) => (
                          <li key={i}>
                            <span className="tabular-nums">{brl(x.valor)}</span>{" "}
                            · {origemDe(x.pagamento)}{" "}
                            <span className="text-muted-foreground">
                              ({dataBR(x.pagamento.pago_em)})
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {p.observacao && (
                      <p className="text-muted-foreground mt-1">
                        {p.observacao}
                      </p>
                    )}
                  </td>
                  <td className="p-2">
                    <details>
                      <summary className="cursor-pointer text-xs underline">
                        Editar
                      </summary>
                      <FormAcao
                        action={editarParcela}
                        rotulo="Salvar"
                        className="mt-2 flex flex-wrap items-end gap-2"
                      >
                        <input type="hidden" name="id" value={p.id} />
                        <label className="flex flex-col gap-1 text-xs">
                          Valor (R$)
                          <input
                            name="valor"
                            required
                            inputMode="decimal"
                            defaultValue={p.valor}
                            className={`${campo} w-28`}
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-xs">
                          Vencimento
                          <input
                            type="date"
                            name="vencimento"
                            required
                            defaultValue={p.vencimento}
                            className={campo}
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-xs">
                          Observação
                          <input
                            name="observacao"
                            defaultValue={p.observacao ?? ""}
                            className={`${campo} w-40`}
                          />
                        </label>
                      </FormAcao>
                    </details>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="overflow-x-auto rounded-md border">
        <h2 className="p-3 pb-0 text-sm font-semibold">
          Pagamentos lançados ({pagamentos.length})
        </h2>
        <table className="mt-2 w-full min-w-[44rem] text-sm">
          <thead className="bg-muted text-left text-xs">
            <tr>
              <th className="p-2">Data</th>
              <th className="p-2 text-right">Valor</th>
              <th className="p-2">Origem</th>
              <th className="p-2">Observação</th>
              <th className="p-2">Ações</th>
            </tr>
          </thead>
          <tbody>
            {pagamentos.length === 0 && (
              <tr>
                <td colSpan={5} className="text-muted-foreground p-3">
                  Nenhum pagamento lançado.
                </td>
              </tr>
            )}
            {pagamentos.map((g) => (
              <tr
                key={g.id}
                className={`border-t align-top ${g.cancelado_em ? "text-muted-foreground line-through" : ""}`}
              >
                <td className="p-2">{dataBR(g.pago_em)}</td>
                <td className="p-2 text-right tabular-nums">{brl(g.valor)}</td>
                <td className="p-2">{origemDe(g)}</td>
                <td className="p-2 text-xs">{g.observacao ?? "—"}</td>
                <td className="p-2">
                  {g.cancelado_em ? (
                    <span className="text-xs">cancelado</span>
                  ) : (
                    <FormAcao action={cancelarPagamento} rotulo="Cancelar">
                      <input type="hidden" name="id" value={g.id} />
                    </FormAcao>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
