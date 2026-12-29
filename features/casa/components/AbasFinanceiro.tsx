import Link from "next/link";

// Abas das finanças da casa, só em páginas que exigem a seção `casa`.
// O Acordo 4trip fica fora: tem página própria, aberta pelo índice do admin.
const ABAS = [
  ["casa", "Dados financeiros", "/admin/financas"],
  ["previsoes", "Orçamento", "/admin/financas/previsoes"],
] as const;

export function AbasFinanceiro({ ativa }: { ativa: (typeof ABAS)[number][0] }) {
  return (
    <nav
      aria-label="Seções financeiras"
      className="flex gap-4 border-b text-sm"
    >
      {ABAS.map(([slug, rotulo, href]) => (
        <Link
          key={slug}
          href={href}
          aria-current={ativa === slug ? "page" : undefined}
          className={`-mb-px border-b-2 px-1 pb-2 ${ativa === slug ? "border-foreground font-semibold" : "text-muted-foreground border-transparent"}`}
        >
          {rotulo}
        </Link>
      ))}
    </nav>
  );
}
