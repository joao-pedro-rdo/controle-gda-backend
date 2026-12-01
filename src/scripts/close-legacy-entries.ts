// Encerra as entradas que o sistema antigo deixou abertas.
//
// O controle-gda gravava a saída do permissionário como um registro à parte e
// nunca marcava a entrada como encerrada. Sem este script, todo o histórico de
// permissionários (e visitantes esquecidos) aparece como "dentro da OM".
//
// Rode uma vez, na migração, antes de liberar o sistema. Por padrão só simula:
//   npm run close:legacy-entries
//   npm run close:legacy-entries -- --apply
// Entradas sem saída só são encerradas depois de 24h (mude com --hours=48).
//
// Nada é apagado e nenhum horário de saída é inventado: sem saída gravada, a
// entrada fica como SAIDA_NAO_REGISTRADA. Militares antigos não entram aqui:
// não aparecem em nenhuma lista de presença.

import { prisma } from "../lib/prisma.js";
import { MISSING_EXIT } from "../services/access-service.js";

export interface LegacyEntry {
  id: number;
  type: string;
  isVisitor: boolean;
  isPermissionario: boolean | null;
  name: string;
  time: Date;
  exited: boolean | null;
}

export interface ClosePlan {
  // Há uma saída gravada depois da entrada.
  withExit: LegacyEntry[];
  // Sem saída: nova entrada depois dela, ou mais antiga que o limite.
  missingExit: LegacyEntry[];
  // Recentes: continuam dentro.
  kept: LegacyEntry[];
}

const personKey = (entry: LegacyEntry) => entry.name.trim().toLowerCase().replace(/\s+/g, " ");

// `entries`: entradas e saídas antigas de permissionários e visitantes.
export function planClose(entries: LegacyEntry[], now: Date, hours = 24): ClosePlan {
  const plan: ClosePlan = { withExit: [], missingExit: [], kept: [] };
  const byPerson = new Map<string, LegacyEntry[]>();
  for (const entry of entries) {
    if (!entry.isPermissionario) continue;
    const key = personKey(entry);
    byPerson.set(key, [...(byPerson.get(key) ?? []), entry]);
  }
  for (const list of byPerson.values()) list.sort((a, b) => a.time.getTime() - b.time.getTime() || a.id - b.id);

  for (const entry of entries) {
    if (entry.type !== "Entrada" || entry.exited) continue;
    if (entry.isPermissionario) {
      const list = byPerson.get(personKey(entry)) as LegacyEntry[];
      const next = list[list.indexOf(entry) + 1];
      if (next) {
        (next.type === "Saída" ? plan.withExit : plan.missingExit).push(entry);
        continue;
      }
    }
    const old = now.getTime() - entry.time.getTime() > hours * 3_600_000;
    (old ? plan.missingExit : plan.kept).push(entry);
  }
  return plan;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const hoursArg = process.argv.find((arg) => arg.startsWith("--hours="));
  const hours = hoursArg ? Number(hoursArg.slice("--hours=".length)) : 24;
  if (!(hours > 0)) throw new Error("--hours deve ser um número maior que zero");

  const entries = await prisma.entry.findMany({
    where: {
      OR: [{ isPermissionario: true }, { isVisitor: true }],
      isScheduled: false,
      cancelledAt: null,
      // Só registros antigos: os do leitor novo têm `medium`.
      medium: null,
    },
    select: {
      id: true,
      type: true,
      isVisitor: true,
      isPermissionario: true,
      name: true,
      time: true,
      exited: true,
    },
    orderBy: { id: "asc" },
  });
  const now = new Date();
  const plan = planClose(entries, now, hours);

  console.log(`Encerrar, com saída gravada: ${plan.withExit.length}`);
  console.log(`Encerrar como saída não registrada: ${plan.missingExit.length}`);
  console.log(`Continuam dentro (menos de ${hours}h): ${plan.kept.length}`);
  for (const entry of plan.kept) {
    console.log(`  ${entry.name} - ${entry.time.toISOString()} (${entry.isPermissionario ? "permissionário" : "visitante"})`);
  }

  if (!apply) {
    console.log("\nSimulação: nada foi gravado. Rode com --apply para gravar.");
    return;
  }

  const BATCH = 1000;
  const close = async (list: LegacyEntry[], data: object) => {
    for (let i = 0; i < list.length; i += BATCH) {
      await prisma.entry.updateMany({
        where: { id: { in: list.slice(i, i + BATCH).map((entry) => entry.id) } },
        data: { exited: true, ...data },
      });
    }
  };
  await close(plan.withExit, {});
  await close(plan.missingExit, { closeReason: MISSING_EXIT, closedAt: now, closedBy: "migração" });
  console.log("\nEntradas encerradas.");
}

// Executa só quando chamado direto (o teste importa apenas a função pura).
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/close-legacy-entries.ts")) {
  main()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
