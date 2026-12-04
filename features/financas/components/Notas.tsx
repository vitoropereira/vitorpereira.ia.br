import {
  cancelarNota,
  criarNota,
  editarNota,
  pagarImpostoNota,
} from "../actions";
import {
  diaSP,
  imposto,
  statusNota,
  totaisNotas,
  type Nota,
} from "../calculos";
import { FormAcao } from "./FormAcao";
import { campo } from "./estilos";
import { brl, dataBR, pct } from "./formato";

export function Card({
  titulo,
  valor,
  destaque,
}: {
  titulo: string;
  valor: string;
  destaque?: boolean;
}) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-muted-foreground text-xs">{titulo}</p>
      <p
        className={`text-lg font-semibold tabular-nums ${destaque ? "text-destructive" : ""}`}
      >
        {valor}
      </p>
    </div>
  );
}

const COR: Record<string, string> = {
  PAGO: "text-green-700",
  FUTURO: "text-muted-foreground",
  PENDENTE: "text-destructive",
  CANCELADA: "text-muted-foreground line-through",
};

function CamposNota({ n }: { n?: Nota }) {
  return (
    <>
      <label className="flex flex-col gap-1 text-xs">
        NF
        <input
          name="numero"
          required
          defaultValue={n?.numero}
          className={`${campo} w-24`}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Emissão
        <input
          type="date"
          name="data_emissao"
          required
          defaultValue={n?.data_emissao}
          className={campo}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Valor (R$)
        <input
          name="valor"
          required
          inputMode="decimal"
          defaultValue={n?.valor}
          className={`${campo} w-28`}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Alíquota (0 a 1)
        <input
          name="aliquota"
          required
          inputMode="decimal"
          defaultValue={n?.aliquota ?? 0.07}
          className={`${campo} w-20`}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Observação
        <input
          name="observacao"
          defaultValue={n?.observacao ?? ""}
          className={`${campo} w-40`}
        />
      </label>
    </>
  );
}

export function Notas({ notas, agora }: { notas: Nota[]; agora: Date }) {
  const t = totaisNotas(notas, agora);
  const hoje = diaSP(agora);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card titulo="Imposto pendente" valor={brl(t.pendente)} destaque />
        <Card titulo="Imposto pago" valor={brl(t.pago)} />
        <Card titulo="Imposto futuro" valor={brl(t.futuro)} />
        <Card titulo="Total de notas" valor={brl(t.totalNotas)} />
        <Card titulo="Saldo a pagar" valor={brl(t.saldo)} />
      </div>

      <section className="rounded-md border p-3">
        <h2 className="mb-2 text-sm font-semibold">Lançar nota</h2>
        <FormAcao action={criarNota} rotulo="Lançar">
          <CamposNota />
        </FormAcao>
      </section>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="bg-muted text-left text-xs">
            <tr>
              <th className="p-2">NF</th>
              <th className="p-2">Emissão</th>
              <th className="p-2 text-right">Valor</th>
              <th className="p-2 text-right">Alíq.</th>
              <th className="p-2 text-right">Imposto</th>
              <th className="p-2">Status</th>
              <th className="p-2">Ações</th>
            </tr>
          </thead>
          <tbody>
            {notas.length === 0 && (
              <tr>
                <td colSpan={7} className="text-muted-foreground p-3">
                  Nenhuma nota lançada.
                </td>
              </tr>
            )}
            {notas.map((n) => {
              const st = statusNota(n, agora);
              return (
                <tr key={n.id} className="border-t align-top">
                  <td className="p-2">{n.numero}</td>
                  <td className="p-2">{dataBR(n.data_emissao)}</td>
                  <td className="p-2 text-right tabular-nums">
                    {brl(n.valor)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {pct(n.aliquota)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {brl(imposto(n))}
                  </td>
                  <td className={`p-2 font-medium ${COR[st]}`}>
                    {st}
                    {n.imposto_pago !== null && n.imposto_pago_em && (
                      <span className="text-muted-foreground block text-xs font-normal">
                        {brl(n.imposto_pago)} em {dataBR(n.imposto_pago_em)}
                      </span>
                    )}
                  </td>
                  <td className="p-2">
                    {st !== "CANCELADA" && (
                      <div className="flex flex-col gap-2">
                        {st !== "PAGO" && (
                          <FormAcao
                            action={pagarImpostoNota}
                            rotulo="Pagar imposto"
                          >
                            <input type="hidden" name="id" value={n.id} />
                            <input
                              name="valor_pago"
                              required
                              inputMode="decimal"
                              defaultValue={String(imposto(n)).replace(
                                ".",
                                ",",
                              )}
                              aria-label="Valor pago (R$)"
                              className={`${campo} w-24`}
                            />
                            <input
                              type="date"
                              name="pago_em"
                              required
                              defaultValue={hoje}
                              aria-label="Data do pagamento"
                              className={campo}
                            />
                          </FormAcao>
                        )}
                        <details>
                          <summary className="cursor-pointer text-xs underline">
                            Editar
                          </summary>
                          <FormAcao
                            action={editarNota}
                            rotulo="Salvar"
                            className="mt-2 flex flex-wrap items-end gap-2"
                          >
                            <input type="hidden" name="id" value={n.id} />
                            <CamposNota n={n} />
                          </FormAcao>
                        </details>
                        <FormAcao action={cancelarNota} rotulo="Cancelar NF">
                          <input type="hidden" name="id" value={n.id} />
                        </FormAcao>
                      </div>
                    )}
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
