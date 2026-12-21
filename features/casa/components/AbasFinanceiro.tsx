import Link from "next/link";

// Abas "Dados financeiros · Acordo 4trip". Só o dono as vê: a página decide
// no servidor (pela seção `casa`) se renderiza isto; o sócio não recebe nem o
// rótulo da outra aba.
const ABAS = [
  ["casa", "Dados financeiros", "/admin/financas"],
  ["previsoes", "Previsões", "/admin/financas/previsoes"],
  ["acordo", "Acordo 4trip", "/admin/financas/acordo-4trip"],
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
