import { describe, expect, it } from "vitest";

import { parsePg, splitTagName } from "../../lib/pg.js";
import { planMigration, type LegacyPermissionario, type LegacyVehicle } from "../../scripts/migrate-militares.js";

const CPF_A = "52998224725";
const CPF_B = "11144477735";

const vehicle = (data: Partial<LegacyVehicle>): LegacyVehicle => ({
  id: 1,
  updatedAt: new Date("2026-01-01"),
  licensePlate: "AAA1A11",
  completeName: "João da Silva",
  tagName: "Cb Silva",
  driverLicense: "12345678901",
  idNumber: CPF_A,
  company: "1º Esqd",
  section: "S2",
  ...data,
});

const permissionario = (data: Partial<LegacyPermissionario>): LegacyPermissionario => ({
  id: 1,
  completeName: "Maria Souza",
  CPF: CPF_B,
  active: true,
  licensePlate: null,
  carModel: null,
  color: null,
  ...data,
});

describe("dados do CSV antigo", () => {
  it('não copia "N/A" para companhia e seção', () => {
    const plan = planMigration([vehicle({ company: "N/A", section: "n/a", idNumber: "N/A" })], [], [], []);
    expect(plan.militares[0].data).toMatchObject({ company: null, section: null, CPF: null });
  });
});

describe("P/G", () => {
  it.each([
    ["3º Sgt Silva", "3º Sgt", "Silva"],
    ["3o SGT Silva", "3º Sgt", "Silva"],
    ["3°Sgt Silva", "3º Sgt", "Silva"],
    ["2º Sargento De Souza", "2º Sgt", "De Souza"],
    ["Sd EV Lima", "Sd EV", "Lima"],
    ["Ten Cel Rocha", "TC", "Rocha"],
    ["S Ten Alves", "S Ten", "Alves"],
    ["1º Ten - Costa", "1º Ten", "Costa"],
    ["Cap Maj", "Cap", "Maj"],
  ])("separa %s", (tag, pg, warName) => {
    expect(splitTagName(tag)).toEqual({ pg, warName });
  });

  it("sem P/G reconhecido mantém o texto inteiro", () => {
    expect(splitTagName("SC Fulano")).toEqual({ pg: null, warName: "SC Fulano" });
    expect(splitTagName("Cap")).toEqual({ pg: null, warName: "Cap" });
    expect(parsePg("Xpto")).toBeNull();
  });
});

describe("planMigration", () => {
  it("agrupa por CPF e usa o registro mais recente, listando a divergência", () => {
    const plan = planMigration(
      [
        vehicle({ id: 1, idNumber: "529.982.247-25" }),
        vehicle({
          id: 2,
          licensePlate: "BBB2B22",
          tagName: "3º Sgt Silva",
          driverLicense: "",
          updatedAt: new Date("2026-06-01"),
        }),
      ],
      [],
      [],
      []
    );
    expect(plan.militares).toEqual([
      {
        existingId: undefined,
        vehicleIds: [1, 2],
        data: {
          completeName: "João da Silva",
          warName: "Silva",
          pg: "3º Sgt",
          CPF: CPF_A,
          driverLicense: "12345678901",
          company: "1º Esqd",
          section: "S2",
        },
      },
    ]);
    expect(plan.pending).toHaveLength(1);
    expect(plan.pending[0]).toContain('"Cb Silva" em AAA1A11');
  });

  it("sem CPF válido cria um militar CPF pendente por veículo", () => {
    const plan = planMigration(
      [vehicle({ id: 1, idNumber: "" }), vehicle({ id: 2, idNumber: "123" })],
      [],
      [],
      []
    );
    expect(plan.militares.map((m) => [m.data.CPF, m.vehicleIds])).toEqual([
      [null, [1]],
      [null, [2]],
    ]);
    expect(plan.pending.filter((line) => line.includes("CPF pendente"))).toHaveLength(2);
  });

  it("reaproveita militar já cadastrado e ignora veículo novo sem dono", () => {
    const plan = planMigration(
      [vehicle({ id: 1 }), vehicle({ id: 2, completeName: null, tagName: null, idNumber: null })],
      [{ id: 7, CPF: CPF_A }],
      [],
      []
    );
    expect(plan.militares).toMatchObject([{ existingId: 7, vehicleIds: [1] }]);
  });

  it("CPF de permissionário ativo não vira militar", () => {
    const plan = planMigration([vehicle({})], [], [permissionario({ CPF: CPF_A })], []);
    expect(plan.militares).toEqual([]);
    expect(plan.pending[0]).toContain("permissionário ativo");
  });

  it("cria o veículo do permissionário, sem repetir placa", () => {
    const plan = planMigration(
      [],
      [],
      [
        permissionario({ id: 1, licensePlate: "abc-1234", carModel: "Gol", color: "Prata" }),
        permissionario({ id: 2, licensePlate: "ABC1234" }),
        permissionario({ id: 3, licensePlate: "N/A" }),
        permissionario({ id: 4, licensePlate: "errada" }),
        permissionario({ id: 5, licensePlate: "ZZZ9Z99" }),
        permissionario({ id: 6, licensePlate: "YYY8Y88" }),
      ],
      // A placa do 5 já é de um militar; a do 6 já foi migrada antes.
      [
        { licensePlate: "ZZZ9Z99", permissionarioId: null },
        { licensePlate: "YYY8Y88", permissionarioId: 6 },
      ]
    );
    expect(plan.cars).toEqual([
      { permissionarioId: 1, licensePlate: "ABC1234", carModel: "Gol", color: "Prata" },
    ]);
    expect(plan.pending.filter((line) => line.includes("não migrada"))).toHaveLength(3);
  });
});
