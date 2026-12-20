// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN");
  }),
}));
// O banco do acordo não pode ser tocado por esta página: qualquer import dele
// que chegue a ser chamado derruba o teste.
vi.mock("@/features/financas/db", () => ({
  financasConfigurado: () => {
    throw new Error("tocou o banco do acordo");
  },
  getFinancasDb: () => {
    throw new Error("tocou o banco do acordo");
  },
}));

import DadosFinanceirosPage from "./page";

const comUsuario = (email: string) =>
  getUser.mockResolvedValue({ data: { user: { email } }, error: null });
const props = (aba?: string) => ({ searchParams: Promise.resolve({ aba }) });

beforeEach(() => {
  vi.stubEnv(
    "ADMIN_ACCESS",
    "dono@y.com:casa|financas,socio@y.com:financas,root@y.com:*,outro@y.com:casa,x@y.com:redes",
  );
  vi.stubEnv("CASA_OWNER_EMAIL", "dono@y.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
  getUser.mockReset();
});

describe("/admin/financas — resistência", () => {
  it("A1: sem sessão vai para o login", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/login",
    );
  });

  it("A2: o sócio (só financas) é mandado para o acordo", async () => {
    comUsuario("socio@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
  });

  it("A3: * não é dono, vai para o acordo como o sócio", async () => {
    comUsuario("root@y.com");
    vi.stubEnv("CASA_OWNER_EMAIL", "root@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
  });

  it("A4: listado com casa mas diferente do dono dá 403", async () => {
    comUsuario("outro@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
  });

  it("A5: CASA_OWNER_EMAIL vazia barra até o dono (cai no acordo)", async () => {
    comUsuario("dono@y.com");
    vi.stubEnv("CASA_OWNER_EMAIL", "");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow(
      "REDIRECT:/admin/financas/acordo-4trip",
    );
    comUsuario("outro@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
  });

  it("sem nenhuma das duas seções dá 403", async () => {
    comUsuario("x@y.com");
    await expect(DadosFinanceirosPage(props())).rejects.toThrow("FORBIDDEN");
  });

  it("link antigo ?aba= do acordo segue para a rota nova, para os dois perfis", async () => {
    for (const email of ["socio@y.com", "dono@y.com"]) {
      comUsuario(email);
      await expect(DadosFinanceirosPage(props("parcelas"))).rejects.toThrow(
        "REDIRECT:/admin/financas/acordo-4trip?aba=parcelas",
      );
    }
  });

  it("aba desconhecida não vira parâmetro do redirect", async () => {
    comUsuario("socio@y.com");
    await expect(DadosFinanceirosPage(props("x&y=1"))).rejects.toThrow(
      /^REDIRECT:\/admin\/financas\/acordo-4trip$/,
    );
  });
});

describe("/admin/financas — conteúdo", () => {
  it("A6: o dono vê Dados financeiros com as duas abas", async () => {
    comUsuario("Dono@Y.com");
    const html = renderToStaticMarkup(await DadosFinanceirosPage(props()));
    expect(html).toContain("<h1");
    expect(html).toContain("Dados financeiros");
    expect(html).toContain('href="/admin/financas/acordo-4trip"');
  });
});
