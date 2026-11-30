import { describe, expect, it } from "vitest";

import {
  createVehicleSchema,
  isValidPlate,
  updateVehicleSchema,
  vehicleIdParamsSchema,
} from "../../schemas/vehicles-schema.js";

const valid = { carModel: "Gol", licensePlate: "abc-1d23", color: "Prata", ownerType: "militar", ownerId: "3" };

describe("vehicles schemas", () => {
  it("normalizes the plate and coerces the owner id", () => {
    expect(createVehicleSchema.parse(valid)).toEqual({ ...valid, licensePlate: "ABC1D23", ownerId: 3 });
  });

  it.each(["carModel", "licensePlate", "color", "ownerType", "ownerId"])("requires %s", (field) => {
    expect(createVehicleSchema.safeParse({ ...valid, [field]: undefined }).success).toBe(false);
  });

  it("rejects an invalid plate and an unknown owner type", () => {
    expect(createVehicleSchema.safeParse({ ...valid, licensePlate: "1234" }).success).toBe(false);
    expect(createVehicleSchema.safeParse({ ...valid, ownerType: "visitante" }).success).toBe(false);
  });

  it("rejects update with an empty body and parses a partial one", () => {
    expect(updateVehicleSchema.safeParse({}).success).toBe(false);
    expect(updateVehicleSchema.parse({ color: "Azul" })).toEqual({ color: "Azul" });
  });

  it("coerces id params", () => {
    expect(vehicleIdParamsSchema.parse({ id: "7" })).toEqual({ id: 7 });
  });

  it("validates Mercosul and legacy plates", () => {
    expect(isValidPlate("ABC1D23")).toBe(true);
    expect(isValidPlate("ABC-1234")).toBe(true);
    expect(isValidPlate("AB12345")).toBe(false);
  });
});
