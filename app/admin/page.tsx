import Link from "next/link";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { ADMIN_SECTIONS } from "@/lib/admin/sections";
import { lerAlertas } from "@/features/casa/alertas";
import { casaConfigurado, getCasaDb } from "@/features/casa/db";
import { logout } from "./login/actions";

// Junto do banco (sa-east-1): em iad1 cada consulta cruza o continente.
export const preferredRegion = "gru1";

export default async function AdminIndexPage() {
  const { email, sections } = await requireAdmin();
  const visible = ADMIN_SECTIONS.filter((s) => sections.includes(s.slug));
  const nAlertas = sections.includes("casa") ? await contarAlertas() : 0;

  return (
    <>
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Admin</h1>
          <p className="text-muted-foreground text-sm">{email}</p>
        </div>
        <form action={logout}>
          <Button type="submit" variant="outline">
            Sair
          </Button>
        </form>
      </header>

      {visible.length === 0 ? (
        <p className="text-muted-foreground">
          Nenhuma seção disponível para este e-mail.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((s) => (
            <li key={s.slug}>
              <Link href={s.href} className="underline underline-offset-4">
                {s.label}
              </Link>
              {s.slug === "casa" && nAlertas > 0 && (
                <Link
                  href="/admin/financas/previsoes"
                  className="bg-destructive ml-2 rounded-full px-2 py-0.5 text-xs text-white"
                >
                  {nAlertas} {nAlertas === 1 ? "alerta" : "alertas"}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// Selo do dono: um erro do banco não derruba o índice do admin.
async function contarAlertas() {
  if (!casaConfigurado()) return 0;
  try {
    return (await lerAlertas(getCasaDb().query)).length;
  } catch {
    return 0;
  }
}
