// Registro de presença pelo leitor da Guarda.
//
// Cada código registra só o que identifica: o crachá registra a pessoa, o
// adesivo registra o veículo. A presença do carro não mexe na do dono.
//
// Leitura no mesmo sentido da anterior (faltou uma saída ou uma entrada) não
// bloqueia: registra e devolve um aviso. A entrada que ficou aberta é encerrada
// como SAIDA_NAO_REGISTRADA, sem inventar horário de saída.

import type { Entry, VehicleMovement } from "@prisma/client";

import { digitsOnly } from "../lib/cpf.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { militarLabel, vehicleOwner, type OwnerType } from "../lib/owner.js";
import { incrementEntryCounter, incrementExitCounter, recordStayDuration } from "../helpers/prometheus.js";
import {
  prismaAccessRepository,
  type AccessRepository,
  type CloseInfo,
  type PersonRef,
} from "../repositories/access-repository.js";
import { prismaMilitarRepository, type MilitarRepository } from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
} from "../repositories/permissionario-repository.js";
import { prismaVehicleRepository, type VehicleRepository } from "../repositories/vehicle-repository.js";
import type { ScanInput } from "../schemas/access-schema.js";

export const MISSING_EXIT = "SAIDA_NAO_REGISTRADA";
// O leitor às vezes lê o mesmo código duas vezes.
export const REPEAT_WINDOW_MS = 10_000;
export const UNDO_WINDOW_MS = 10 * 60_000;

export type BlockReason =
  | "INATIVO"
  | "NAO_AUTORIZADO"
  | "SEM_DONO"
  | "VEICULO_INATIVO"
  | "DONO_INATIVO";

export interface ScanWarning {
  code: "SEM_SAIDA" | "SEM_ENTRADA" | "CPF_PENDENTE" | "CNH_PENDENTE" | "NAO_MIGRADO";
  since?: Date;
}

export interface ScanSubject {
  kind: ScanInput["kind"];
  id: number;
  name: string;
  detail: string;
  imagePath: string | null;
  licensePlate?: string;
  carModel?: string;
  color?: string;
}

export interface ScanOwner {
  type: OwnerType | "legado";
  id: number | null;
  name: string;
  imagePath: string | null;
  inside: boolean | null; // null = sem controle de presença (dado não migrado)
}

export interface ScanResult {
  status: "registered" | "repeated" | "blocked";
  mode: ScanInput["mode"];
  reason?: BlockReason;
  subject: ScanSubject;
  owner?: ScanOwner | null;
  warnings: ScanWarning[];
  record?: { target: "person" | "vehicle"; id: number; time: Date };
}

export interface Operator {
  login: string;
  role: string;
}

export interface AccessServiceOptions {
  repository?: AccessRepository;
  militares?: MilitarRepository;
  permissionarios?: PermissionarioRepository;
  vehicles?: VehicleRepository;
  now?: () => Date;
}

type Person = PersonRef & {
  name: string;
  detail: string;
  active: boolean;
  imagePath: string | null;
  phoneNumber: string | null;
};

function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - new Date(from).getTime()) / 3_600_000;
}

export function createAccessService(options: AccessServiceOptions = {}) {
  const repository = options.repository ?? prismaAccessRepository;
  const militares = options.militares ?? prismaMilitarRepository;
  const permissionarios = options.permissionarios ?? prismaPermissionarioRepository;
  const vehicles = options.vehicles ?? prismaVehicleRepository;
  const now = options.now ?? (() => new Date());

  function missingExit(by: string): CloseInfo {
    return { closeReason: MISSING_EXIT, closedAt: now(), closedBy: by };
  }

  async function loadPerson(kind: OwnerType, input: { id?: number; key?: string }): Promise<Person> {
    if (kind === "militar") {
      const m = input.id ? await militares.findById(input.id) : await militares.findByCpf(input.key ?? "");
      if (!m) throw notFound("Militar não encontrado");
      return {
        kind,
        id: m.id,
        cpf: m.CPF,
        completeName: m.completeName,
        name: militarLabel(m),
        detail: m.section || m.company || "",
        active: m.active,
        imagePath: m.imagePath,
        phoneNumber: m.phoneNumber,
      };
    }
    const p = input.id
      ? await permissionarios.findById(input.id)
      : await permissionarios.findByCpf(input.key ?? "");
    if (!p) throw notFound("Permissionário não encontrado");
    return {
      kind,
      id: p.id,
      cpf: p.CPF,
      completeName: p.completeName,
      name: p.completeName,
      detail: p.local ?? "",
      active: p.active,
      imagePath: p.imagePath,
      phoneNumber: p.phoneNumber,
    };
  }

  async function scanPerson(kind: OwnerType, input: ScanInput, operator: Operator): Promise<ScanResult> {
    const person = await loadPerson(kind, input);
    const base: Omit<ScanResult, "status"> = {
      mode: input.mode,
      subject: {
        kind,
        id: person.id,
        name: person.name,
        detail: person.detail,
        imagePath: person.imagePath,
      },
      warnings: [],
    };

    if (person.cpf && (await repository.isUnauthorized(person.cpf))) {
      return { ...base, status: "blocked", reason: "NAO_AUTORIZADO" };
    }
    if (!person.active) return { ...base, status: "blocked", reason: "INATIVO" };

    const time = now();
    const last = await repository.findLastEntry(person);
    if (last && last.type === input.mode && time.getTime() - last.time.getTime() < REPEAT_WINDOW_MS) {
      return { ...base, status: "repeated" };
    }

    const open = await repository.findOpenEntry(person);
    const isExit = input.mode === "Saída";
    if (!isExit && open) base.warnings.push({ code: "SEM_SAIDA", since: open.time });
    if (isExit && !open) base.warnings.push({ code: "SEM_ENTRADA" });
    if (!person.cpf) base.warnings.push({ code: "CPF_PENDENTE" });

    const entry = await repository.saveEntry(
      { ...entryData(person, input.mode, input.medium, time, operator.login), closesId: open?.id ?? null },
      !isExit && open ? missingExit(operator.login) : null
    );

    if (isExit) {
      incrementExitCounter(kind);
      if (open) recordStayDuration(kind, hoursBetween(open.time, time));
    } else {
      incrementEntryCounter(kind, false, "success");
    }

    return { ...base, status: "registered", record: { target: "person", id: entry.id, time: entry.time } };
  }

  async function scanVehicle(input: ScanInput, operator: Operator): Promise<ScanResult> {
    const vehicle = input.id ? await vehicles.findById(input.id) : await vehicles.findByPlate(input.key ?? "");
    if (!vehicle) throw notFound("Veículo não encontrado");

    const owner = vehicleOwner(vehicle);
    const isExit = input.mode === "Saída";
    const open = await repository.findOpenMovement(vehicle.id);

    let ownerInfo: ScanOwner | null = null;
    if (owner) {
      let inside: boolean | null = null;
      if (owner.type !== "legado" && owner.id !== null) {
        inside = Boolean(
          await repository.findOpenEntry({
            kind: owner.type,
            id: owner.id,
            cpf: owner.cpf,
            completeName: owner.completeName,
          })
        );
      }
      ownerInfo = { type: owner.type, id: owner.id, name: owner.name, imagePath: owner.imagePath, inside };
    }

    const base: Omit<ScanResult, "status"> = {
      mode: input.mode,
      subject: {
        kind: "vehicle",
        id: vehicle.id,
        name: vehicle.licensePlate,
        detail: `${vehicle.carModel} - ${vehicle.color}`,
        imagePath: null,
        licensePlate: vehicle.licensePlate,
        carModel: vehicle.carModel,
        color: vehicle.color,
      },
      owner: ownerInfo,
      warnings: [],
    };

    if (owner?.cpf && (await repository.isUnauthorized(owner.cpf))) {
      return { ...base, status: "blocked", reason: "NAO_AUTORIZADO" };
    }
    // Carro que já está dentro pode sair mesmo bloqueado; senão ficaria preso
    // no sistema.
    const reason: BlockReason | null = !vehicle.active
      ? "VEICULO_INATIVO"
      : !owner
      ? "SEM_DONO"
      : !owner.active
      ? "DONO_INATIVO"
      : null;
    if (reason && !(isExit && open)) return { ...base, status: "blocked", reason };

    const time = now();
    const last = await repository.findLastMovement(vehicle.id);
    if (last && last.type === input.mode && time.getTime() - last.time.getTime() < REPEAT_WINDOW_MS) {
      return { ...base, status: "repeated" };
    }

    if (!isExit && open) base.warnings.push({ code: "SEM_SAIDA", since: open.time });
    if (isExit && !open) base.warnings.push({ code: "SEM_ENTRADA" });
    if (owner?.type === "legado") base.warnings.push({ code: "NAO_MIGRADO" });
    else if (owner?.cnhPending) base.warnings.push({ code: "CNH_PENDENTE" });

    const movement = await repository.saveMovement(
      {
        type: input.mode,
        medium: input.medium,
        vehicleId: vehicle.id,
        licensePlate: vehicle.licensePlate,
        carModel: vehicle.carModel,
        color: vehicle.color,
        ownerType: owner?.type ?? null,
        ownerName: owner?.name ?? null,
        registeredBy: operator.login,
        closesId: open?.id ?? null,
        time,
      },
      !isExit && open ? missingExit(operator.login) : null
    );

    return {
      ...base,
      status: "registered",
      record: { target: "vehicle", id: movement.id, time: movement.time },
    };
  }

  function checkUndo(record: { time: Date; cancelledAt: Date | null }, lastId: number | undefined, id: number, operator: Operator) {
    if (record.cancelledAt) throw conflict("Este registro já foi desfeito");
    if (operator.role !== "S2" && now().getTime() - record.time.getTime() > UNDO_WINDOW_MS) {
      throw forbidden("Passaram mais de 10 minutos. Peça a correção à S2");
    }
    if (lastId !== id) {
      throw conflict("Há um registro mais recente; desfaça-o primeiro");
    }
  }

  async function personOfEntry(entry: Entry): Promise<Person> {
    if (entry.militarId) return loadPerson("militar", { id: entry.militarId });
    if (entry.permissionarioId) return loadPerson("permissionario", { id: entry.permissionarioId });
    throw badRequest("Este registro não é de militar ou permissionário do leitor");
  }

  function entryData(person: Person, type: ScanInput["mode"], medium: ScanInput["medium"], time: Date, by: string) {
    return {
      type,
      isVisitor: false,
      isPermissionario: person.kind === "permissionario",
      isScheduled: false,
      name: person.name,
      idNumber: person.cpf ?? "",
      licensePlate: "",
      carModel: "",
      color: "",
      time,
      // Texto vazio (não null): a tela inicial devolve estes campos em POST /exits.
      target: person.detail,
      contactPerson: "",
      phoneNumber: person.phoneNumber ?? "",
      imagePath: person.imagePath,
      militarId: person.kind === "militar" ? person.id : null,
      permissionarioId: person.kind === "permissionario" ? person.id : null,
      medium,
      registeredBy: by,
      exited: type === "Saída" ? null : false,
    };
  }

  return {
    async scan(input: ScanInput, operator: Operator): Promise<ScanResult> {
      return input.kind === "vehicle"
        ? scanVehicle(input, operator)
        : scanPerson(input.kind, input, operator);
    },

    // Desfazer: marca como cancelado (não apaga) e reabre a entrada que o
    // registro tinha encerrado.
    async cancel(target: "person" | "vehicle", id: number, operator: Operator): Promise<void> {
      if (target === "vehicle") {
        const movement = await repository.getMovement(id);
        if (!movement) throw notFound("Registro não encontrado");
        const last = movement.vehicleId ? await repository.findLastMovement(movement.vehicleId) : movement;
        checkUndo(movement, last?.id, id, operator);
        await repository.cancelMovement(movement, operator.login);
        return;
      }
      const entry = await repository.getEntry(id);
      if (!entry) throw notFound("Registro não encontrado");
      const person = await personOfEntry(entry);
      const last = await repository.findLastEntry(person);
      checkUndo(entry, last?.id, id, operator);
      await repository.cancelEntry(entry, operator.login);
    },

    // Baixa manual (Militares/Veículos na OM): registra a saída agora, como a
    // leitura no modo SAÍDA, para ela constar nos relatórios.
    async close(target: "person" | "vehicle", id: number, operator: Operator): Promise<void> {
      const time = now();
      const checkOpen = (record: Entry | VehicleMovement) => {
        if (record.type !== "Entrada" || record.exited || record.cancelledAt) {
          throw conflict("Esta entrada já está encerrada");
        }
      };

      if (target === "vehicle") {
        const movement = await repository.getMovement(id);
        if (!movement) throw notFound("Registro não encontrado");
        checkOpen(movement);
        const exit = await repository.exitMovement(id, {
          type: "Saída",
          medium: "manual",
          vehicleId: movement.vehicleId,
          licensePlate: movement.licensePlate,
          carModel: movement.carModel,
          color: movement.color,
          ownerType: movement.ownerType,
          ownerName: movement.ownerName,
          registeredBy: operator.login,
          time,
        });
        if (!exit) throw conflict("Esta entrada já está encerrada");
        return;
      }

      const entry = await repository.getEntry(id);
      if (!entry) throw notFound("Registro não encontrado");
      const person = await personOfEntry(entry);
      checkOpen(entry);
      const exit = await repository.exitEntry(id, entryData(person, "Saída", "manual", time, operator.login));
      if (!exit) throw conflict("Esta entrada já está encerrada");
      incrementExitCounter(person.kind);
      recordStayDuration(person.kind, hoursBetween(entry.time, time));
    },

    // Usado ao inativar uma pessoa que está dentro.
    async closePresence(person: PersonRef, by: string): Promise<void> {
      const open = await repository.findOpenEntry(person);
      if (open) await repository.closeEntry(open.id, missingExit(by));
    },

    async militaresInside() {
      const entries = await repository.listOpenMilitarEntries();
      return entries.map((entry) => ({
        id: entry.id,
        militarId: entry.militarId,
        name: entry.name,
        section: entry.target,
        imagePath: entry.imagePath,
        time: entry.time,
      }));
    },

    // Todos os carros dentro: adesivos lidos e carros de visitantes com visita
    // em aberto (o carro do visitante entra e sai com ele).
    async vehiclesInside() {
      const [movements, visitors, allVehicles] = await Promise.all([
        repository.listOpenMovements(),
        repository.listOpenVisitorCars(),
        vehicles.findMany(),
      ]);
      const byId = new Map(allVehicles.map((vehicle) => [vehicle.id, vehicle]));

      const registered = await Promise.all(
        movements.map(async (movement) => {
          const vehicle = movement.vehicleId ? byId.get(movement.vehicleId) : undefined;
          const owner = vehicle ? vehicleOwner(vehicle) : null;
          let ownerInside: boolean | null = null;
          if (owner && owner.type !== "legado" && owner.id !== null) {
            ownerInside = Boolean(
              await repository.findOpenEntry({
                kind: owner.type,
                id: owner.id,
                cpf: owner.cpf,
                completeName: owner.completeName,
              })
            );
          }
          return {
            id: movement.id as number | null,
            source: (owner?.type ?? movement.ownerType ?? "legado") as string,
            licensePlate: movement.licensePlate,
            carModel: movement.carModel,
            color: movement.color,
            ownerName: owner?.name ?? movement.ownerName,
            ownerInside,
            time: movement.time,
          };
        })
      );

      const visiting = visitors.map((entry) => ({
        id: null as number | null,
        source: "visitante",
        licensePlate: entry.licensePlate,
        carModel: entry.carModel,
        color: entry.color,
        ownerName: entry.name as string | null,
        ownerInside: true as boolean | null,
        time: entry.time,
      }));

      return [...registered, ...visiting].sort((a, b) => b.time.getTime() - a.time.getTime());
    },

    movements(from: Date, to: Date) {
      return repository.listMovements(from, to);
    },
  };
}

export type AccessService = ReturnType<typeof createAccessService>;

export const accessService = createAccessService();

export function personRef(kind: OwnerType, p: { id: number; CPF: string | null; completeName: string }): PersonRef {
  return { kind, id: p.id, cpf: p.CPF ? digitsOnly(p.CPF) : null, completeName: p.completeName };
}
