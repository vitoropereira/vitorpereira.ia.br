// Regras de status e totais do controle financeiro. Funções puras: a página e
// as actions só decidem com o que sai daqui, então é aqui que os testes pesam.
//
// Datas viajam como "YYYY-MM-DD" (coluna `date`), sem hora: comparar string
// nesse formato é comparar data, e evita o deslocamento de fuso do `Date`.

export type Nota = {
  id: string;
  numero: string;
  data_emissao: string;
  valor: number;
  aliquota: number;
  imposto_pago: number | null;
  imposto_pago_em: string | null;
  cancelada_em: string | null;
  observacao: string | null;
};

export type Parcela = {
  id: string;
  numero: number;
  valor: number;
  vencimento: string;
  valor_pago: number | null;
  paga_em: string | null;
  observacao: string | null;
};

export type StatusNota = "PAGO" | "FUTURO" | "PENDENTE" | "CANCELADA";
export type StatusParcela = "PAGA" | "ATRASADA" | "A VENCER";

const FUSO = "America/Sao_Paulo";

// O dia de hoje em Brasília. `en-CA` formata como YYYY-MM-DD.
export function diaSP(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

const mesDe = (dia: string) => dia.slice(0, 7);

// Centavos: soma de float acumula erro (0.1 + 0.2), e dinheiro não pode.
export const arredondar = (n: number) => Math.round(n * 100) / 100;

export const imposto = (n: Pick<Nota, "valor" | "aliquota">) =>
  arredondar(n.valor * n.aliquota);

// FUTURO = nota de um mês que ainda não chegou: o imposto nem venceu. O mês
// conta no fuso de Brasília, senão a virada do mês às 21h já mudaria a nota.
export function statusNota(nota: Nota, hoje: Date): StatusNota {
  if (nota.cancelada_em) return "CANCELADA";
  if (nota.imposto_pago !== null) return "PAGO";
  if (mesDe(nota.data_emissao) > mesDe(diaSP(hoje))) return "FUTURO";
  return "PENDENTE";
}

export function statusParcela(parcela: Parcela, hoje: Date): StatusParcela {
  if (parcela.valor_pago !== null) return "PAGA";
  return parcela.vencimento < diaSP(hoje) ? "ATRASADA" : "A VENCER";
}

export type TotaisNotas = {
  pendente: number;
  pago: number;
  futuro: number;
  totalNotas: number;
  // Imposto devido (não cancelado) menos o imposto efetivamente pago.
  saldo: number;
};

// Nota cancelada fica fora de tudo: não é faturamento nem imposto devido.
export function totaisNotas(notas: Nota[], hoje: Date): TotaisNotas {
  let pendente = 0;
  let pago = 0;
  let futuro = 0;
  let totalNotas = 0;
  let devido = 0;
  for (const n of notas) {
    const st = statusNota(n, hoje);
    if (st === "CANCELADA") continue;
    totalNotas += n.valor;
    devido += imposto(n);
    if (st === "PAGO") pago += n.imposto_pago ?? 0;
    else if (st === "FUTURO") futuro += imposto(n);
    else pendente += imposto(n);
  }
  return {
    pendente: arredondar(pendente),
    pago: arredondar(pago),
    futuro: arredondar(futuro),
    totalNotas: arredondar(totalNotas),
    saldo: arredondar(devido - pago),
  };
}

export type ResumoParcelas = {
  pago: number;
  pagas: number;
  total: number;
  proxima: Parcela | null;
  atrasadas: number;
};

export function resumoParcelas(
  parcelas: Parcela[],
  hoje: Date,
): ResumoParcelas {
  let pago = 0;
  let pagas = 0;
  let atrasadas = 0;
  const abertas: Parcela[] = [];
  for (const p of parcelas) {
    if (statusParcela(p, hoje) === "PAGA") {
      pago += p.valor_pago ?? 0;
      pagas += 1;
    } else {
      abertas.push(p);
      if (statusParcela(p, hoje) === "ATRASADA") atrasadas += 1;
    }
  }
  abertas.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  return {
    pago: arredondar(pago),
    pagas,
    total: parcelas.length,
    proxima: abertas[0] ?? null,
    atrasadas,
  };
}
