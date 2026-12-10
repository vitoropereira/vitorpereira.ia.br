import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ptOnlyPath = "/2026/12/07/idempotencia-nao-corrige-webhook-fora-de-ordem";
let pathname = ptOnlyPath;
const locale = "pt";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

vi.mock("next-intl", () => ({
  useLocale: () => locale,
  useTranslations: () => (key: string) => key,
}));

import { LangToggle } from "./LangToggle";

afterEach(() => {
  pathname = ptOnlyPath;
  document.head.innerHTML = "";
});

describe("LangToggle", () => {
  it("leva um post sem tradução para a lista no outro idioma", () => {
    render(<LangToggle />);

    expect(
      screen.getByRole("link", { name: "switchToEnglish" }),
    ).toHaveAttribute("href", "/en/posts");
  });

  it("usa o alternativo publicado quando o post tem tradução", () => {
    pathname = "/2026/07/18/arquitetura-mental-do-agente";
    document.head.innerHTML =
      '<link rel="alternate" hreflang="en" href="https://vitorpereira.ia.br/en/2026/07/18/arquitetura-mental-do-agente">';

    render(<LangToggle />);

    expect(
      screen.getByRole("link", { name: "switchToEnglish" }),
    ).toHaveAttribute("href", "/en/2026/07/18/arquitetura-mental-do-agente");
  });
});
