import { z } from "zod";

import { requiredShortText } from "../lib/text-rules.js";

export function isValidPlate(value: string): boolean {
  const normalized = value.replace(/[\s.-]/g, "").toUpperCase();
  return (
    /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(normalized) || // padrão Mercosul (ABC1D23)
    /^[A-Z]{3}[0-9]{4}$/.test(normalized) // padrão antigo (ABC1234)
  );
}

export const plateSchema = z
  .string()
  .trim()
  .min(1, "Placa obrigatória")
  .max(10, "Placa deve ter no máximo 10 caracteres")
  .refine(isValidPlate, "Placa inválida")
  .transform((value) => value.replace(/[\s.-]/g, "").toUpperCase());

// Campos de veículo compartilhados com a importação CSV e com o cadastro de
// pessoa que já inclui um carro.
export const vehicleFields = {
  carModel: requiredShortText("Modelo", 50),
  licensePlate: plateSchema,
  color: requiredShortText("Cor", 20),
};

export const ownerSchema = z.object({
  ownerType: z.enum(["militar", "permissionario"], {
    errorMap: () => ({ message: "Escolha o dono do veículo" }),
  }),
  ownerId: z.coerce.number({ invalid_type_error: "Escolha o dono do veículo" }).int().positive("Escolha o dono do veículo"),
});

export const createVehicleSchema = z.object({ ...vehicleFields, ...ownerSchema.shape });

export const updateVehicleSchema = z
  .object({
    carModel: vehicleFields.carModel.optional(),
    licensePlate: vehicleFields.licensePlate.optional(),
    color: vehicleFields.color.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Informe ao menos um campo para atualizar",
  });

export const activeSchema = z.object({ active: z.boolean() });

export const vehicleIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const vehiclePlateParamsSchema = z.object({
  licensePlate: z
    .string()
    .trim()
    .min(1, "Placa obrigatória")
    .max(10, "Placa deve ter no máximo 10 caracteres")
    .transform((value) => value.replace(/[\s.-]/g, "").toUpperCase()),
});

// Carro opcional dentro do cadastro de militar/permissionário (multipart, só
// texto): ou os três campos vêm preenchidos, ou nenhum.
const blank = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const embeddedVehicleShape = {
  vehiclePlate: z.preprocess(blank, vehicleFields.licensePlate.optional()),
  vehicleModel: z.preprocess(blank, vehicleFields.carModel.optional()),
  vehicleColor: z.preprocess(blank, vehicleFields.color.optional()),
};

type EmbeddedVehicle = {
  vehiclePlate?: string;
  vehicleModel?: string;
  vehicleColor?: string;
  driverLicense?: string | null;
};

export function checkEmbeddedVehicle(data: EmbeddedVehicle, ctx: z.RefinementCtx) {
  const values = [data.vehiclePlate, data.vehicleModel, data.vehicleColor];
  if (values.every((value) => !value)) return;
  const required: [keyof EmbeddedVehicle, string][] = [
    ["vehiclePlate", "Placa obrigatória"],
    ["vehicleModel", "Modelo obrigatório"],
    ["vehicleColor", "Cor obrigatória"],
    ["driverLicense", "CNH obrigatória para quem tem veículo"],
  ];
  for (const [field, message] of required) {
    if (!data[field]) ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [field] });
  }
}

export function embeddedVehicle(data: EmbeddedVehicle) {
  if (!data.vehiclePlate) return undefined;
  return {
    licensePlate: data.vehiclePlate,
    carModel: data.vehicleModel as string,
    color: data.vehicleColor as string,
  };
}

export type CreateVehicleInput = z.infer<typeof createVehicleSchema>;
export type UpdateVehicleInput = z.infer<typeof updateVehicleSchema>;
