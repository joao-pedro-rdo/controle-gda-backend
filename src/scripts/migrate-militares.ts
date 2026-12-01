// Cria os Militares a partir dos dados que ficavam dentro de cada veículo, e os
// veículos dos permissionários a partir da placa que ficava no cadastro deles.
//
// Rode depois de `normalize:documents`. Por padrão só simula. Para gravar:
//   npm run migrate:militares -- --apply
// No Docker:
//   docker compose ... exec backend npm run migrate:militares -- --apply
//
// Até rodar, o leitor continua aceitando os adesivos antigos (aviso "não
// migrado"). Nada é apagado: as colunas antigas ficam como estão. Pode ser
// rodado de novo: só olha veículos ainda sem dono e placas ainda não migradas.

import { prisma } from "../lib/prisma.js";
import { digitsOnly, isValidCpf } from "../lib/cpf.js";
import { splitTagName } from "../lib/pg.js";
import { isValidCnhNumber } from "../lib/text-rules.js";
import { isValidPlate } from "../schemas/vehicles-schema.js";
import { normalizePlateValue } from "./normalize-documents.js";

export interface LegacyVehicle {
  id: number;
  updatedAt: Date;
  licensePlate: string;
  completeName: string | null;
  tagName: string | null;
  driverLicense: string | null;
  idNumber: string | null;
  company: string | null;
  section: string | null;
}

export interface LegacyPermissionario {
  id: number;
  completeName: string;
  CPF: string;
  active: boolean;
  licensePlate: string | null;
  carModel: string | null;
  color: string | null;
}

export interface MilitarPlan {
  // Militar já cadastrado que recebe os veículos, ou os dados para criar um.
  existingId?: number;
  data: {
    completeName: string;
    warName: string;
    pg: string | null;
    CPF: string | null;
    driverLicense: string | null;
    company: string | null;
    section: string | null;
  };
  vehicleIds: number[];
}

export interface CarPlan {
  permissionarioId: number;
  licensePlate: string;
  carModel: string;
  color: string;
}

export interface MigrationPlan {
  militares: MilitarPlan[];
  cars: CarPlan[];
  // O que a S2 precisa revisar pela tela.
  pending: string[];
}

const text = (value: string | null | undefined) => (value ?? "").trim();
// O CSV antigo gravava "N/A" no que faltava.
const textOrNull = (value: string | null | undefined) => text(value).replace(/^n\/?a$/i, "") || null;

function cnhOrNull(value: string | null | undefined): string | null {
  const digits = digitsOnly(text(value));
  return isValidCnhNumber(digits) ? digits : null;
}

function militarData(vehicle: LegacyVehicle, cpf: string | null): MilitarPlan["data"] {
  const { pg, warName } = splitTagName(text(vehicle.tagName) || text(vehicle.completeName));
  return {
    completeName: text(vehicle.completeName) || text(vehicle.tagName),
    warName,
    pg,
    CPF: cpf,
    driverLicense: cnhOrNull(vehicle.driverLicense),
    company: textOrNull(vehicle.company),
    section: textOrNull(vehicle.section),
  };
}

export function planMigration(
  // Veículos ainda sem dono.
  vehicles: LegacyVehicle[],
  militares: { id: number; CPF: string | null }[],
  permissionarios: LegacyPermissionario[],
  // Placas de todos os veículos já cadastrados.
  plates: { licensePlate: string; permissionarioId: number | null }[]
): MigrationPlan {
  const plan: MigrationPlan = { militares: [], cars: [], pending: [] };
  const militarByCpf = new Map(militares.filter((m) => m.CPF).map((m) => [m.CPF as string, m.id]));
  const activePermissionarios = new Set(permissionarios.filter((p) => p.active).map((p) => p.CPF));
  const groups = new Map<string, LegacyVehicle[]>();

  const review = (data: MilitarPlan["data"], label: string) => {
    if (!data.pg) plan.pending.push(`${label}: P/G não reconhecido em "${data.warName}"`);
    if (!data.driverLicense) plan.pending.push(`${label}: CNH pendente`);
  };

  for (const vehicle of vehicles) {
    // Sem nome antigo: veio do CSV novo sem dono, é vinculado pela tela.
    if (!text(vehicle.completeName) && !text(vehicle.tagName)) continue;
    const cpf = digitsOnly(text(vehicle.idNumber));
    if (!isValidCpf(cpf)) {
      const data = militarData(vehicle, null);
      plan.militares.push({ data, vehicleIds: [vehicle.id] });
      const label = `Veículo ${vehicle.licensePlate} (${text(vehicle.tagName)})`;
      plan.pending.push(`${label}: CPF ${cpf ? "inválido" : "ausente"}, criado como "CPF pendente"`);
      review(data, label);
      continue;
    }
    groups.set(cpf, [...(groups.get(cpf) ?? []), vehicle]);
  }

  for (const [cpf, group] of groups) {
    const placas = group.map((v) => v.licensePlate).join(", ");
    if (activePermissionarios.has(cpf)) {
      plan.pending.push(
        `Veículo ${placas}: o CPF do dono já é de um permissionário ativo; vincule pela tela`
      );
      continue;
    }

    // Dados diferentes para o mesmo CPF: vale o registro mais recente.
    const [newest, ...older] = [...group].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    );
    const data = militarData(newest, cpf);
    data.driverLicense ??= older.map((v) => cnhOrNull(v.driverLicense)).find(Boolean) ?? null;
    const label = `Militar ${text(newest.tagName) || data.completeName} (${placas})`;

    const fields = ["completeName", "tagName", "company", "section"] as const;
    for (const other of older) {
      for (const field of fields) {
        if (text(other[field]) && text(other[field]) !== text(newest[field])) {
          plan.pending.push(
            `${label}: ${field} divergente, "${text(other[field])}" em ${other.licensePlate}; vale "${text(newest[field])}"`
          );
        }
      }
    }

    const existingId = militarByCpf.get(cpf);
    plan.militares.push({ existingId, data, vehicleIds: group.map((v) => v.id) });
    if (existingId === undefined) review(data, label);
  }

  const taken = new Map(plates.map((p) => [normalizePlateValue(p.licensePlate), p.permissionarioId]));
  for (const p of permissionarios) {
    const raw = text(p.licensePlate);
    if (!raw || /^n\/?a$/i.test(raw)) continue;
    if (!isValidPlate(raw)) {
      plan.pending.push(`Permissionário ${p.completeName}: placa "${raw}" inválida, não migrada`);
      continue;
    }
    const licensePlate = normalizePlateValue(raw);
    if (taken.has(licensePlate)) {
      if (taken.get(licensePlate) !== p.id) {
        plan.pending.push(
          `Permissionário ${p.completeName}: a placa ${licensePlate} já está em outro cadastro, não migrada`
        );
      }
      continue;
    }
    taken.set(licensePlate, p.id);
    plan.cars.push({
      permissionarioId: p.id,
      licensePlate,
      carModel: text(p.carModel) || "Não informado",
      color: text(p.color) || "Não informada",
    });
    plan.pending.push(`Permissionário ${p.completeName} (${licensePlate}): CNH pendente`);
  }

  return plan;
}

async function main() {
  const apply = process.argv.includes("--apply");

  const [vehicles, militares, permissionarios, plates] = await Promise.all([
    prisma.vehicles.findMany({
      where: { militarId: null, permissionarioId: null },
      orderBy: { id: "asc" },
    }),
    prisma.militar.findMany({ select: { id: true, CPF: true } }),
    prisma.permissionario.findMany({ orderBy: { id: "asc" } }),
    prisma.vehicles.findMany({ select: { licensePlate: true, permissionarioId: true } }),
  ]);
  const plan = planMigration(vehicles, militares, permissionarios, plates);

  const created = plan.militares.filter((m) => m.existingId === undefined);
  const linked = plan.militares.reduce((sum, m) => sum + m.vehicleIds.length, 0);
  console.log(`Militares a criar: ${created.length}`);
  console.log(`Veículos a vincular: ${linked}`);
  console.log(`Veículos de permissionário a criar: ${plan.cars.length}`);
  console.log(`\nPara a S2 revisar: ${plan.pending.length}`);
  for (const line of plan.pending) console.log(`  ${line}`);

  if (!apply) {
    console.log("\nSimulação: nada foi gravado. Rode com --apply para gravar.");
    return;
  }

  await prisma.$transaction(
    async (tx) => {
      for (const item of plan.militares) {
        const militarId =
          item.existingId ?? (await tx.militar.create({ data: item.data })).id;
        await tx.vehicles.updateMany({
          where: { id: { in: item.vehicleIds }, militarId: null, permissionarioId: null },
          data: { militarId },
        });
      }
      for (const car of plan.cars) await tx.vehicles.create({ data: car });
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  console.log("\nMigração gravada.");
}

// Executa só quando chamado direto (o teste importa apenas as funções puras).
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/migrate-militares.ts")) {
  main()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
