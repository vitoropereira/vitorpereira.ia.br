import type { Alerta } from "../alertas";
import { Md } from "./Relatorio";

// Lista dos alertas do mês corrente, no topo do Orçamento. Sem alerta, nada.
export function Alertas({ alertas }: { alertas: Alerta[] }) {
  if (alertas.length === 0) return null;
  return (
    <section aria-label="Alertas" className="flex flex-col gap-1.5">
      <h2 className="text-sm font-semibold">
        Alertas de agora ({alertas.length})
      </h2>
      <ul className="flex flex-col gap-1 text-sm">
        {alertas.map((a) => (
          <li
            key={a.texto}
            className={`border-l-2 pl-2 ${a.nivel === "urgente" ? "border-destructive" : "border-amber-500"}`}
          >
            <Md texto={a.texto} />
          </li>
        ))}
      </ul>
    </section>
  );
}
