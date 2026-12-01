// Presença de pessoas (Entry) e de veículos (VehicleMovement) registrada pelo
// leitor da Guarda.

import type { Entry, Prisma, VehicleMovement } from "@prisma/client";

import { prisma } from "../lib/prisma.js";
import type { OwnerType } from "../lib/owner.js";

export interface PersonRef {
  kind: OwnerType;
  id: number;
  cpf: string | null;
  completeName: string;
}

export interface CloseInfo {
  closeReason: string;
  closedAt: Date;
  closedBy: string;
}

export type PersonRecordData = Prisma.EntryUncheckedCreateInput;
export type MovementData = Prisma.VehicleMovementUncheckedCreateInput;

export interface AccessRepository {
  isUnauthorized(cpf: string): Promise<boolean>;

  findOpenEntry(person: PersonRef): Promise<Entry | null>;
  findLastEntry(person: PersonRef): Promise<Entry | null>;
  // Grava o registro e, na mesma transação, encerra a entrada `closesId`.
  saveEntry(data: PersonRecordData, close: CloseInfo | null): Promise<Entry>;
  getEntry(id: number): Promise<Entry | null>;
  closeEntry(id: number, close: CloseInfo): Promise<Entry>;
  // Grava a saída da entrada `openId`; null se ela já tinha sido encerrada.
  exitEntry(openId: number, data: PersonRecordData): Promise<Entry | null>;
  cancelEntry(record: Entry, by: string): Promise<Entry>;

  findOpenMovement(vehicleId: number): Promise<VehicleMovement | null>;
  findLastMovement(vehicleId: number): Promise<VehicleMovement | null>;
  saveMovement(data: MovementData, close: CloseInfo | null): Promise<VehicleMovement>;
  getMovement(id: number): Promise<VehicleMovement | null>;
  exitMovement(openId: number, data: MovementData): Promise<VehicleMovement | null>;
  cancelMovement(record: VehicleMovement, by: string): Promise<VehicleMovement>;

  listOpenMilitarEntries(): Promise<Entry[]>;
  listOpenMovements(): Promise<VehicleMovement[]>;
  listOpenVisitorCars(): Promise<Entry[]>;
  listMovements(from: Date, to: Date): Promise<VehicleMovement[]>;
}

// Registros antigos de permissionário não têm permissionarioId: casa pelo CPF
// ou, quando gravados com a antiga Identidade, pelo nome.
export function personWhere(person: PersonRef): Prisma.EntryWhereInput {
  if (person.kind === "militar") return { militarId: person.id };
  const cpf = person.cpf ?? "";
  const masked = cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return {
    isPermissionario: true,
    OR: [
      { permissionarioId: person.id },
      { permissionarioId: null, idNumber: { in: [cpf, masked] } },
      { permissionarioId: null, name: person.completeName },
    ],
  };
}

const LATEST = [{ time: "desc" as const }, { id: "desc" as const }];
const STILL_INSIDE = { OR: [{ exited: null }, { exited: false }] };

export const prismaAccessRepository: AccessRepository = {
  async isUnauthorized(cpf) {
    return (await prisma.pessoaNaoAutorizada.count({ where: { CPF: cpf } })) > 0;
  },

  findOpenEntry(person) {
    return prisma.entry.findFirst({
      where: {
        type: "Entrada",
        isScheduled: false,
        cancelledAt: null,
        AND: [STILL_INSIDE, personWhere(person)],
      },
      orderBy: LATEST,
    });
  },

  findLastEntry(person) {
    return prisma.entry.findFirst({
      where: { ...personWhere(person), isScheduled: false, cancelledAt: null },
      orderBy: LATEST,
    });
  },

  saveEntry(data, close) {
    return prisma.$transaction(async (tx) => {
      const entry = await tx.entry.create({ data });
      if (data.closesId) {
        await tx.entry.update({
          where: { id: data.closesId },
          data: { exited: true, ...(close ?? {}) },
        });
      }
      return entry;
    });
  },

  getEntry(id) {
    return prisma.entry.findUnique({ where: { id } });
  },

  closeEntry(id, close) {
    return prisma.entry.update({ where: { id }, data: { exited: true, ...close } });
  },

  exitEntry(openId, data) {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.entry.updateMany({
        where: { id: openId, cancelledAt: null, ...STILL_INSIDE },
        data: { exited: true },
      });
      return count === 0 ? null : tx.entry.create({ data: { ...data, closesId: openId } });
    });
  },

  cancelEntry(record, by) {
    return prisma.$transaction(async (tx) => {
      if (record.closesId) {
        await tx.entry.update({
          where: { id: record.closesId },
          data: { exited: false, closeReason: null, closedAt: null, closedBy: null },
        });
      }
      return tx.entry.update({
        where: { id: record.id },
        data: { cancelledAt: new Date(), cancelledBy: by, exited: true },
      });
    });
  },

  findOpenMovement(vehicleId) {
    return prisma.vehicleMovement.findFirst({
      where: { vehicleId, type: "Entrada", exited: false, cancelledAt: null },
      orderBy: LATEST,
    });
  },

  findLastMovement(vehicleId) {
    return prisma.vehicleMovement.findFirst({
      where: { vehicleId, cancelledAt: null },
      orderBy: LATEST,
    });
  },

  saveMovement(data, close) {
    return prisma.$transaction(async (tx) => {
      const movement = await tx.vehicleMovement.create({ data });
      if (data.closesId) {
        await tx.vehicleMovement.update({
          where: { id: data.closesId },
          data: { exited: true, ...(close ?? {}) },
        });
      }
      return movement;
    });
  },

  getMovement(id) {
    return prisma.vehicleMovement.findUnique({ where: { id } });
  },

  exitMovement(openId, data) {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.vehicleMovement.updateMany({
        where: { id: openId, cancelledAt: null, exited: false },
        data: { exited: true },
      });
      return count === 0 ? null : tx.vehicleMovement.create({ data: { ...data, closesId: openId } });
    });
  },

  cancelMovement(record, by) {
    return prisma.$transaction(async (tx) => {
      if (record.closesId) {
        await tx.vehicleMovement.update({
          where: { id: record.closesId },
          data: { exited: false, closeReason: null, closedAt: null, closedBy: null },
        });
      }
      return tx.vehicleMovement.update({
        where: { id: record.id },
        data: { cancelledAt: new Date(), cancelledBy: by, exited: true },
      });
    });
  },

  listOpenMilitarEntries() {
    return prisma.entry.findMany({
      where: { militarId: { not: null }, type: "Entrada", cancelledAt: null, ...STILL_INSIDE },
      orderBy: { time: "desc" },
    });
  },

  listOpenMovements() {
    return prisma.vehicleMovement.findMany({
      where: { type: "Entrada", exited: false, cancelledAt: null },
      orderBy: { time: "desc" },
    });
  },

  listOpenVisitorCars() {
    return prisma.entry.findMany({
      where: {
        isVisitor: true,
        type: "Entrada",
        isScheduled: false,
        cancelledAt: null,
        licensePlate: { notIn: ["", "N/A"] },
        ...STILL_INSIDE,
      },
      orderBy: { time: "desc" },
    });
  },

  listMovements(from, to) {
    return prisma.vehicleMovement.findMany({
      where: { time: { gte: from, lt: to } },
      orderBy: { time: "asc" },
    });
  },
};
