import type { Evento } from "../queries";
import { dataHoraSP } from "./formato";

const ROTULO: Record<string, string> = {
  criar: "criou",
  editar: "editou",
  pagar_imposto: "pagou o imposto de",
  cancelar: "cancelou",
  pagar_parcela: "pagou",
  lancar_pagamento: "lançou",
};

export function Trilha({ eventos }: { eventos: Evento[] }) {
  return (
    <section className="rounded-md border p-3">
      <h2 className="mb-2 text-sm font-semibold">Últimos 20 eventos</h2>
      {eventos.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nenhum evento ainda.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {eventos.map((e) => (
            <li key={e.id}>
              <span className="text-muted-foreground tabular-nums">
                {dataHoraSP(e.created_at)}
              </span>{" "}
              {e.ator_email} {ROTULO[e.acao] ?? e.acao} {e.entidade}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
