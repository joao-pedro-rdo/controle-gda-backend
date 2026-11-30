// Dono de um veículo: um militar, um permissionário ou (dado antigo, antes de
// rodar `migrate:militares`) o que estava digitado no próprio veículo.

import { digitsOnly } from "./cpf.js";

export type OwnerType = "militar" | "permissionario";

export interface OwnedVehicle {
  militar?: {
    id: number;
    completeName: string;
    warName: string;
    pg: string | null;
    CPF: string | null;
    driverLicense: string | null;
    imagePath: string | null;
    active: boolean;
  } | null;
  permissionario?: {
    id: number;
    completeName: string;
    CPF: string;
    driverLicense: string | null;
    imagePath: string | null;
    active: boolean;
  } | null;
  completeName?: string | null;
  tagName?: string | null;
  idNumber?: string | null;
  driverLicense?: string | null;
}

export interface VehicleOwner {
  type: OwnerType | "legado";
  id: number | null;
  name: string; // como aparece na tela ("3º Sgt Silva")
  completeName: string;
  cpf: string | null;
  active: boolean;
  imagePath: string | null;
  cnhPending: boolean;
}

export function militarLabel(m: { pg: string | null; warName: string }): string {
  return [m.pg, m.warName].filter(Boolean).join(" ");
}

export function vehicleOwner(vehicle: OwnedVehicle): VehicleOwner | null {
  if (vehicle.militar) {
    const m = vehicle.militar;
    return {
      type: "militar",
      id: m.id,
      name: militarLabel(m),
      completeName: m.completeName,
      cpf: m.CPF,
      active: m.active,
      imagePath: m.imagePath,
      cnhPending: !m.driverLicense,
    };
  }
  if (vehicle.permissionario) {
    const p = vehicle.permissionario;
    return {
      type: "permissionario",
      id: p.id,
      name: p.completeName,
      completeName: p.completeName,
      cpf: p.CPF,
      active: p.active,
      imagePath: p.imagePath,
      cnhPending: !p.driverLicense,
    };
  }
  const legacyName = vehicle.tagName?.trim() || vehicle.completeName?.trim();
  if (!legacyName) return null;
  return {
    type: "legado",
    id: null,
    name: legacyName,
    completeName: vehicle.completeName?.trim() || legacyName,
    cpf: digitsOnly(vehicle.idNumber ?? "") || null,
    active: true,
    imagePath: null,
    cnhPending: !vehicle.driverLicense,
  };
}
