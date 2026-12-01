import type { FastifyReply, FastifyRequest } from "fastify";

import { movementsQuerySchema, recordParamsSchema, scanSchema } from "../schemas/access-schema.js";
import { accessService, type Operator } from "../services/access-service.js";
import { sendSuccess } from "../lib/http.js";
import { parseBody, parseParams, parseQuery } from "../lib/validation.js";

function operator(req: FastifyRequest): Operator {
  return { login: req.user?.login ?? "", role: req.user?.role ?? "" };
}

export async function scan(req: FastifyRequest, reply: FastifyReply) {
  const body = parseBody(scanSchema, req.body);
  return sendSuccess(reply, await accessService.scan(body, operator(req)));
}

export async function cancel(req: FastifyRequest, reply: FastifyReply) {
  const { target, id } = parseParams(recordParamsSchema, req.params);
  await accessService.cancel(target, id, operator(req));
  return sendSuccess(reply, { message: "Registro desfeito" });
}

export async function close(req: FastifyRequest, reply: FastifyReply) {
  const { target, id } = parseParams(recordParamsSchema, req.params);
  await accessService.close(target, id, operator(req));
  return sendSuccess(reply, { message: "Saída registrada" });
}

export async function militaresInside(req: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, await accessService.militaresInside());
}

export async function vehiclesInside(req: FastifyRequest, reply: FastifyReply) {
  return sendSuccess(reply, await accessService.vehiclesInside());
}

export async function movements(req: FastifyRequest, reply: FastifyReply) {
  const { from, to } = parseQuery(movementsQuerySchema, req.query);
  return sendSuccess(reply, await accessService.movements(from, to));
}
