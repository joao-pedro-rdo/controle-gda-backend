import { badRequest, conflict, notFound } from "../lib/errors.js";
import { vehicleOwner } from "../lib/owner.js";
import type { UploadedImage } from "../lib/multipart.js";
import {
  prismaMilitarRepository,
  type MilitarRepository,
  type MilitarWithVehicles,
  type NewVehicle,
} from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
} from "../repositories/permissionario-repository.js";
import { prismaVehicleRepository, type VehicleRepository } from "../repositories/vehicle-repository.js";
import type { MilitarInput, UpdateMilitarInput } from "../schemas/militar-schema.js";
import { accessService, personRef } from "./access-service.js";
import { fsImageStorage, type ImageStorage } from "./image-storage-service.js";

export interface PersonImageOptions {
  image?: UploadedImage | null;
  removeImage?: boolean;
}

export interface MilitarServiceOptions {
  repository?: MilitarRepository;
  permissionarios?: PermissionarioRepository;
  vehicles?: VehicleRepository;
  imageStorage?: ImageStorage;
  closePresence?: typeof accessService.closePresence;
}

const orNull = (value: string | null | undefined) => (value ? value : null);

export function createMilitarService(options: MilitarServiceOptions = {}) {
  const repository = options.repository ?? prismaMilitarRepository;
  const permissionarios = options.permissionarios ?? prismaPermissionarioRepository;
  const vehicles = options.vehicles ?? prismaVehicleRepository;
  const imageStorage = options.imageStorage ?? fsImageStorage;
  const closePresence = options.closePresence ?? accessService.closePresence;

  async function mustFind(id: number): Promise<MilitarWithVehicles> {
    const militar = await repository.findById(id);
    if (!militar) throw notFound("Militar não encontrado");
    return militar;
  }

  async function checkOtherType(cpf: string) {
    const permissionario = await permissionarios.findByCpf(cpf);
    if (permissionario?.active) {
      throw conflict("Este CPF já está ativo como permissionário");
    }
  }

  return {
    list() {
      return repository.findMany();
    },

    async search() {
      const all = await repository.findMany();
      return all
        .filter((m) => m.active)
        .map(({ id, pg, warName, completeName, CPF, company, section, imagePath }) => ({
          id,
          pg,
          warName,
          completeName,
          CPF,
          company,
          section,
          imagePath,
        }));
    },

    getById: mustFind,

    async create(input: MilitarInput, vehicle?: NewVehicle, opts: PersonImageOptions = {}) {
      if (await repository.findByCpf(input.CPF)) throw conflict("CPF já cadastrado");
      await checkOtherType(input.CPF);
      if (vehicle) {
        const existing = await vehicles.findByPlate(vehicle.licensePlate);
        if (existing) {
          throw conflict(
            vehicleOwner(existing)
              ? "Já existe um veículo com esta placa"
              : "Veículo já cadastrado sem dono: salve o militar sem carro e use \"Vincular veículo existente\""
          );
        }
      }

      const imagePath = opts.image ? await imageStorage.saveMilitarImage(opts.image.buffer) : null;
      return repository.create(
        {
          completeName: input.completeName,
          warName: input.warName,
          pg: input.pg,
          CPF: input.CPF,
          driverLicense: orNull(input.driverLicense),
          company: orNull(input.company),
          section: orNull(input.section),
          phoneNumber: orNull(input.phoneNumber),
          imagePath,
        },
        vehicle
      );
    },

    // `mergedInto` vem preenchido quando o cadastro era "CPF pendente" e o CPF
    // informado já pertence a outro militar: os veículos passam para ele.
    async update(
      id: number,
      input: UpdateMilitarInput,
      opts: PersonImageOptions = {}
    ): Promise<MilitarWithVehicles & { mergedInto?: number }> {
      const existing = await mustFind(id);

      if (input.CPF && input.CPF !== existing.CPF) {
        const other = await repository.findByCpf(input.CPF);
        if (other) {
          if (existing.CPF) throw conflict("CPF já cadastrado em outro militar");
          await closePresence(personRef("militar", existing), "unificação de cadastro");
          await repository.merge(existing.id, other.id);
          return { ...(await mustFind(other.id)), mergedInto: other.id };
        }
        if (existing.active) await checkOtherType(input.CPF);
      }
      if (input.driverLicense === "" && existing.driverLicense && existing.vehicles.length > 0) {
        throw badRequest("CNH obrigatória para quem tem veículo");
      }

      let imagePath = existing.imagePath;
      if (opts.image) imagePath = await imageStorage.saveMilitarImage(opts.image.buffer);
      else if (opts.removeImage) imagePath = null;

      const updated = await repository.update(id, {
        completeName: input.completeName,
        warName: input.warName,
        pg: input.pg,
        CPF: input.CPF,
        ...(input.driverLicense === undefined ? {} : { driverLicense: orNull(input.driverLicense) }),
        ...(input.company === undefined ? {} : { company: orNull(input.company) }),
        ...(input.section === undefined ? {} : { section: orNull(input.section) }),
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
      if (active && existing.CPF) await checkOtherType(existing.CPF);
      const updated = await repository.update(id, { active });
      if (!active) await closePresence(personRef("militar", existing), by);
      return updated;
    },
  };
}

export type MilitarService = ReturnType<typeof createMilitarService>;

export const militarService = createMilitarService();
