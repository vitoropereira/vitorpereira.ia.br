"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { swapLocale } from "@/lib/i18n/routeMap";

type Locale = "pt" | "en";

function isPostPath(pathname: string) {
  return /^\/(?:en\/)?\d{4}\/\d{2}\/\d{2}\/[^/]+$/.test(pathname);
}

function fallbackHref(pathname: string, target: Locale) {
  // O toggle roda no layout global e não recebe o post resolvido pelo servidor.
  // Sem um par publicado, a lista do outro idioma é um fallback deliberado.
  if (isPostPath(pathname)) return target === "en" ? "/en/posts" : "/posts";
  return swapLocale(pathname, target);
}

const subscribe = () => () => {};

function publishedAlternate(pathname: string, target: Locale) {
  if (typeof document === "undefined" || !isPostPath(pathname)) return null;

  const hreflang = target === "en" ? "en" : "pt-BR";
  const rawHref = document
    .querySelector(`link[rel="alternate"][hreflang="${hreflang}"]`)
    ?.getAttribute("href");

  return rawHref ? new URL(rawHref, window.location.origin).pathname : null;
}

export function LangToggle() {
  const locale = useLocale() as Locale;
  const pathname = usePathname();
  const t = useTranslations("langToggle");

  const target = locale === "pt" ? "en" : "pt";
  const alternate = useSyncExternalStore(
    subscribe,
    () => publishedAlternate(pathname, target),
    () => null,
  );
  const href = alternate ?? fallbackHref(pathname, target);
  const label =
    target === "en" ? t("switchToEnglish") : t("switchToPortuguese");
  const flag = target === "en" ? "EN" : "PT";

  return (
    <Link
      href={href}
      aria-label={label}
      onClick={() => {
        document.cookie = `NEXT_LOCALE=${target}; path=/; max-age=${60 * 60 * 24 * 365}`;
      }}
      className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
    >
      {flag}
    </Link>
  );
}
