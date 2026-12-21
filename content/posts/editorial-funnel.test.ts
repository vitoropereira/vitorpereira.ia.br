import { readFileSync } from "node:fs";
import { join } from "node:path";

const postsRoot = join(process.cwd(), "content/posts/2026");

function postBody(date: string, slug: string, filename = "index.mdx"): string {
  return readFileSync(join(postsRoot, date, slug, filename), "utf8");
}

describe("trilha editorial de agentes", () => {
  it("liga os artigos publicados na ordem da série", () => {
    expect(postBody("07/18", "arquitetura-mental-do-agente")).toContain(
      "](/2026/07/25/ferramentas-como-contrato)",
    );

    const tools = postBody("07/25", "ferramentas-como-contrato");
    expect(tools).toContain("](/2026/08/11/memoria-de-agente)");
    expect(tools).not.toContain("o que os logs precisam mostrar");

    expect(postBody("08/11", "memoria-de-agente")).toContain(
      "](/2026/08/13/avaliar-agente-quatro-eixos)",
    );

    expect(postBody("08/13", "avaliar-agente-quatro-eixos")).toContain(
      "](/2026/08/15/limites-do-agente)",
    );
  });

  it.each([
    ["07/25", "ferramentas-como-contrato"],
    ["08/13", "avaliar-agente-quatro-eixos"],
    ["08/15", "limites-do-agente"],
  ])("leva leitores de %s/%s ao diagnóstico", (date, slug) => {
    const body = postBody(date, slug);

    expect(body).toContain("## Próximo passo");
    expect(body).toContain('<DiagnosticCTA locale="pt">');
  });

  it("publica o complemento operacional do vídeo sobre agentes", () => {
    const article = postBody("09/13", "agente-nao-amadurece-no-prompt");

    // O Prettier quebra o JSX em várias linhas; o teste não pode depender do espaçamento.
    expect(article).toMatch(/<Video\s+id="DjAUEtUpdbM"/);
    expect(article).toContain("](/2026/07/18/arquitetura-mental-do-agente)");
    expect(article).toContain("](/2026/07/25/ferramentas-como-contrato)");
    expect(article).toContain("](/2026/08/15/limites-do-agente)");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
  });

  it("publica o guia de logs como próximo passo verificável da série", () => {
    const article = postBody("09/17", "logs-para-operar-agentes");

    expect(article).toContain("date: 2026-09-17T10:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain("](/2026/07/25/ferramentas-como-contrato)");
    expect(article).toContain("](/2026/08/06/fila-que-guarda-o-payload-cru)");
    expect(article).toContain("](/2026/08/15/limites-do-agente)");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article).toContain("https://www.w3.org/TR/trace-context/");
    expect(article).toContain(
      "https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html",
    );
  });

  it("publica idempotência como controle do efeito externo", () => {
    const article = postBody("09/21", "idempotencia-efeito-externo");

    expect(article).toContain("date: 2026-09-21T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain("](/2026/09/17/logs-para-operar-agentes)");
    expect(article).toContain("](/2026/08/06/fila-que-guarda-o-payload-cru)");
    expect(article).toContain("](/2026/08/15/limites-do-agente)");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://docs.stripe.com/api/idempotent_requests",
    );
  });

  it("publica o contrato editorial de MDX como rota pública", () => {
    const article = postBody("10/01", "mdx-nao-e-so-texto");

    expect(article).toContain("date: 2026-10-01T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain("](/2026/09/21/idempotencia-efeito-externo)");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain('title="velite.config.ts"');
    expect(article).toContain('title="features/blog/lib/visibility.ts"');
  });

  it("publica read-only como contrato, não como promessa de segurança", () => {
    const article = postBody("10/05", "read-only-nao-e-politica-de-seguranca");

    expect(article).toContain("date: 2026-10-05T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain("](/2026/07/25/ferramentas-como-contrato)");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://modelcontextprotocol.io/specification/2025-11-25/server/tools",
    );
    expect(article).toContain('title="app/api/mcp/route.ts"');
  });

  it("preserva a passagem para ferramentas e diagnóstico na versão inglesa disponível", () => {
    expect(
      postBody("07/18", "arquitetura-mental-do-agente", "index.en.mdx"),
    ).toContain("](/en/2026/07/25/ferramentas-como-contrato)");

    const tools = postBody(
      "07/25",
      "ferramentas-como-contrato",
      "index.en.mdx",
    );
    expect(tools).toContain("## Next step");
    expect(tools).toContain('<DiagnosticCTA locale="en">');
    expect(tools).not.toContain("what the logs have to show");
  });

  it("publica que robots.txt não substitui o controle de acesso", () => {
    const article = postBody("10/15", "robots-nao-e-controle-de-acesso");

    expect(article).toContain("date: 2026-10-15T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://www.rfc-editor.org/rfc/rfc9309.html#section-2.5",
    );
    expect(article).toContain(
      "https://developers.google.com/search/docs/crawling-indexing/robots/intro?hl=pt-br",
    );
    expect(article).toContain(
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/403",
    );
  });

  it("publica RLS como controle de linha, não de coluna", () => {
    const article = postBody("10/19", "rls-nao-protege-coluna");

    expect(article).toContain("date: 2026-10-19T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://www.postgresql.org/docs/current/ddl-rowsecurity.html",
    );
    expect(article).toContain(
      "https://www.postgresql.org/docs/current/ddl-priv.html",
    );
    expect(article).toContain(
      "https://supabase.com/docs/guides/database/postgres/row-level-security",
    );
  });

  it("publica ausência de métrica como estado, não como zero", () => {
    const article = postBody("10/26", "zero-nao-e-dado-ausente");

    expect(article).toContain("date: 2026-10-26T11:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://www.postgresql.org/docs/current/functions-comparison.html",
    );
  });

  it("publica a fronteira entre código de PR e credenciais do CI", () => {
    const article = postBody(
      "11/16",
      "codigo-da-pr-nao-escolhe-credenciais-ci",
    );

    expect(article).toContain("date: 2026-11-16T10:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://docs.github.com/en/actions/reference/security/secure-use",
    );
    expect(article).toContain(
      "https://docs.github.com/en/actions/using-workflows/events-that-trigger-workflows#pull_request_target",
    );
    expect(article).toContain("](/2026/11/12/sessao-mcp-nao-e-autorizacao)");
  });

  it("publica cron como intenção observável, não como recibo de execução", () => {
    const article = postBody("11/26", "cron-nao-e-prova-de-execucao");

    expect(article).toContain("date: 2026-11-26T11:15:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule",
    );
    expect(article).toContain("](/2026/09/21/idempotencia-efeito-externo)");
    expect(article).toContain("scheduledFor");
    expect(article).toContain("effectKey");
  });

  it("publica CORS como política de browser, não como autenticação", () => {
    const article = postBody("12/21", "cors-nao-e-autenticacao");
    expect(article).toContain("date: 2026-12-21T10:00:00-03:00");
    expect(article).toContain("draft: false");
    expect(article).toContain('<DiagnosticCTA locale="pt">');
    expect(article.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(article).toContain(
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS",
    );
    expect(article).toContain(
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin",
    );
    expect(article).toContain("](/2026/09/21/idempotencia-efeito-externo)");

    const english = postBody(
      "12/21",
      "cors-nao-e-autenticacao",
      "index.en.mdx",
    );
    expect(english).toContain("date: 2026-12-21T10:00:00-03:00");
    expect(english).toContain("draft: false");
    expect(english).toContain('<DiagnosticCTA locale="en">');
    expect(english.match(/<DiagnosticCTA/g)).toHaveLength(1);
    expect(english).toContain(
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS",
    );
    expect(english).toContain(
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin",
    );
    expect(english).toContain("it must also retain an intent key");
    expect(english).not.toContain("/en/2026/09/21/idempotencia-efeito-externo");
  });
});
