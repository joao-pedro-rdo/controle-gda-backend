import { z } from "zod";

import { parsePg } from "../lib/pg.js";
import {
  cpfDigits,
  optionalCnhDigits,
  personName,
  phoneText,
  requiredShortText,
  shortText,
} from "../lib/text-rules.js";
import { checkEmbeddedVehicle, embeddedVehicleShape } from "./vehicles-schema.js";

const pgField = z
  .string()
  .trim()
  .min(1, "P/G obrigatório")
  .transform((value, ctx) => {
    const pg = parsePg(value);
    if (!pg) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "P/G não reconhecido" });
      return z.NEVER;
    }
    return pg;
  });

// Campos compartilhados com a importação CSV.
export const militarFields = {
  completeName: personName("Nome completo", 150),
  warName: requiredShortText("Nome de guerra", 100),
  pg: pgField,
  CPF: cpfDigits,
  driverLicense: optionalCnhDigits.optional().default(""),
  company: shortText("Esquadrão", 10).optional().default(""),
  section: shortText("Seção de lotação", 50).optional().default(""),
  phoneNumber: phoneText("Telefone", 30).optional().default(""),
};

export const militarCsvRowSchema = z.object(militarFields);

export const createMilitarSchema = z
  .object({ ...militarFields, ...embeddedVehicleShape })
  .superRefine(checkEmbeddedVehicle);

export const updateMilitarSchema = z
  .object({
    completeName: militarFields.completeName.optional(),
    warName: militarFields.warName.optional(),
    pg: militarFields.pg.optional(),
    CPF: militarFields.CPF.optional(),
    driverLicense: optionalCnhDigits.optional(),
    company: shortText("Esquadrão", 10).optional(),
    section: shortText("Seção de lotação", 50).optional(),
    phoneNumber: phoneText("Telefone", 30).optional(),
  });

export const militarIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export type MilitarInput = z.infer<typeof militarCsvRowSchema>;
export type CreateMilitarInput = z.infer<typeof createMilitarSchema>;
export type UpdateMilitarInput = z.infer<typeof updateMilitarSchema>;
