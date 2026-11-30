// Importação CSV (perfil S2): militares, permissionários e veículos, uma
// planilha independente para cada.
//
// Cada linha passa pelas mesmas regras do cadastro pela tela e pelo mesmo
// service. Registro que já existe conta como duplicado e não é alterado.
// Cabeçalho sem diferenciar maiúsculas; separador "," ou ";" (Excel em pt-BR).
//
// Veículos: CPF_DONO é opcional. Se o CPF não estiver cadastrado (ou o cadastro
// estiver inativo), o veículo entra sem dono e a linha aparece em `avisos`.

import { parseString } from "fast-csv";
import { z, type ZodTypeAny } from "zod";

import { digitsOnly, isValidCpf } from "../lib/cpf.js";
import { AppError, badRequest } from "../lib/errors.js";
import type { OwnerRef } from "../repositories/vehicle-repository.js";
import { prismaMilitarRepository, type MilitarRepository } from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
} from "../repositories/permissionario-repository.js";
import { militarCsvRowSchema } from "../schemas/militar-schema.js";
import { permissionarioCsvRowSchema } from "../schemas/permissionario-schema.js";
import { vehicleFields } from "../schemas/vehicles-schema.js";
import { militarService, type MilitarService } from "./militar-service.js";
import { permissionarioService, type PermissionarioService } from "./permissionario-service.js";
import { vehicleService, type VehicleService } from "./vehicle-service.js";

export interface CsvImportIssue {
  linha: number;
  registro?: string;
  erro: string;
}

export interface CsvImportResult {
  total: number;
  sucessos: number;
  falhas: number;
  duplicados: number;
  erros: CsvImportIssue[];
  avisos: CsvImportIssue[];
}

interface Column {
  field: string;
  required?: boolean;
  aliases?: string[];
}

interface ImportSpec<Schema extends ZodTypeAny> {
  columns: Record<string, Column>;
  schema: Schema;
  keyColumn: string; // identifica a linha nos relatórios ("CPF", "PLACA")
  keyOf: (row: z.output<Schema>) => string;
  // Devolve um aviso quando a linha foi importada com ressalva.
  save: (row: z.output<Schema>) => Promise<string | void>;
}

function detectDelimiter(text: string): "," | ";" {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const semicolons = (firstLine.match(/;/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  return semicolons > commas ? ";" : ",";
}

function normalizeHeader(header: string | null | undefined): string {
  return (header ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ﻿]/g, "")
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, "_");
}

// Excel em pt-BR salva "CSV" em Windows-1252, não em UTF-8.
export function decodeCsv(buffer: Buffer): string {
  const utf8 = buffer.toString("utf8");
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(buffer) : utf8;
}

export function parseCsv(text: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  return new Promise((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    let seen: string[] = [];
    parseString(text, {
      headers: (headers) => {
        seen = headers.map(normalizeHeader);
        return seen;
      },
      delimiter: detectDelimiter(text),
      ignoreEmpty: true,
      trim: true,
    })
      .on("error", (error) => reject(badRequest(`CSV inválido: ${error.message}`)))
      .on("data", (row: Record<string, string>) => rows.push(row))
      .on("end", () => resolve({ headers: seen, rows }));
  });
}

async function runImport<Schema extends ZodTypeAny>(
  text: string,
  spec: ImportSpec<Schema>
): Promise<CsvImportResult> {
  const { headers, rows } = await parseCsv(text);

  // Arquivo com coluna desconhecida é recusado inteiro: descartar em silêncio
  // perderia dados (caso da planilha antiga, com militar e carro juntos).
  const byHeader = new Map<string, string>();
  for (const [name, column] of Object.entries(spec.columns)) {
    for (const header of [name, ...(column.aliases ?? [])]) byHeader.set(header, column.field);
  }
  const unknown = headers.filter((header) => header && !byHeader.has(header));
  if (unknown.length > 0) {
    throw badRequest(
      `Colunas não reconhecidas: ${unknown.join(", ")}. Use o modelo desta importação: ${Object.keys(spec.columns).join(", ")}`
    );
  }
  const present = new Set(headers.map((header) => byHeader.get(header)));
  const missing = Object.entries(spec.columns)
    .filter(([, column]) => column.required && !present.has(column.field))
    .map(([name]) => name);
  if (missing.length > 0) {
    throw badRequest(`Colunas obrigatórias ausentes: ${missing.join(", ")}`);
  }

  const result: CsvImportResult = {
    total: rows.length,
    sucessos: 0,
    falhas: 0,
    duplicados: 0,
    erros: [],
    avisos: [],
  };
  const seenKeys = new Set<string>();

  for (const [index, row] of rows.entries()) {
    const linha = index + 2; // linha 1 é o cabeçalho
    const mapped: Record<string, string> = {};
    for (const [header, value] of Object.entries(row)) {
      const field = byHeader.get(header);
      if (field && value !== undefined) mapped[field] = value;
    }
    const registro = mapped[spec.columns[spec.keyColumn].field];

    const parsed = spec.schema.safeParse(mapped);
    if (!parsed.success) {
      result.falhas++;
      result.erros.push({
        linha,
        registro,
        erro: parsed.error.issues.map((issue) => issue.message).join("; "),
      });
      continue;
    }

    const key = spec.keyOf(parsed.data);
    if (seenKeys.has(key)) {
      result.duplicados++;
      result.erros.push({ linha, registro, erro: `${spec.keyColumn} repetido no arquivo` });
      continue;
    }
    seenKeys.add(key);

    try {
      const warning = await spec.save(parsed.data);
      result.sucessos++;
      if (warning) result.avisos.push({ linha, registro, erro: warning });
    } catch (error) {
      if (error instanceof AppError && error.statusCode < 500) {
        if (error.statusCode === 409) result.duplicados++;
        else result.falhas++;
        result.erros.push({ linha, registro, erro: error.message });
        continue;
      }
      throw error;
    }
  }

  return result;
}

export function importMilitaresCsv(text: string, service: MilitarService = militarService) {
  return runImport(text, {
    columns: {
      NOME: { field: "completeName", required: true },
      NOME_DE_GUERRA: { field: "warName", required: true, aliases: ["NOME_GUERRA"] },
      PG: { field: "pg", required: true, aliases: ["P_G", "POSTO"] },
      CPF: { field: "CPF", required: true },
      CNH: { field: "driverLicense" },
      ESQUADRAO: { field: "company" },
      SECAO: { field: "section" },
      TELEFONE: { field: "phoneNumber" },
    },
    schema: militarCsvRowSchema,
    keyColumn: "CPF",
    keyOf: (row) => row.CPF,
    save: async (row) => {
      await service.create(row);
    },
  });
}

export function importPermissionariosCsv(
  text: string,
  service: PermissionarioService = permissionarioService
) {
  return runImport(text, {
    columns: {
      NOME: { field: "completeName", required: true },
      CPF: { field: "CPF", required: true },
      LOCAL: { field: "local" },
      TELEFONE: { field: "phoneNumber" },
      CNH: { field: "driverLicense" },
    },
    schema: permissionarioCsvRowSchema,
    keyColumn: "CPF",
    keyOf: (row) => row.CPF,
    save: async (row) => {
      await service.create(row);
    },
  });
}

export const vehicleCsvRowSchema = z.object({
  ...vehicleFields,
  ownerCpf: z
    .string()
    .optional()
    .default("")
    .refine((value) => value.trim() === "" || isValidCpf(value), "CPF_DONO inválido")
    .transform((value) => digitsOnly(value)),
});

export function importVehiclesCsv(
  text: string,
  deps: {
    service?: VehicleService;
    militares?: MilitarRepository;
    permissionarios?: PermissionarioRepository;
  } = {}
) {
  const service = deps.service ?? vehicleService;
  const militares = deps.militares ?? prismaMilitarRepository;
  const permissionarios = deps.permissionarios ?? prismaPermissionarioRepository;

  async function findOwner(cpf: string): Promise<OwnerRef | null> {
    const militar = await militares.findByCpf(cpf);
    if (militar?.active) return { type: "militar", id: militar.id };
    const permissionario = await permissionarios.findByCpf(cpf);
    if (permissionario?.active) return { type: "permissionario", id: permissionario.id };
    return null;
  }

  return runImport(text, {
    columns: {
      PLACA: { field: "licensePlate", required: true },
      MODELO: { field: "carModel", required: true },
      COR: { field: "color", required: true },
      CPF_DONO: { field: "ownerCpf" },
    },
    schema: vehicleCsvRowSchema,
    keyColumn: "PLACA",
    keyOf: (row) => row.licensePlate,
    save: async (row) => {
      const owner = row.ownerCpf ? await findOwner(row.ownerCpf) : null;
      await service.importOne(
        { licensePlate: row.licensePlate, carModel: row.carModel, color: row.color },
        owner
      );
      if (row.ownerCpf && !owner) {
        return "Importado sem dono: CPF_DONO não encontrado entre os cadastros ativos";
      }
      if (!owner) return "Importado sem dono: não registra no leitor até ser vinculado";
    },
  });
}
