import { z } from "zod";

import { digitsOnly } from "../lib/cpf.js";
import {
  cpfDigits,
  optionalCnhDigits,
  personName,
  phoneText,
  shortText,
} from "../lib/text-rules.js";
import { checkEmbeddedVehicle, embeddedVehicleShape } from "./vehicles-schema.js";

// Campos compartilhados com a importação CSV.
export const permissionarioFields = {
  completeName: personName("Nome completo", 150),
  CPF: cpfDigits,
  local: shortText("Local", 100).optional().default(""),
  driverLicense: optionalCnhDigits.optional().default(""),
  phoneNumber: phoneText("Telefone", 30).optional().default(""),
};

export const permissionarioCsvRowSchema = z.object(permissionarioFields);

export const createPermissionarioSchema = z
  .object({ ...permissionarioFields, ...embeddedVehicleShape })
  .superRefine(checkEmbeddedVehicle);

export const updatePermissionarioSchema = z.object({
  completeName: permissionarioFields.completeName.optional(),
  CPF: permissionarioFields.CPF.optional(),
  local: shortText("Local", 100).optional(),
  driverLicense: optionalCnhDigits.optional(),
  phoneNumber: phoneText("Telefone", 30).optional(),
});

export const permissionarioIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const permissionarioCpfParamsSchema = z.object({
  cpf: z
    .string()
    .trim()
    .min(1, "CPF obrigatório")
    .transform((value) => digitsOnly(value)),
});

export type PermissionarioInput = z.infer<typeof permissionarioCsvRowSchema>;
export type CreatePermissionarioInput = z.infer<typeof createPermissionarioSchema>;
export type UpdatePermissionarioInput = z.infer<typeof updatePermissionarioSchema>;
