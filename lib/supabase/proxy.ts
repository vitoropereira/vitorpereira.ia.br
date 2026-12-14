import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hardenCookie, supabaseAuthEnv } from "./env";

// Renova o access token (dura ~1h) antes de a página rodar, para a sessão não
// cair no meio do uso. É conforto, não trava: quem decide acesso é o
// requireAdmin, no servidor. Sem env configurada, só segue.
export async function updateSession(
  request: NextRequest,
  requestHeaders: Headers,
  rewriteTo?: URL,
) {
  // rewriteTo: o subdomínio do admin serve /admin/* em caminho limpo.
  const seguir = () =>
    rewriteTo
      ? NextResponse.rewrite(rewriteTo, {
          request: { headers: requestHeaders },
        })
      : NextResponse.next({ request: { headers: requestHeaders } });
  let response = seguir();

  let env: ReturnType<typeof supabaseAuthEnv>;
  try {
    env = supabaseAuthEnv();
  } catch {
    return response;
  }
  const { url, key } = env;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        // O cookie renovado precisa ir na request (para a página ler o token
        // novo) e na response (para o browser guardar).
        requestHeaders.set("cookie", request.cookies.toString());
        response = seguir();
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, hardenCookie(options));
        }
        for (const [k, v] of Object.entries(headers)) {
          response.headers.set(k, v);
        }
      },
    },
  });

  try {
    await supabase.auth.getUser();
  } catch {
    // Auth fora do ar não derruba a página; o requireAdmin manda pro login.
  }
  return response;
}
