// Régua de essencialidade: mesma ordem e cor dos emojis dos relatórios do
// Domus (🟢🔵🟣🟠🔴⚫⚪). As cores são variáveis CSS do wrapper da página
// (CORES_FAIXA), com valores próprios no tema escuro.

export const FAIXAS = [
  { k: 5, nome: "Essencial", cor: "var(--e5)" },
  { k: 4, nome: "Necessário", cor: "var(--e4)" },
  { k: 3, nome: "Importante", cor: "var(--e3)" },
  { k: 2, nome: "Conforto", cor: "var(--e2)" },
  { k: 1, nome: "Supérfluo", cor: "var(--e1)" },
  { k: 0, nome: "Juros e multa", cor: "var(--e0)" },
  { k: null, nome: "Não classificável", cor: "var(--enc)" },
] as const;

export const CORES_FAIXA =
  "[--e5:#0f8a6a] [--e4:#0a76ad] [--e3:#7c3aed] [--e2:#d97706] [--e1:#dc2626] [--e0:#334155] [--enc:#a3adbd] [--ok:#0f7a5c] " +
  "dark:[--e5:#34d399] dark:[--e4:#38bdf8] dark:[--e3:#a78bfa] dark:[--e2:#fbbf24] dark:[--e1:#f87171] dark:[--e0:#94a3b8] dark:[--enc:#475569] dark:[--ok:#34d399]";

export const faixaDe = (k: number | null) =>
  FAIXAS.find((f) => f.k === k) ?? FAIXAS[FAIXAS.length - 1];

// Cortável = faixas 1 (supérfluo) e 2 (conforto), como no Domus.
export const ehCortavel = (k: number | null) => k === 1 || k === 2;

export const PAPEL: Record<string, string> = {
  casa_pessoal: "casa e pessoal",
  trabalho: "trabalho",
  nao_usar: "não usar",
};
