import { badRequest, conflict, notFound } from "../lib/errors.js";
import { vehicleOwner } from "../lib/owner.js";
import { prismaMilitarRepository, type MilitarRepository, type NewVehicle } from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
  type PermissionarioWithVehicles,
} from "../repositories/permissionario-repository.js";
import { prismaVehicleRepository, type VehicleRepository } from "../repositories/vehicle-repository.js";
import type { PermissionarioInput, UpdatePermissionarioInput } from "../schemas/permissionario-schema.js";
import { accessService, personRef } from "./access-service.js";
import { fsImageStorage, type ImageStorage } from "./image-storage-service.js";
import type { PersonImageOptions } from "./militar-service.js";

export interface PermissionarioServiceOptions {
  repository?: PermissionarioRepository;
  militares?: MilitarRepository;
  vehicles?: VehicleRepository;
  imageStorage?: ImageStorage;
  closePresence?: typeof accessService.closePresence;
}

const orNull = (value: string | null | undefined) => (value ? value : null);

export function createPermissionarioService(options: PermissionarioServiceOptions = {}) {
  const repository = options.repository ?? prismaPermissionarioRepository;
  const militares = options.militares ?? prismaMilitarRepository;
  const vehicles = options.vehicles ?? prismaVehicleRepository;
  const imageStorage = options.imageStorage ?? fsImageStorage;
  const closePresence = options.closePresence ?? accessService.closePresence;

  async function mustFind(id: number): Promise<PermissionarioWithVehicles> {
    const permissionario = await repository.findById(id);
    if (!permissionario) throw notFound("Permissionário não encontrado");
    return permissionario;
  }

  async function checkOtherType(cpf: string) {
    const militar = await militares.findByCpf(cpf);
    if (militar?.active) throw conflict("Este CPF já está ativo como militar");
  }

  return {
    list() {
      return repository.findMany();
    },

    getById: mustFind,

    async getByCpf(cpf: string) {
      const permissionario = await repository.findByCpf(cpf);
      if (!permissionario) throw notFound("Permissionário não encontrado");
      return permissionario;
    },

    async create(input: PermissionarioInput, vehicle?: NewVehicle, opts: PersonImageOptions = {}) {
      if (await repository.findByCpf(input.CPF)) throw conflict("CPF já cadastrado");
      await checkOtherType(input.CPF);
      if (vehicle) {
        const existing = await vehicles.findByPlate(vehicle.licensePlate);
        if (existing) {
          throw conflict(
            vehicleOwner(existing)
              ? "Já existe um veículo com esta placa"
              : "Veículo já cadastrado sem dono: salve o permissionário sem carro e use \"Vincular veículo existente\""
          );
        }
      }

      const imagePath = opts.image
        ? await imageStorage.savePermissionarioImage(opts.image.buffer)
        : null;
      return repository.create(
        {
          completeName: input.completeName,
          CPF: input.CPF,
          local: orNull(input.local),
          driverLicense: orNull(input.driverLicense),
          phoneNumber: orNull(input.phoneNumber),
          imagePath,
        },
        vehicle
      );
    },

    async update(id: number, input: UpdatePermissionarioInput, opts: PersonImageOptions = {}) {
      const existing = await mustFind(id);

      if (input.CPF && input.CPF !== existing.CPF) {
        if (await repository.findByCpf(input.CPF)) throw conflict("CPF já cadastrado");
        if (existing.active) await checkOtherType(input.CPF);
      }
      if (input.driverLicense === "" && existing.driverLicense && existing.vehicles.length > 0) {
        throw badRequest("CNH obrigatória para quem tem veículo");
      }

      let imagePath = existing.imagePath;
      if (opts.image) imagePath = await imageStorage.savePermissionarioImage(opts.image.buffer);
      else if (opts.removeImage) imagePath = null;

      const updated = await repository.update(id, {
        completeName: input.completeName,
        CPF: input.CPF,
        ...(input.local === undefined ? {} : { local: orNull(input.local) }),
        ...(input.driverLicense === undefined ? {} : { driverLicense: orNull(input.driverLicense) }),
        ...(input.phoneNumber === undefined ? {} : { phoneNumber: orNull(input.phoneNumber) }),
        imagePath,
      });
      if (existing.imagePath && existing.imagePath !== imagePath) {
        await imageStorage.deleteImage(existing.imagePath);
      }
      return updated;
    },

    async setActive(id: number, active: boolean, by: string) {
      const existing = await mustFind(id);
      if (active) await checkOtherType(existing.CPF);
      const updated = await repository.update(id, { active });
      if (!active) await closePresence(personRef("permissionario", existing), by);
      return updated;
    },
  };
}

export type PermissionarioService = ReturnType<typeof createPermissionarioService>;

export const permissionarioService = createPermissionarioService();
