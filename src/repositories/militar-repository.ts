import type { Militar, Vehicles } from "@prisma/client";

import { prisma } from "../lib/prisma.js";

export interface MilitarData {
  completeName: string;
  warName: string;
  pg: string | null;
  CPF: string | null;
  driverLicense: string | null;
  company: string | null;
  section: string | null;
  phoneNumber: string | null;
  imagePath: string | null;
}

export interface NewVehicle {
  licensePlate: string;
  carModel: string;
  color: string;
}

export type MilitarWithVehicles = Militar & { vehicles: Vehicles[] };

export interface MilitarRepository {
  findMany(): Promise<MilitarWithVehicles[]>;
  findById(id: number): Promise<MilitarWithVehicles | null>;
  findByCpf(cpf: string): Promise<MilitarWithVehicles | null>;
  create(data: MilitarData, vehicle?: NewVehicle): Promise<MilitarWithVehicles>;
  update(
    id: number,
    data: Partial<MilitarData> & { active?: boolean }
  ): Promise<MilitarWithVehicles>;
  // Passa veículos e registros de `fromId` para `toId` e apaga `fromId`.
  merge(fromId: number, toId: number): Promise<void>;
}

const include = { vehicles: { orderBy: { id: "asc" as const } } };

export const prismaMilitarRepository: MilitarRepository = {
  findMany() {
    return prisma.militar.findMany({ include, orderBy: { warName: "asc" } });
  },

  findById(id) {
    return prisma.militar.findUnique({ where: { id }, include });
  },

  findByCpf(cpf) {
    return prisma.militar.findUnique({ where: { CPF: cpf }, include });
  },

  create(data, vehicle) {
    return prisma.militar.create({
      data: { ...data, ...(vehicle ? { vehicles: { create: vehicle } } : {}) },
      include,
    });
  },

  update(id, data) {
    return prisma.militar.update({ where: { id }, data, include });
  },

  async merge(fromId, toId) {
    await prisma.$transaction([
      prisma.vehicles.updateMany({ where: { militarId: fromId }, data: { militarId: toId } }),
      prisma.entry.updateMany({ where: { militarId: fromId }, data: { militarId: toId } }),
      prisma.militar.delete({ where: { id: fromId } }),
    ]);
  },
};
