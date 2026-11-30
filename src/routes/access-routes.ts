import type { FastifyInstance } from "fastify";

import * as AccessController from "../controllers/access-controller.ts";
import { verifyAccessRole, verifyGuardaRole } from "../middleware/auth.ts";

export default async function routes(fastify: FastifyInstance) {
  // Leitor (crachá, adesivo) e correções: Guarda e S2
  fastify.post("/access/scan", { preHandler: verifyAccessRole }, AccessController.scan);
  fastify.post(
    "/access/:target/:id/cancel",
    { preHandler: verifyAccessRole },
    AccessController.cancel
  );
  fastify.post(
    "/access/:target/:id/close",
    { preHandler: verifyAccessRole },
    AccessController.close
  );

  // Consultas: todos os perfis
  fastify.get(
    "/access/inside/militares",
    { preHandler: verifyGuardaRole },
    AccessController.militaresInside
  );
  fastify.get(
    "/access/inside/vehicles",
    { preHandler: verifyGuardaRole },
    AccessController.vehiclesInside
  );
  fastify.get(
    "/access/vehicle-movements",
    { preHandler: verifyGuardaRole },
    AccessController.movements
  );
}
