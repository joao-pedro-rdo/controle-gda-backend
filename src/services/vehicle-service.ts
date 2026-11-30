import { badRequest, conflict, hasPrismaCode, notFound } from "../lib/errors.js";
import { vehicleOwner, type VehicleOwner } from "../lib/owner.js";
import { prismaMilitarRepository, type MilitarRepository } from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
} from "../repositories/permissionario-repository.js";
import {
  prismaVehicleRepository,
  type OwnerRef,
  type VehicleData,
  type VehicleRepository,
  type VehicleWithOwner,
} from "../repositories/vehicle-repository.js";
import type { CreateVehicleInput, UpdateVehicleInput } from "../schemas/vehicles-schema.js";

export interface VehicleView {
  id: number;
  licensePlate: string;
  carModel: string;
  color: string;
  active: boolean;
  owner: VehicleOwner | null;
}

export interface VehicleServiceOptions {
  repository?: VehicleRepository;
  militares?: MilitarRepository;
  permissionarios?: PermissionarioRepository;
}

function toView(vehicle: VehicleWithOwner): VehicleView {
  return {
    id: vehicle.id,
    licensePlate: vehicle.licensePlate,
    carModel: vehicle.carModel,
    color: vehicle.color,
    active: vehicle.active,
    owner: vehicleOwner(vehicle),
  };
}

export function createVehicleService(options: VehicleServiceOptions = {}) {
  const repository = options.repository ?? prismaVehicleRepository;
  const militares = options.militares ?? prismaMilitarRepository;
  const permissionarios = options.permissionarios ?? prismaPermissionarioRepository;

  async function mustFind(id: number): Promise<VehicleWithOwner> {
    const vehicle = await repository.findById(id);
    if (!vehicle) throw notFound("Veículo não encontrado");
    return vehicle;
  }

  async function loadOwner(ref: OwnerRef): Promise<VehicleOwner> {
    if (ref.type === "militar") {
      const militar = await militares.findById(ref.id);
      if (!militar) throw notFound("Militar não encontrado");
      if (!militar.active) throw badRequest("O militar está inativo");
      return vehicleOwner({ militar }) as VehicleOwner;
    }
    const permissionario = await permissionarios.findById(ref.id);
    if (!permissionario) throw notFound("Permissionário não encontrado");
    if (!permissionario.active) throw badRequest("O permissionário está inativo");
    return vehicleOwner({ permissionario }) as VehicleOwner;
  }

  return {
    async list(): Promise<VehicleView[]> {
      return (await repository.findMany()).map(toView);
    },

    async getById(id: number) {
      const vehicle = await mustFind(id);
      return { ...toView(vehicle), ownerChanges: await repository.ownerChanges(id) };
    },

    async getByPlate(licensePlate: string): Promise<VehicleView> {
      const vehicle = await repository.findByPlate(licensePlate);
      if (!vehicle) throw notFound("Veículo não encontrado");
      return toView(vehicle);
    },

    async create(input: CreateVehicleInput): Promise<VehicleView> {
      if (await repository.findByPlate(input.licensePlate)) {
        throw conflict("Já existe um veículo com esta placa");
      }
      const ref: OwnerRef = { type: input.ownerType, id: input.ownerId };
      const owner = await loadOwner(ref);
      if (owner.cnhPending) {
        throw badRequest("Cadastre a CNH do dono antes de incluir o veículo");
      }
      return toView(
        await repository.create(
          { licensePlate: input.licensePlate, carModel: input.carModel, color: input.color },
          ref
        )
      );
    },

    // Importação CSV: pode nascer sem dono, e aceita dono com CNH pendente.
    async importOne(data: VehicleData, owner: OwnerRef | null): Promise<void> {
      if (await repository.findByPlate(data.licensePlate)) {
        throw conflict("Veículo já cadastrado com esta placa");
      }
      await repository.create(data, owner);
    },

    async update(id: number, input: UpdateVehicleInput): Promise<VehicleView> {
      await mustFind(id);
      if (input.licensePlate) {
        const other = await repository.findByPlate(input.licensePlate);
        if (other && other.id !== id) throw conflict("Já existe um veículo com esta placa");
      }
      try {
        return toView(await repository.update(id, input));
      } catch (error) {
        if (hasPrismaCode(error, "P2025")) throw notFound("Veículo não encontrado");
        throw error;
      }
    },

    // Vincula um veículo sem dono ou transfere para outro dono.
    async setOwner(id: number, ref: OwnerRef, changedBy: string): Promise<VehicleView> {
      const vehicle = await mustFind(id);
      const previous = vehicleOwner(vehicle);
      if (previous?.type === ref.type && previous.id === ref.id) {
        throw conflict("O veículo já pertence a este dono");
      }
      const owner = await loadOwner(ref);
      return toView(
        await repository.setOwner(id, ref, {
          previousOwner: previous?.name ?? null,
          newOwner: owner.name,
          changedBy,
        })
      );
    },

    async setActive(id: number, active: boolean): Promise<VehicleView> {
      await mustFind(id);
      return toView(await repository.update(id, { active }));
    },
  };
}

export type VehicleService = ReturnType<typeof createVehicleService>;

export const vehicleService = createVehicleService();
