import { z } from "zod";

import { digitsOnly } from "../lib/cpf.js";

// Leitura do QR (CPF ou placa) ou registro manual pela lista (id).
export const scanSchema = z
  .object({
    kind: z.enum(["militar", "permissionario", "vehicle"]),
    mode: z.enum(["Entrada", "Saída"]),
    key: z.string().trim().min(1).max(30).optional(),
    id: z.number().int().positive().optional(),
    medium: z.enum(["qr", "manual"]).default("qr"),
  })
  .refine((data) => (data.key === undefined) !== (data.id === undefined), {
    message: "Informe o código lido ou o id do cadastro",
  })
  .transform((data) => ({
    ...data,
    key:
      data.key === undefined
        ? undefined
        : data.kind === "vehicle"
        ? data.key.replace(/[\s.-]/g, "").toUpperCase()
        : digitsOnly(data.key),
  }));

export const recordParamsSchema = z.object({
  target: z.enum(["person", "vehicle"]),
  id: z.coerce.number().int().positive(),
});

export const movementsQuerySchema = z
  .object({ from: z.coerce.date(), to: z.coerce.date() })
  .refine((data) => data.to > data.from, {
    message: "A data final deve ser maior que a inicial",
    path: ["to"],
  });

export type ScanInput = z.infer<typeof scanSchema>;
