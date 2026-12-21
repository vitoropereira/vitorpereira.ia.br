// Peça comum às visões do financeiro da casa: a seção com título.

export function Secao({
  titulo,
  sub,
  children,
}: {
  titulo: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <header>
        <h2 className="font-semibold">{titulo}</h2>
        {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
      </header>
      {children}
    </section>
  );
}
