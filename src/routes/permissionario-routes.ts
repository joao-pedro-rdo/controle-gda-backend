import type { FastifyInstance } from "fastify";

import * as PermissionarioController from "../controllers/permissionario-controller.ts";
import * as CsvImportController from "../controllers/csv-import-controller.ts";
import { verifyToken, verifyS2Role } from "../middleware/auth.ts";

export default async function routes(fastify: FastifyInstance) {
  // Consulta básica com autenticação (lista)
  fastify.get(
    "/permissionarios",
    { preHandler: verifyToken },
    PermissionarioController.index
  );

  // Detalhes e escritas restritos ao perfil S2
  fastify.get(
    "/permissionarios/export-csv",
    { preHandler: verifyS2Role },
    CsvImportController.exportPermissionarios
  );
  fastify.get(
    "/permissionarios/:id",
    { preHandler: verifyS2Role },
    PermissionarioController.getById
  );
  fastify.post(
    "/permissionarios",
    { preHandler: verifyS2Role },
    PermissionarioController.create
  );
  fastify.patch(
    "/permissionarios/:id",
    { preHandler: verifyS2Role },
    PermissionarioController.update
  );
  // Permissionário não é excluído: é inativado, para manter o histórico.
  fastify.put(
    "/permissionarios/:id/active",
    { preHandler: verifyS2Role },
    PermissionarioController.setActive
  );
  fastify.post(
    "/permissionarios/import-csv",
    { preHandler: verifyS2Role },
    CsvImportController.importPermissionarios
  );

  // Validação de QR Code na tela da Guarda (exige sessão: devolve CPF)
  fastify.get(
    "/permissionarioByCPF/:cpf",
    { preHandler: verifyToken },
    PermissionarioController.getByCpf
  );
}
