// shortcut: o @types/node do repo é o 20, sem tipos de `node:sqlite` (Node 22.5+).
// Declara só o que o casa-etl usa; apague quando o @types/node subir para 22+.
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string, options?: { readOnly?: boolean });
    prepare(sql: string): { all(...params: unknown[]): unknown[] };
    close(): void;
  }
}
