export const brl = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    n,
  );

// "2026-12-04" → "04/12/2026", sem passar por Date (evita deslocar o dia).
export const dataBR = (d: string | null) =>
  d ? d.slice(0, 10).split("-").reverse().join("/") : "—";

export const pct = (n: number) =>
  `${(n * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

// Evento vem em UTC; mostra no horário de Brasília.
export const dataHoraSP = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
