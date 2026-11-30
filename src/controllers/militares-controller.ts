import type { FastifyReply, FastifyRequest } from "fastify";

import {
  createMilitarSchema,
  militarIdParamsSchema,
  updateMilitarSchema,
} from "../schemas/militar-schema.js";
import { activeSchema, embeddedVehicle } from "../schemas/vehicles-schema.js";
import { militarService } from "../services/militar-service.js";
import { PG_LIST } from "../lib/pg.js";
import { sendSuccess } from "../lib/http.js";
import { readMultipartForm } from "../lib/multipart.js";
import { parseBody, parseParams } from "../lib/validation.js";

export async function listPgs(req: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, PG_LIST);
}

export async function index(req: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, await militarService.list());
}

// Busca manual da Guarda: só o necessário para achar a pessoa na lista.
export async function search(req: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, await militarService.search());
}

export async function getById(req: FastifyRequest, reply: FastifyReply) {
  const { id } = parseParams(militarIdParamsSchema, req.params);
  return sendSuccess(reply, await militarService.getById(id));
}

export async function create(req: FastifyRequest, reply: FastifyReply) {
  const { form, image } = await readMultipartForm(req);
  const body = parseBody(createMilitarSchema, form);
  return sendSuccess(
    reply,
    await militarService.create(body, embeddedVehicle(body), { image }),
    201
  );
}

export async function update(req: FastifyRequest, reply: FastifyReply) {
  const { id } = parseParams(militarIdParamsSchema, req.params);
  const { form, image } = await readMultipartForm(req);
  const body = parseBody(updateMilitarSchema, form);
  const removeImage = form.removeImage === "true";
  return sendSuccess(reply, await militarService.update(id, body, { image, removeImage }));
}

export async function setActive(req: FastifyRequest, reply: FastifyReply) {
  const { id } = parseParams(militarIdParamsSchema, req.params);
  const { active } = parseBody(activeSchema, req.body);
  return sendSuccess(reply, await militarService.setActive(id, active, req.user?.login ?? ""));
}
