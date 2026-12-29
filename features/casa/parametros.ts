// searchParams do Dados financeiros. Tudo que vem da URL passa por aqui antes
// de tocar uma query: valor fora da lista conhecida cai no padrão.

export type Aba = "consolidado" | "fatura";

export type Parametros = { mes: string; aba: Aba; cartao: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lerParametros(
  sp: { mes?: string; aba?: string; cartao?: string },
  mesesCarregados: string[],
): Parametros {
  const ultimo = mesesCarregados.at(-1) ?? "";
  return {
    // Só mês que existe no banco; o resto (inclusive SQL injetado) vira o último.
    mes: sp.mes && mesesCarregados.includes(sp.mes) ? sp.mes : ultimo,
    aba: sp.aba === "fatura" ? "fatura" : "consolidado",
    cartao: sp.cartao && UUID.test(sp.cartao) ? sp.cartao.toLowerCase() : null,
  };
}

export function href(p: Partial<Parametros>): string {
  const u = new URLSearchParams();
  if (p.mes) u.set("mes", p.mes);
  if (p.aba && p.aba !== "consolidado") u.set("aba", p.aba);
  if (p.cartao) u.set("cartao", p.cartao);
  const s = u.toString();
  return `/admin/financas${s ? `?${s}` : ""}`;
}

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

export const mesLongo = (mes: string) =>
  `${MESES[Number(mes.slice(5)) - 1]} de ${mes.slice(0, 4)}`;

export const mesCurto = (mes: string) =>
  `${MESES[Number(mes.slice(5)) - 1].slice(0, 3)}/${mes.slice(2, 4)}`;

// "2026-12-07" → "07/12"
export const diaMes = (d: string | null) =>
  d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—";

// "2027-01" → "2026-12"
export const mesAnterior = (mes: string) =>
  mes.endsWith("-01")
    ? `${Number(mes.slice(0, 4)) - 1}-12`
    : `${mes.slice(0, 5)}${String(Number(mes.slice(5)) - 1).padStart(2, "0")}`;
