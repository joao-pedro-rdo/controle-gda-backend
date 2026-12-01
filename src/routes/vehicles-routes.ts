import type { FastifyInstance } from "fastify";

import * as CsvImportController from "../controllers/csv-import-controller.ts";
import * as VehiclesController from "../controllers/vehicles-controller.ts";
import { verifyS2Role, verifyToken } from "../middleware/auth.ts";

export default async function routes(fastify: FastifyInstance) {
  // Consultas exigem sessão: devolvem CPF do dono (a Guarda usa a busca por placa)
  fastify.get("/vehicles", { preHandler: verifyToken }, VehiclesController.listVehicles);
  fastify.get(
    "/vehicles/export-csv",
    { preHandler: verifyS2Role },
    CsvImportController.exportVehicles
  );
  fastify.get(
    "/vehicles/:id",
    { preHandler: verifyToken },
    VehiclesController.getVehicleById
  );
  fastify.get(
    "/vehiclebyplate/:licensePlate",
    { preHandler: verifyToken },
    VehiclesController.getVehicleByPlate
  );

  // Escritas restritas ao perfil S2. Veículo não é excluído: é inativado, para
  // manter o histórico.
  fastify.post(
    "/vehicles",
    { preHandler: verifyS2Role },
    VehiclesController.createVehicle
  );
  fastify.patch(
    "/vehicles/:id",
    { preHandler: verifyS2Role },
    VehiclesController.updateVehicle
  );
  fastify.put(
    "/vehicles/:id/owner",
    { preHandler: verifyS2Role },
    VehiclesController.setVehicleOwner
  );
  fastify.put(
    "/vehicles/:id/active",
    { preHandler: verifyS2Role },
    VehiclesController.setVehicleActive
  );

  // Importação CSV - restrita ao perfil S2
  fastify.post(
    "/vehicles/import-csv",
    { preHandler: verifyS2Role },
    CsvImportController.importVehicles
  );
}
