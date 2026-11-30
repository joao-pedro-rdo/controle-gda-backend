import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../repositories/vehicle-repository.js", async () => ({
  prismaVehicleRepository: (await import("../helpers/fake-registry.js")).fakeVehicleRepository,
}));
vi.mock("../../repositories/user-repository.js", async () => ({
  prismaUserRepository: (await import("../helpers/fake-registry.js")).fakeUserRepository,
}));

import { signAccessToken } from "../../lib/auth.js";
import { createTestApp } from "../helpers/create-test-app.js";
import { addMilitar, addVehicle, resetDb } from "../helpers/fake-registry.js";

const guardaToken = signAccessToken({ id: 2, login: "guarda", role: "Guarda" });

// Escritas e importação: registry-routes.test.ts
describe("vehicles routes (consulta)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(() => {
    resetDb();
    addMilitar({ id: 5 });
    addVehicle({ id: 1, militarId: 5 });
  });
  afterAll(() => app.close());

  const get = (url: string, token?: string) =>
    app.inject({ method: "GET", url, cookies: token ? { accessToken: token } : {} });

  it.each(["/vehicles", "/vehicles/1", "/vehiclebyplate/XYZ2B34"])(
    "rejects GET %s without authentication (401)",
    async (url) => {
      const response = await get(url);

      expect(response.statusCode).toBe(401);
      expect(response.body).not.toContain("XYZ2B34");
    }
  );

  it("lists, finds by id and by plate (normalized)", async () => {
    expect((await get("/vehicles", guardaToken)).json()).toMatchObject([
      { id: 1, licensePlate: "XYZ2B34", owner: { type: "militar", id: 5 } },
    ]);
    for (const url of ["/vehicles/1", "/vehiclebyplate/xyz-2b34"]) {
      const response = await get(url, guardaToken);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: 1, carModel: "Onix" });
    }
  });

  it("does not expose the owner's CNH", async () => {
    expect((await get("/vehicles", guardaToken)).body).not.toContain("12345678901");
  });

  it.each(["/vehicles/999", "/vehiclebyplate/ZZZ9999"])("returns 404 for %s", async (url) => {
    const response = await get(url, guardaToken);
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("NOT_FOUND");
  });
});
