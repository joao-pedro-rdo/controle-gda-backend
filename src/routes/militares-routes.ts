import type { FastifyInstance } from "fastify";

import * as CsvImportController from "../controllers/csv-import-controller.ts";
import * as MilitaresController from "../controllers/militares-controller.ts";
import { verifyGuardaRole, verifyS2Role } from "../middleware/auth.ts";

export default async function routes(fastify: FastifyInstance) {
  // Rotas específicas antes de /militares/:id
  fastify.get("/militares/pgs", { preHandler: verifyGuardaRole }, MilitaresController.listPgs);
  fastify.get("/militares/search", { preHandler: verifyGuardaRole }, MilitaresController.search);
  fastify.post(
    "/militares/import-csv",
    { preHandler: verifyS2Role },
    CsvImportController.importMilitares
  );
  fastify.get(
    "/militares/export-csv",
    { preHandler: verifyS2Role },
    CsvImportController.exportMilitares
  );

  // Cadastro: só S2. Militar não é excluído, é inativado.
  fastify.get("/militares", { preHandler: verifyS2Role }, MilitaresController.index);
  fastify.get("/militares/:id", { preHandler: verifyS2Role }, MilitaresController.getById);
  fastify.post("/militares", { preHandler: verifyS2Role }, MilitaresController.create);
  fastify.patch("/militares/:id", { preHandler: verifyS2Role }, MilitaresController.update);
  fastify.put(
    "/militares/:id/active",
    { preHandler: verifyS2Role },
    MilitaresController.setActive
  );
}
