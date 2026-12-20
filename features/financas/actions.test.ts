// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { criarFakeDb, type FakeDb } from "./fakeDb";

const { getUser, revalidatePath, estado } = vi.hoisted(() => ({
  getUser: vi.fn(),
  revalidatePath: vi.fn(),
  estado: { db: null as unknown },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("./db", () => ({ getFinancasDb: () => estado.db }));

import {
  cancelarNota,
  cancelarPagamento,
  criarNota,
  editarNota,
  editarParcela,
  lancarPagamento,
  pagarImpostoNota,
} from "./actions";

const ID = "3f1c2b4e-1111-4222-8333-444455556666";

const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, val] of Object.entries(o)) fd.set(k, val);
  return fd;
};

const notaRow = {
  id: ID,
  numero: "1",
  data_emissao: "2026-12-01",
  valor: "1000.00",
  aliquota: "0.0700",
  imposto_pago: null,
  imposto_pago_em: null,
  cancelada_em: null,
  observacao: null,
};
const parcelaRow = {
  id: ID,
  numero: 1,
  valor: "500.00",
  vencimento: "2026-12-10",
  observacao: null,
};
const pagamentoRow = {
  id: ID,
  pago_em: "2026-12-04",
  valor: "870.57",
  origem: "imposto_nf",
  nota_id: ID,
  nota_numero: "1",
  observacao: null,
  cancelado_em: null,
};

let db: FakeDb;
const usar = (rotas: Parameters<typeof criarFakeDb>[0] = []) => {
  db = criarFakeDb(rotas);
  estado.db = db;
};
const comSessao = (email: string) =>
  getUser.mockResolvedValue({ data: { user: { email } }, error: null });

beforeEach(() => {
  vi.stubEnv("ADMIN_ACCESS", "socio@y.com:financas,outro@y.com:redes");
  getUser.mockReset();
  revalidatePath.mockReset();
  usar();
});

const validos: [string, (fd: FormData) => Promise<unknown>, FormData][] = [
  [
    "criarNota",
    (fd) => criarNota(null, fd),
    form({ numero: "1", data_emissao: "2026-12-01", valor: "100" }),
  ],
  [
    "editarNota",
    (fd) => editarNota(null, fd),
    form({ id: ID, numero: "1", data_emissao: "2026-12-01", valor: "100" }),
  ],
  [
    "pagarImpostoNota",
    (fd) => pagarImpostoNota(null, fd),
    form({ id: ID, pago_em: "2026-12-04", valor_pago: "70" }),
  ],
  ["cancelarNota", (fd) => cancelarNota(null, fd), form({ id: ID })],
  [
    "lancarPagamento",
    (fd) => lancarPagamento(null, fd),
    form({ pago_em: "2026-12-04", valor: "1000", origem: "dinheiro" }),
  ],
  ["cancelarPagamento", (fd) => cancelarPagamento(null, fd), form({ id: ID })],
  [
    "editarParcela",
    (fd) => editarParcela(null, fd),
    form({ id: ID, valor: "10", vencimento: "2026-12-10" }),
  ],
];

describe("escrita não autorizada", () => {
  it.each(validos)(
    "%s sem a seção financas: 403 e 0 chamadas no db",
    async (_n, acao, fd) => {
      comSessao("outro@y.com");
      expect(await acao(fd)).toMatchObject({ ok: false, status: 403 });
      expect(db.chamadas).toHaveLength(0);
      expect(db.transacoes).toBe(0);
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );

  it.each(validos)(
    "%s sem sessão: 401 e 0 chamadas no db",
    async (_n, acao, fd) => {
      getUser.mockResolvedValue({ data: { user: null }, error: null });
      expect(await acao(fd)).toMatchObject({ ok: false, status: 401 });
      expect(db.chamadas).toHaveLength(0);
      expect(db.transacoes).toBe(0);
    },
  );
});

describe("validação antes do banco", () => {
  it("valor zero: 400 e 0 chamadas", async () => {
    comSessao("socio@y.com");
    const r = await criarNota(
      null,
      form({ numero: "1", data_emissao: "2026-12-01", valor: "0" }),
    );
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(db.chamadas).toHaveLength(0);
  });
});

describe("criarNota", () => {
  it("grava a nota e o evento na mesma transação, com o e-mail da sessão", async () => {
    comSessao("Socio@Y.com");
    usar([[/insert into public\.vitor_fin_notas/, [notaRow]]]);
    const r = await criarNota(
      null,
      form({
        numero: "1",
        data_emissao: "2026-12-01",
        valor: "1000",
        aliquota: "0.07",
        // forjado no form: não pode chegar ao banco
        ator_email: "forjado@evil.com",
      }),
    );
    expect(r).toEqual({ ok: true });
    expect(db.transacoes).toBe(1);
    const evento = db.chamadas.find((c) =>
      c.text.includes("insert into public.vitor_fin_eventos"),
    )!;
    expect(evento.params[3]).toBe("socio@y.com");
    expect(JSON.stringify(db.chamadas)).not.toContain("forjado@evil.com");
    expect(evento.params[1]).toBe(ID);
    expect(evento.params[2]).toBe("criar");
    expect(evento.params[4]).toBeNull();
    expect(JSON.parse(String(evento.params[5]))).toMatchObject({
      id: ID,
      valor: 1000,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/financas/acordo-4trip");
  });

  it("NF repetida vira 409", async () => {
    comSessao("socio@y.com");
    const erroUnico = Object.assign(new Error("dup"), { code: "23505" });
    db = criarFakeDb([
      [
        /insert into public\.vitor_fin_notas/,
        () => {
          throw erroUnico;
        },
      ],
    ]);
    estado.db = db;
    const r = await criarNota(
      null,
      form({ numero: "1", data_emissao: "2026-12-01", valor: "10" }),
    );
    expect(r).toMatchObject({ ok: false, status: 409 });
  });
});

describe("edição e pagamento gravam antes e depois", () => {
  it("pagarImpostoNota", async () => {
    comSessao("socio@y.com");
    let lidas = 0;
    usar([
      [
        /select .* from public\.vitor_fin_notas where id/s,
        () => [lidas++ === 0 ? notaRow : notaRow],
      ],
      [
        /update public\.vitor_fin_notas set imposto_pago_em/,
        [{ ...notaRow, imposto_pago: "70.00", imposto_pago_em: "2026-12-04" }],
      ],
    ]);
    const r = await pagarImpostoNota(
      null,
      form({ id: ID, pago_em: "2026-12-04", valor_pago: "70" }),
    );
    expect(r).toEqual({ ok: true });
    const evento = db.chamadas.find((c) =>
      c.text.includes("vitor_fin_eventos"),
    )!;
    expect(evento.params[2]).toBe("pagar_imposto");
    expect(JSON.parse(String(evento.params[4])).imposto_pago_em).toBeNull();
    expect(JSON.parse(String(evento.params[5])).imposto_pago).toBe(70);
    expect(JSON.parse(String(evento.params[5])).imposto_pago_em).toBe(
      "2026-12-04",
    );
  });

  it("registro inexistente: 404 e nenhum evento", async () => {
    comSessao("socio@y.com");
    const r = await cancelarNota(null, form({ id: ID }));
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(db.chamadas.some((c) => c.text.includes("vitor_fin_eventos"))).toBe(
      false,
    );
  });

  it("nota já cancelada: 404 e nenhum evento", async () => {
    comSessao("socio@y.com");
    usar([[/select .* from public\.vitor_fin_notas where id/s, [notaRow]]]);
    const r = await cancelarNota(null, form({ id: ID }));
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(db.chamadas.some((c) => c.text.includes("vitor_fin_eventos"))).toBe(
      false,
    );
  });

  it("editarParcela registra evento de parcela", async () => {
    comSessao("socio@y.com");
    usar([
      [/select .* from public\.vitor_fin_parcelas where id/s, [parcelaRow]],
      [/update public\.vitor_fin_parcelas/, [parcelaRow]],
    ]);
    expect(
      await editarParcela(
        null,
        form({ id: ID, valor: "600", vencimento: "2026-12-20" }),
      ),
    ).toEqual({ ok: true });
    const eventos = db.chamadas.filter((c) =>
      c.text.includes("insert into public.vitor_fin_eventos"),
    );
    expect(eventos.map((e) => [e.params[0], e.params[2]])).toEqual([
      ["parcela", "editar"],
    ]);
  });

  it("lancarPagamento de imposto grava com a NF e registra evento", async () => {
    comSessao("socio@y.com");
    usar([
      [/select .* from public\.vitor_fin_notas where id/s, [notaRow]],
      [/insert into public\.vitor_fin_pagamentos/, [pagamentoRow]],
    ]);
    const r = await lancarPagamento(
      null,
      form({
        pago_em: "2026-12-04",
        valor: "870,57",
        origem: "imposto_nf",
        nota_id: ID,
      }),
    );
    expect(r).toEqual({ ok: true });
    const ins = db.chamadas.find((c) =>
      c.text.includes("insert into public.vitor_fin_pagamentos"),
    );
    expect(ins?.params).toEqual(["2026-12-04", 870.57, "imposto_nf", ID, null]);
    const ev = db.chamadas.find((c) =>
      c.text.includes("insert into public.vitor_fin_eventos"),
    );
    expect([ev?.params[0], ev?.params[2], ev?.params[3]]).toEqual([
      "pagamento",
      "lancar_pagamento",
      "socio@y.com",
    ]);
  });

  it("imposto de NF cancelada não abate: 404 e nada gravado", async () => {
    comSessao("socio@y.com");
    usar([
      [
        /select .* from public\.vitor_fin_notas where id/s,
        [{ ...notaRow, cancelada_em: "2026-12-01 10:00" }],
      ],
    ]);
    const r = await lancarPagamento(
      null,
      form({
        pago_em: "2026-12-04",
        valor: "100",
        origem: "imposto_nf",
        nota_id: ID,
      }),
    );
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(
      db.chamadas.some((c) =>
        /insert into public\.vitor_fin_(pagamentos|eventos)/.test(c.text),
      ),
    ).toBe(false);
  });

  it("pagamento já cancelado: 404 e nenhum evento", async () => {
    comSessao("socio@y.com");
    // Só o select (where g.id) acha a linha; o update exige cancelado_em null
    // e volta vazio, como no banco quando já foi cancelado.
    usar([[/where g\.id = \$1/, [pagamentoRow]]]);
    const r = await cancelarPagamento(null, form({ id: ID }));
    expect(r).toMatchObject({ ok: false, status: 404 });
    expect(db.chamadas.some((c) => c.text.includes("vitor_fin_eventos"))).toBe(
      false,
    );
  });
});
