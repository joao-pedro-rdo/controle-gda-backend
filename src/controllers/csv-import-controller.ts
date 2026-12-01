import path from "path";
import type { FastifyReply, FastifyRequest } from "fastify";

import { badRequest } from "../lib/errors.js";
import { sendSuccess } from "../lib/http.js";
import {
  decodeCsv,
  exportMilitaresCsv,
  exportPermissionariosCsv,
  exportVehiclesCsv,
  importMilitaresCsv,
  importPermissionariosCsv,
  importVehiclesCsv,
  type CsvImportResult,
} from "../services/csv-import-service.js";

async function readCsv(req: FastifyRequest): Promise<string> {
  if (!req.isMultipart()) {
    throw badRequest("A requisição deve ser do tipo multipart/form-data");
  }

  const file = await req.file();
  if (!file) throw badRequest("Nenhum arquivo foi enviado");

  if (path.extname(file.filename).toLowerCase() !== ".csv") {
    throw badRequest("O arquivo deve ser um CSV");
  }

  const buffer = await file.toBuffer();
  if (file.file.truncated) throw badRequest("Arquivo excede o limite de 5MB");
  return decodeCsv(buffer);
}

function handler(run: (text: string, login: string) => Promise<CsvImportResult>) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const results = await run(await readCsv(req), req.user?.login ?? "");
    return sendSuccess(reply, { success: true, message: "Importação concluída", results });
  };
}

export const importMilitares = handler((text) => importMilitaresCsv(text));
export const importPermissionarios = handler((text) => importPermissionariosCsv(text));
export const importVehicles = handler((text, login) => importVehiclesCsv(text, login));

function download(filename: string, build: () => Promise<string>) {
  return async (_req: FastifyRequest, reply: FastifyReply) => {
    const csv = await build();
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${filename}"`)
      .header("Cache-Control", "no-store")
      .send(csv);
  };
}

export const exportMilitares = download("militares.csv", () => exportMilitaresCsv());
export const exportPermissionarios = download("permissionarios.csv", () => exportPermissionariosCsv());
export const exportVehicles = download("veiculos.csv", () => exportVehiclesCsv());
