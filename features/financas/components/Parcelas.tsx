import { editarParcela, pagarParcela } from "../actions";
import {
  diaSP,
  resumoParcelas,
  statusParcela,
  type Parcela,
} from "../calculos";
import { FormAcao } from "./FormAcao";
import { Card } from "./Notas";
import { campo } from "./estilos";
import { brl, dataBR } from "./formato";

const COR: Record<string, string> = {
  PAGA: "text-green-700",
  ATRASADA: "text-destructive",
  "A VENCER": "text-muted-foreground",
};

export function Parcelas({
  parcelas,
  agora,
}: {
  parcelas: Parcela[];
  agora: Date;
}) {
  const r = resumoParcelas(parcelas, agora);
  const hoje = diaSP(agora);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card titulo="Pago" valor={brl(r.pago)} />
        <Card titulo="Parcelas pagas" valor={`${r.pagas}/${r.total}`} />
        <Card
          titulo="Próxima em aberto"
          valor={
            r.proxima
              ? `#${r.proxima.numero} · ${dataBR(r.proxima.vencimento)}`
              : "—"
          }
        />
        <Card
          titulo="Atrasadas"
          valor={String(r.atrasadas)}
          destaque={r.atrasadas > 0}
        />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="bg-muted text-left text-xs">
            <tr>
              <th className="p-2">#</th>
              <th className="p-2 text-right">Valor</th>
              <th className="p-2">Vencimento</th>
              <th className="p-2">Status</th>
              <th className="p-2">Ações</th>
            </tr>
          </thead>
          <tbody>
            {parcelas.length === 0 && (
              <tr>
                <td colSpan={5} className="text-muted-foreground p-3">
                  Nenhuma parcela cadastrada.
                </td>
              </tr>
            )}
            {parcelas.map((p) => {
              const st = statusParcela(p, agora);
              return (
                <tr key={p.id} className="border-t align-top">
                  <td className="p-2">{p.numero}</td>
                  <td className="p-2 text-right tabular-nums">
                    {brl(p.valor)}
                  </td>
                  <td className="p-2">{dataBR(p.vencimento)}</td>
                  <td className={`p-2 font-medium ${COR[st]}`}>
                    {st}
                    {p.valor_pago !== null && p.paga_em && (
                      <span className="text-muted-foreground block text-xs font-normal">
                        {brl(p.valor_pago)} em {dataBR(p.paga_em)}
                      </span>
                    )}
                  </td>
                  <td className="p-2">
                    <div className="flex flex-col gap-2">
                      {st !== "PAGA" && (
                        <FormAcao action={pagarParcela} rotulo="Marcar paga">
                          <input type="hidden" name="id" value={p.id} />
                          <input
                            name="valor_pago"
                            required
                            inputMode="decimal"
                            defaultValue={String(p.valor).replace(".", ",")}
                            aria-label="Valor pago (R$)"
                            className={`${campo} w-24`}
                          />
                          <input
                            type="date"
                            name="paga_em"
                            required
                            defaultValue={hoje}
                            aria-label="Data do pagamento"
                            className={campo}
                          />
                          <input
                            name="observacao"
                            placeholder="Observação"
                            aria-label="Observação"
                            className={`${campo} w-32`}
                          />
                        </FormAcao>
                      )}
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
                          {p.valor_pago !== null && (
                            <>
                              <label className="flex flex-col gap-1 text-xs">
                                Valor pago (R$)
                                <input
                                  name="valor_pago"
                                  required
                                  inputMode="decimal"
                                  defaultValue={p.valor_pago}
                                  className={`${campo} w-28`}
                                />
                              </label>
                              <label className="flex flex-col gap-1 text-xs">
                                Paga em
                                <input
                                  type="date"
                                  name="paga_em"
                                  required
                                  defaultValue={p.paga_em ?? undefined}
                                  className={campo}
                                />
                              </label>
                            </>
                          )}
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
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
