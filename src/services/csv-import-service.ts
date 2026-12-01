// Importação e exportação CSV (perfil S2): militares, permissionários e
// veículos, uma planilha independente para cada.
//
// Cada linha passa pelas mesmas regras do cadastro pela tela e pelo mesmo
// service. Cabeçalho sem diferenciar maiúsculas; separador "," ou ";" (Excel em
// pt-BR).
//
// A coluna ID vem na planilha exportada e decide o que a linha faz:
// - com ID: atualiza aquele registro, gravando só as células que mudaram em
//   relação ao cadastro. Célula vazia mantém o valor atual.
// - sem ID: cadastro novo. CPF ou placa já cadastrados contam como duplicados e
//   não são alterados.
//
// Veículos: CPF_DONO é opcional. Se o CPF não estiver cadastrado (ou o cadastro
// estiver inativo), o veículo entra sem dono e a linha aparece em `avisos`.

import { parseString } from "fast-csv";
import { z, type ZodTypeAny } from "zod";

import { digitsOnly, isValidCpf } from "../lib/cpf.js";
import { csvText, unguard } from "../lib/csv.js";
import { AppError, badRequest, conflict } from "../lib/errors.js";
import type { OwnerRef } from "../repositories/vehicle-repository.js";
import { prismaMilitarRepository, type MilitarRepository } from "../repositories/militar-repository.js";
import {
  prismaPermissionarioRepository,
  type PermissionarioRepository,
} from "../repositories/permissionario-repository.js";
import { militarCsvRowSchema, updateMilitarSchema } from "../schemas/militar-schema.js";
import { permissionarioCsvRowSchema, updatePermissionarioSchema } from "../schemas/permissionario-schema.js";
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
  sucessos: number; // cadastros novos
  atualizados: number;
  semAlteracao: number;
  falhas: number;
  duplicados: number;
  erros: CsvImportIssue[];
  avisos: CsvImportIssue[];
  // Colunas gravadas em cada registro atualizado (texto em `erro`).
  alteracoes: CsvImportIssue[];
}

interface Column {
  field: string;
  required?: boolean;
  aliases?: string[];
}

type Cells = Record<string, string>;

interface UpdateSpec<UpdateSchema extends ZodTypeAny> {
  // Todos os registros, com as células como saem na exportação.
  load: () => Promise<{ id: number; cells: Cells }[]>;
  schema: UpdateSchema;
  // Pelo menos um destes campos tem que bater com o registro do ID: protege
  // contra planilha de outra instalação ou coluna ID desalinhada.
  identity: string[];
  save: (id: number, changes: z.output<UpdateSchema>) => Promise<unknown>;
}

interface ImportSpec<Schema extends ZodTypeAny, UpdateSchema extends ZodTypeAny> {
  columns: Record<string, Column>;
  update: UpdateSpec<UpdateSchema>;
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

// Colunas só de consulta da exportação, e a CNH das planilhas antigas.
const IGNORED_COLUMNS = ["SITUACAO", "NOME_DONO", "CNH"];
const ID_COLUMN = "ID";
const CPF_FIELDS = ["CPF", "ownerCpf"];

// O Excel come o zero à esquerda do CPF digitado sem pontuação.
function restoreCpf(value: string): string {
  if (!/^\d{9,10}$/.test(value)) return value;
  const padded = value.padStart(11, "0");
  return isValidCpf(padded) ? padded : value;
}

function sameCell(field: string, a: string, b: string): boolean {
  if (CPF_FIELDS.includes(field)) return a === b || (digitsOnly(a) !== "" && digitsOnly(a) === digitsOnly(b));
  if (field === "phoneNumber") return a === b || (/^[\d\s()-]+$/.test(a) && digitsOnly(a) === digitsOnly(b));
  if (field === "licensePlate") {
    const plate = (value: string) => value.replace(/[\s.-]/g, "").toUpperCase();
    return plate(a) === plate(b);
  }
  return a === b;
}

// Mensagem de um erro da própria linha; o resto interrompe a importação.
function rowError(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map((issue) => issue.message).join("; ");
  if (error instanceof AppError && error.statusCode < 500) return error.message;
  throw error;
}

async function runImport<Schema extends ZodTypeAny, UpdateSchema extends ZodTypeAny>(
  text: string,
  spec: ImportSpec<Schema, UpdateSchema>
): Promise<CsvImportResult> {
  const { headers, rows } = await parseCsv(text);

  // Arquivo com coluna desconhecida é recusado inteiro: descartar em silêncio
  // perderia dados (caso da planilha antiga, com militar e carro juntos).
  const byHeader = new Map<string, string>();
  for (const [name, column] of Object.entries(spec.columns)) {
    for (const header of [name, ...(column.aliases ?? [])]) byHeader.set(header, column.field);
  }
  const known = (header: string) =>
    byHeader.has(header) || header === ID_COLUMN || IGNORED_COLUMNS.includes(header);
  const unknown = headers.filter((header) => header && !known(header));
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
    atualizados: 0,
    semAlteracao: 0,
    falhas: 0,
    duplicados: 0,
    erros: [],
    avisos: [],
    alteracoes: [],
  };
  const seenKeys = new Set<string>();
  const current = rows.some((row) => row[ID_COLUMN])
    ? new Map((await spec.update.load()).map((record) => [record.id, record.cells]))
    : new Map<number, Cells>();

  // Devolve o nome das colunas gravadas.
  async function updateRow(id: number, mapped: Cells): Promise<string[]> {
    const cells = current.get(id);
    if (!cells) throw badRequest(`ID ${id} não encontrado`);

    const changed = Object.entries(mapped).filter(
      ([field, value]) => value !== "" && !sameCell(field, value, cells[field] ?? "")
    );
    if (changed.length === 0) return [];
    const isSame = (field: string) => mapped[field] && sameCell(field, mapped[field], cells[field] ?? "");
    if (!spec.update.identity.some(isSame)) {
      throw conflict(`O ID ${id} é de outro registro: baixe a planilha de novo`);
    }

    const changes = spec.update.schema.parse(Object.fromEntries(changed));
    await spec.update.save(id, changes);
    const fields = changed.map(([field]) => field);
    return Object.entries(spec.columns)
      .filter(([, column]) => fields.includes(column.field))
      .map(([name]) => name);
  }

  for (const [index, row] of rows.entries()) {
    const linha = index + 2; // linha 1 é o cabeçalho
    const mapped: Record<string, string> = {};
    for (const [header, value] of Object.entries(row)) {
      const field = byHeader.get(header);
      if (!field || value === undefined) continue;
      const cell = unguard(value);
      mapped[field] = CPF_FIELDS.includes(field) ? restoreCpf(cell) : cell;
    }
    const rawId = row[ID_COLUMN] ?? "";
    const registro = mapped[spec.columns[spec.keyColumn].field] || (rawId && `ID ${rawId}`);

    if (rawId) {
      const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
      if (seenKeys.has(`#${id}`)) {
        result.duplicados++;
        result.erros.push({ linha, registro, erro: "ID repetido no arquivo" });
        continue;
      }
      seenKeys.add(`#${id}`);
      try {
        if (!id) throw badRequest(`ID inválido: ${rawId}`);
        const columns = await updateRow(id, mapped);
        if (columns.length === 0) result.semAlteracao++;
        else {
          result.atualizados++;
          result.alteracoes.push({ linha, registro, erro: columns.join(", ") });
        }
      } catch (error) {
        const message = rowError(error);
        result.falhas++;
        result.erros.push({ linha, registro, erro: message });
      }
      continue;
    }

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

const MILITAR_COLUMNS: Record<string, Column> = {
  NOME: { field: "completeName", required: true },
  NOME_DE_GUERRA: { field: "warName", required: true, aliases: ["NOME_GUERRA"] },
  PG: { field: "pg", required: true, aliases: ["P_G", "POSTO"] },
  CPF: { field: "CPF", required: true },
  ESQUADRAO: { field: "company" },
  SECAO: { field: "section" },
  TELEFONE: { field: "phoneNumber" },
};

const PERMISSIONARIO_COLUMNS: Record<string, Column> = {
  NOME: { field: "completeName", required: true },
  CPF: { field: "CPF", required: true },
  LOCAL: { field: "local" },
  TELEFONE: { field: "phoneNumber" },
};

const VEHICLE_COLUMNS: Record<string, Column> = {
  PLACA: { field: "licensePlate", required: true },
  MODELO: { field: "carModel", required: true },
  COR: { field: "color", required: true },
  CPF_DONO: { field: "ownerCpf" },
};

// Com máscara o Excel trata como texto e não perde o zero à esquerda.
function cpfCell(cpf: string | null | undefined): string {
  return cpf && /^\d{11}$/.test(cpf)
    ? cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")
    : cpf ?? "";
}

function phoneCell(phone: string | null): string {
  return phone && /^\d{10,11}$/.test(phone)
    ? phone.replace(/(\d{2})(\d{4,5})(\d{4})/, "($1) $2-$3")
    : phone ?? "";
}

const trimmed = (value: string | null) => (value ?? "").trim();
const situation = (active: boolean) => (active ? "Ativo" : "Inativo");

interface ExportRow {
  id: number;
  cells: Cells; // por campo
  extra: string[]; // colunas só de consulta
}

async function militarRows(service: MilitarService): Promise<ExportRow[]> {
  return (await service.list()).map((m) => ({
    id: m.id,
    cells: {
      completeName: trimmed(m.completeName),
      warName: trimmed(m.warName),
      pg: m.pg ?? "",
      CPF: cpfCell(m.CPF),
      company: trimmed(m.company),
      section: trimmed(m.section),
      phoneNumber: phoneCell(m.phoneNumber),
    },
    extra: [situation(m.active)],
  }));
}

async function permissionarioRows(service: PermissionarioService): Promise<ExportRow[]> {
  return (await service.list()).map((p) => ({
    id: p.id,
    cells: {
      completeName: trimmed(p.completeName),
      CPF: cpfCell(p.CPF),
      local: trimmed(p.local),
      phoneNumber: phoneCell(p.phoneNumber),
    },
    extra: [situation(p.active)],
  }));
}

async function vehicleRows(service: VehicleService): Promise<ExportRow[]> {
  return (await service.list()).map((v) => ({
    id: v.id,
    cells: {
      licensePlate: v.licensePlate,
      carModel: trimmed(v.carModel),
      color: trimmed(v.color),
      ownerCpf: cpfCell(v.owner?.cpf),
    },
    extra: [v.owner?.name ?? "", situation(v.active)],
  }));
}

function toCsv(columns: Record<string, Column>, extra: string[], rows: ExportRow[]): string {
  return csvText([
    [ID_COLUMN, ...Object.keys(columns), ...extra],
    ...rows.map((row) => [
      String(row.id),
      ...Object.values(columns).map((column) => row.cells[column.field]),
      ...row.extra,
    ]),
  ]);
}

export async function exportMilitaresCsv(service: MilitarService = militarService) {
  return toCsv(MILITAR_COLUMNS, ["SITUACAO"], await militarRows(service));
}

export async function exportPermissionariosCsv(service: PermissionarioService = permissionarioService) {
  return toCsv(PERMISSIONARIO_COLUMNS, ["SITUACAO"], await permissionarioRows(service));
}

export async function exportVehiclesCsv(service: VehicleService = vehicleService) {
  return toCsv(VEHICLE_COLUMNS, ["NOME_DONO", "SITUACAO"], await vehicleRows(service));
}

export function importMilitaresCsv(text: string, service: MilitarService = militarService) {
  return runImport(text, {
    columns: MILITAR_COLUMNS,
    schema: militarCsvRowSchema,
    keyColumn: "CPF",
    keyOf: (row) => row.CPF,
    save: async (row) => {
      await service.create(row);
    },
    update: {
      load: () => militarRows(service),
      schema: updateMilitarSchema,
      identity: ["completeName", "warName", "CPF"],
      // Unificar cadastros apaga um deles: só pela tela, um por vez.
      save: (id, changes) => service.update(id, changes, { allowMerge: false }),
    },
  });
}

export function importPermissionariosCsv(
  text: string,
  service: PermissionarioService = permissionarioService
) {
  return runImport(text, {
    columns: PERMISSIONARIO_COLUMNS,
    schema: permissionarioCsvRowSchema,
    keyColumn: "CPF",
    keyOf: (row) => row.CPF,
    save: async (row) => {
      await service.create(row);
    },
    update: {
      load: () => permissionarioRows(service),
      schema: updatePermissionarioSchema,
      identity: ["completeName", "CPF"],
      save: (id, changes) => service.update(id, changes),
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
  // Quem importa, para o histórico de donos.
  importedBy: string,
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
    columns: VEHICLE_COLUMNS,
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
    update: {
      load: () => vehicleRows(service),
      schema: vehicleCsvRowSchema.partial(),
      identity: ["licensePlate", "carModel"],
      save: async (id, { ownerCpf, ...fields }) => {
        // Antes de gravar qualquer coisa: a linha entra inteira ou não entra.
        const owner = ownerCpf ? await findOwner(ownerCpf) : null;
        if (ownerCpf && !owner) {
          throw badRequest("CPF_DONO não encontrado entre os cadastros ativos");
        }
        if (Object.keys(fields).length > 0) await service.update(id, fields);
        if (owner) await service.setOwner(id, owner, importedBy);
      },
    },
  });
}
