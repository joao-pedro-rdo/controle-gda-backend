import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));

import { planClose, type LegacyEntry } from "../../scripts/close-legacy-entries.js";

const NOW = new Date("2026-12-01T12:00:00Z");
let id = 1;
const row = (type: string, hoursAgo: number, data: Partial<LegacyEntry> = {}): LegacyEntry => ({
  id: id++,
  type,
  isVisitor: false,
  isPermissionario: true,
  name: "Carlos Pires",
  time: new Date(NOW.getTime() - hoursAgo * 3_600_000),
  exited: null,
  ...data,
});
const visitor = { isVisitor: true, isPermissionario: false };

describe("close-legacy-entries", () => {
  it("encerra a entrada seguida de saída, mesmo com nome em outra caixa", () => {
    const entry = row("Entrada", 5);
    const plan = planClose([row("Saída", 2, { name: " CARLOS  pires" }), entry], NOW);
    expect(plan).toEqual({ withExit: [entry], missingExit: [], kept: [] });
  });

  it("entrada seguida de outra entrada fica sem saída registrada; a última continua dentro", () => {
    const first = row("Entrada", 10);
    const last = row("Entrada", 3);
    expect(planClose([first, last], NOW)).toEqual({ withExit: [], missingExit: [first], kept: [last] });
  });

  it("a saída de outra pessoa não encerra", () => {
    const entry = row("Entrada", 5);
    expect(planClose([entry, row("Saída", 2, { name: "Ana Lima" })], NOW).kept).toEqual([entry]);
  });

  it("sem saída: encerra só depois do limite de horas", () => {
    const old = row("Entrada", 30, { ...visitor, name: "Esquecido" });
    const recent = row("Entrada", 20, { ...visitor, name: "Dentro" });
    expect(planClose([old, recent], NOW)).toMatchObject({ missingExit: [old], kept: [recent] });
    expect(planClose([old, recent], NOW, 48).kept).toEqual([old, recent]);
  });

  it("ignora o que já foi encerrado", () => {
    expect(planClose([row("Entrada", 50, { exited: true })], NOW)).toEqual({ withExit: [], missingExit: [], kept: [] });
  });
});
