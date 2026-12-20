import { brl } from "@/features/financas/components/formato";

// Peças comuns às visões: o quadro de números (uma faixa só, com divisórias)
// e as barras horizontais de categoria.

export type Celula = {
  rotulo: string;
  valor: string;
  nota?: React.ReactNode;
};

export function Quadro({ celulas }: { celulas: Celula[] }) {
  return (
    <div className="bg-card grid grid-cols-2 rounded-lg border md:grid-cols-4">
      {celulas.map((c, i) => (
        <div
          key={c.rotulo}
          className={`flex flex-col gap-0.5 px-4 py-3 ${i % 2 ? "border-l" : ""} ${i >= 2 ? "border-t md:border-t-0" : ""} ${i === 2 ? "md:border-l" : ""}`}
        >
          <span className="text-muted-foreground text-xs">{c.rotulo}</span>
          <span className="text-lg font-semibold tracking-tight tabular-nums sm:text-2xl">
            {c.valor}
          </span>
          {c.nota && <span className="text-xs">{c.nota}</span>}
        </div>
      ))}
    </div>
  );
}

// Gasto que caiu é bom (verde); que subiu, ruim. Sem base, não compara.
export function Variacao({
  atual,
  anterior,
  contra,
}: {
  atual: number;
  anterior: number | null;
  contra: string;
}) {
  if (anterior == null || anterior === 0)
    return <span className="text-muted-foreground">sem mês anterior</span>;
  const d = atual - anterior;
  const p = (d / anterior) * 100;
  const sinal = d < 0 ? "−" : "+";
  return (
    <span className={d <= 0 ? "text-(--ok)" : "text-destructive"}>
      {d <= 0 ? "↓" : "↑"} {brl(Math.abs(d))} ({sinal}
      {Math.abs(p).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)
      contra {contra}
    </span>
  );
}

export function Barras({
  linhas,
  total,
}: {
  linhas: { nome: string; total: number }[];
  total: number;
}) {
  const max = Math.max(...linhas.map((l) => l.total), 0);
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {linhas.map((l) => (
        <li
          key={l.nome}
          className="grid grid-cols-[minmax(0,14rem)_1fr_auto] items-center gap-3"
        >
          <span className="truncate">{l.nome}</span>
          <span className="bg-muted h-2.5 rounded-full">
            <span
              className="bg-primary block h-full rounded-full"
              style={{ width: `${max ? (l.total / max) * 100 : 0}%` }}
            />
          </span>
          <span className="text-right tabular-nums">
            {brl(l.total)}{" "}
            <span className="text-muted-foreground text-xs">
              {total
                ? `${((l.total / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`
                : ""}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Secao({
  titulo,
  sub,
  children,
}: {
  titulo: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <header>
        <h2 className="font-semibold">{titulo}</h2>
        {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
      </header>
      {children}
    </section>
  );
}
