import type { Permissionario, Vehicles } from "@prisma/client";

import { prisma } from "../lib/prisma.js";
import type { NewVehicle } from "./militar-repository.js";

export interface PermissionarioData {
  completeName: string;
  CPF: string;
  local: string | null;
  driverLicense: string | null;
  phoneNumber: string | null;
  imagePath: string | null;
}

export type PermissionarioWithVehicles = Permissionario & { vehicles: Vehicles[] };

export interface PermissionarioRepository {
  findMany(): Promise<PermissionarioWithVehicles[]>;
  findById(id: number): Promise<PermissionarioWithVehicles | null>;
  findByCpf(cpf: string): Promise<PermissionarioWithVehicles | null>;
  create(
    data: PermissionarioData,
    vehicle?: NewVehicle
  ): Promise<PermissionarioWithVehicles>;
  update(
    id: number,
    data: Partial<PermissionarioData> & { active?: boolean }
  ): Promise<PermissionarioWithVehicles>;
}

const include = { vehicles: { orderBy: { id: "asc" as const } } };

export const prismaPermissionarioRepository: PermissionarioRepository = {
  findMany() {
    return prisma.permissionario.findMany({ include, orderBy: { completeName: "asc" } });
  },

  findById(id) {
    return prisma.permissionario.findUnique({ where: { id }, include });
  },

  findByCpf(cpf) {
    return prisma.permissionario.findFirst({ where: { CPF: cpf }, include });
  },

  create(data, vehicle) {
    return prisma.permissionario.create({
      data: { ...data, ...(vehicle ? { vehicles: { create: vehicle } } : {}) },
      include,
    });
  },

  update(id, data) {
    return prisma.permissionario.update({ where: { id }, data, include });
  },
};
