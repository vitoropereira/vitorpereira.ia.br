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
  observacao: string | null;
};

export type OrigemPagamento = "dinheiro" | "imposto_nf" | "acordo";

// Dinheiro recebido no acordo. Não pertence a uma parcela: a cascata decide
// quais parcelas ele completa (ver `distribuir`).
export type Pagamento = {
  id: string;
  pago_em: string;
  valor: number;
  origem: OrigemPagamento;
  nota_id: string | null;
  nota_numero: string | null;
  observacao: string | null;
  cancelado_em: string | null;
};

export type StatusNota = "PAGO" | "FUTURO" | "PENDENTE" | "CANCELADA";
export type StatusParcela = "PAGA" | "PARCIAL" | "ATRASADA" | "A VENCER";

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

export type Pedaco = { pagamento: Pagamento; valor: number };

export type ParcelaDistribuida = Parcela & {
  recebido: number;
  falta: number;
  // De onde veio cada centavo desta parcela, na ordem em que entrou.
  pedacos: Pedaco[];
};

export type Distribuicao = {
  parcelas: ParcelaDistribuida[];
  // Recebido além da soma de todas as parcelas (não deveria acontecer).
  sobra: number;
};

const centavos = (n: number) => Math.round(n * 100);

// Cascata: os pagamentos, do mais antigo pro mais novo, enchem a parcela de
// menor número até o valor dela; o que sobra de um pagamento vai pra próxima.
// Exceção: o acordo quita parcelas INTEIRAS, então pula parcela já começada e
// só entra em parcela vazia. O buraco da começada fica pro próximo dinheiro ou
// imposto, que a completa e depois salta as parcelas do acordo.
// Parcela só fica PAGA quando recebe o valor inteiro, venha de quantos
// pagamentos vier. Conta em centavos inteiros: nada se perde no arredondamento.
export function distribuir(
  parcelas: Parcela[],
  pagamentos: Pagamento[],
): Distribuicao {
  const fila = pagamentos
    .filter((p) => !p.cancelado_em)
    .sort((a, b) => a.pago_em.localeCompare(b.pago_em)); // estável: mantém a ordem de lançamento
  const saida = [...parcelas]
    .sort((a, b) => a.numero - b.numero)
    .map((parcela) => ({
      parcela,
      falta: centavos(parcela.valor),
      pedacos: [] as Pedaco[],
    }));
  let sobra = 0;
  for (const pagamento of fila) {
    let resta = centavos(pagamento.valor);
    for (const alvo of saida) {
      if (resta === 0) break;
      if (alvo.falta === 0) continue;
      if (pagamento.origem === "acordo" && alvo.pedacos.length > 0) continue;
      const usa = Math.min(alvo.falta, resta);
      alvo.pedacos.push({ pagamento, valor: usa / 100 });
      alvo.falta -= usa;
      resta -= usa;
    }
    sobra += resta;
  }
  return {
    parcelas: saida.map(({ parcela, falta, pedacos }) => ({
      ...parcela,
      recebido: (centavos(parcela.valor) - falta) / 100,
      falta: falta / 100,
      pedacos,
    })),
    sobra: sobra / 100,
  };
}

export function statusParcela(
  parcela: ParcelaDistribuida,
  hoje: Date,
): StatusParcela {
  if (parcela.falta === 0) return "PAGA";
  if (parcela.vencimento < diaSP(hoje)) return "ATRASADA";
  return parcela.recebido > 0 ? "PARCIAL" : "A VENCER";
}

export type ResumoParcelas = {
  pago: number;
  pagas: number;
  total: number;
  proxima: ParcelaDistribuida | null;
  atrasadas: number;
  sobra: number;
};

export function resumoParcelas(d: Distribuicao, hoje: Date): ResumoParcelas {
  let pago = 0;
  let pagas = 0;
  let atrasadas = 0;
  let proxima: ParcelaDistribuida | null = null;
  for (const p of d.parcelas) {
    pago += centavos(p.recebido);
    const st = statusParcela(p, hoje);
    if (st === "PAGA") pagas += 1;
    else {
      proxima ??= p;
      if (st === "ATRASADA") atrasadas += 1;
    }
  }
  return {
    pago: pago / 100,
    pagas,
    total: d.parcelas.length,
    proxima,
    atrasadas,
    sobra: d.sobra,
  };
}
