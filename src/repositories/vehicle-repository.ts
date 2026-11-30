import type { Militar, Permissionario, Vehicles } from "@prisma/client";

import { prisma } from "../lib/prisma.js";
import type { OwnerType } from "../lib/owner.js";

export interface VehicleData {
  carModel: string;
  licensePlate: string;
  color: string;
}

export interface OwnerRef {
  type: OwnerType;
  id: number;
}

export type VehicleWithOwner = Vehicles & {
  militar: Militar | null;
  permissionario: Permissionario | null;
};

export interface OwnerChange {
  previousOwner: string | null;
  newOwner: string | null;
  changedBy: string;
}

export interface VehicleRepository {
  findMany(): Promise<VehicleWithOwner[]>;
  findById(id: number): Promise<VehicleWithOwner | null>;
  findByPlate(licensePlate: string): Promise<VehicleWithOwner | null>;
  create(data: VehicleData, owner: OwnerRef | null): Promise<VehicleWithOwner>;
  update(
    id: number,
    data: Partial<VehicleData> & { active?: boolean }
  ): Promise<VehicleWithOwner>;
  setOwner(id: number, owner: OwnerRef, change: OwnerChange): Promise<VehicleWithOwner>;
  ownerChanges(id: number): Promise<(OwnerChange & { createdAt: Date })[]>;
}

const include = { militar: true, permissionario: true };

function ownerColumns(owner: OwnerRef) {
  return {
    militarId: owner.type === "militar" ? owner.id : null,
    permissionarioId: owner.type === "permissionario" ? owner.id : null,
  };
}

export const prismaVehicleRepository: VehicleRepository = {
  findMany() {
    return prisma.vehicles.findMany({ include, orderBy: { licensePlate: "asc" } });
  },

  findById(id) {
    return prisma.vehicles.findUnique({ where: { id }, include });
  },

  findByPlate(licensePlate) {
    return prisma.vehicles.findFirst({ where: { licensePlate }, include });
  },

  create(data, owner) {
    return prisma.vehicles.create({
      data: { ...data, ...(owner ? ownerColumns(owner) : {}) },
      include,
    });
  },

  update(id, data) {
    return prisma.vehicles.update({ where: { id }, data, include });
  },

  async setOwner(id, owner, change) {
    const [vehicle] = await prisma.$transaction([
      prisma.vehicles.update({ where: { id }, data: ownerColumns(owner), include }),
      prisma.vehicleOwnerChange.create({ data: { vehicleId: id, ...change } }),
    ]);
    return vehicle;
  },

  ownerChanges(id) {
    return prisma.vehicleOwnerChange.findMany({
      where: { vehicleId: id },
      orderBy: { createdAt: "desc" },
    });
  },
};
