// Catálogo das seções do /admin. Seção nova = entrada aqui + página que chama
// `requireAdmin("<slug>")`; a lista de permitidos (ADMIN_ACCESS) só referencia
// estes slugs.
//
// `sensivel`: o `*` do ADMIN_ACCESS não a concede, e além da listagem
// explícita o e-mail tem de ser o CASA_OWNER_EMAIL (ver lib/admin/access.ts).
export const ADMIN_SECTIONS = [
  { slug: "redes", label: "Redes sociais", href: "/admin/redes" },
  { slug: "fabrica", label: "Fábrica (dev-flow)", href: "/admin/fabrica" },
  {
    slug: "casa",
    label: "Dados financeiros",
    href: "/admin/financas",
    sensivel: true,
  },
  // O slug fica `financas` porque o ADMIN_ACCESS de produção já o usa.
  {
    slug: "financas",
    label: "Acordo 4trip",
    href: "/admin/financas/acordo-4trip",
  },
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number]["slug"];

export function isSensivel(slug: string): boolean {
  return ADMIN_SECTIONS.some(
    (s) => s.slug === slug && "sensivel" in s && s.sensivel,
  );
}
