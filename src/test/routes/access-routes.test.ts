import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../repositories/militar-repository.js", async () => ({
  prismaMilitarRepository: (await import("../helpers/fake-registry.js")).fakeMilitarRepository,
}));
vi.mock("../../repositories/permissionario-repository.js", async () => ({
  prismaPermissionarioRepository: (await import("../helpers/fake-registry.js")).fakePermissionarioRepository,
}));
vi.mock("../../repositories/vehicle-repository.js", async () => ({
  prismaVehicleRepository: (await import("../helpers/fake-registry.js")).fakeVehicleRepository,
}));
vi.mock("../../repositories/access-repository.js", async () => ({
  prismaAccessRepository: (await import("../helpers/fake-registry.js")).fakeAccessRepository,
}));
vi.mock("../../repositories/user-repository.js", async () => ({
  prismaUserRepository: (await import("../helpers/fake-registry.js")).fakeUserRepository,
}));

import { signAccessToken } from "../../lib/auth.js";
import { createTestApp } from "../helpers/create-test-app.js";
import { addMilitar, addPermissionario, addVehicle, db, resetDb } from "../helpers/fake-registry.js";

const s2 = signAccessToken({ id: 1, login: "s2", role: "S2" });
const guarda = signAccessToken({ id: 2, login: "guarda", role: "Guarda" });
const scmt = signAccessToken({ id: 3, login: "scmt", role: "Scmt" });

const CPF_MILITAR = "52998224725";
const CPF_PERMISSIONARIO = "11144477735";

describe("access routes", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(resetDb);
  afterAll(() => app.close());

  async function post(url: string, payload: object = {}, token: string | null = guarda) {
    return app.inject({ method: "POST", url, payload, cookies: token ? { accessToken: token } : {} });
  }
  const scan = (payload: object, token: string | null = guarda) => post("/access/scan", payload, token);
  const scanJson = async (payload: object) => {
    const response = await scan(payload);
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  // Envelhece os registros para sair da janela de leitura repetida.
  const age = (ms = 60_000) => {
    for (const row of [...db.entries.values(), ...db.movements.values()]) {
      row.time = new Date(row.time.getTime() - ms);
    }
  };
  const get = async (url: string, token = guarda) =>
    (await app.inject({ method: "GET", url, cookies: { accessToken: token } })).json();

  it("exige sessão e perfil Guarda ou S2 para registrar", async () => {
    addMilitar();
    const body = { kind: "militar", key: CPF_MILITAR, mode: "Entrada" };
    expect((await scan(body, null)).statusCode).toBe(401);
    expect((await scan(body, scmt)).statusCode).toBe(403);
    expect((await scan(body, s2)).statusCode).toBe(200);
  });

  it("valida a leitura (400) e devolve 404 para código não cadastrado", async () => {
    expect((await scan({ kind: "militar", mode: "Entrada" })).statusCode).toBe(400);
    expect((await scan({ kind: "militar", key: "1", id: 1, mode: "Entrada" })).statusCode).toBe(400);
    expect((await scan({ kind: "militar", key: "1", mode: "Outro" })).statusCode).toBe(400);
    for (const kind of ["militar", "permissionario", "vehicle"]) {
      expect((await scan({ kind, key: "00000000000", mode: "Entrada" })).statusCode).toBe(404);
    }
  });

  it("crachá do militar registra só a pessoa", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    const result = await scanJson({ kind: "militar", key: "529.982.247-25", mode: "Entrada" });

    expect(result).toMatchObject({ status: "registered", warnings: [], subject: { name: "3º Sgt Silva" } });
    expect(db.movements.size).toBe(0);
    expect([...db.entries.values()][0]).toMatchObject({
      type: "Entrada",
      isVisitor: false,
      isPermissionario: false,
      militarId: militar.id,
      idNumber: CPF_MILITAR,
      registeredBy: "guarda",
      medium: "qr",
      exited: false,
    });
  });

  it("adesivo registra só o veículo e informa se o dono está dentro", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });

    const first = await scanJson({ kind: "vehicle", key: "xyz-2b34", mode: "Entrada" });
    expect(first).toMatchObject({
      status: "registered",
      record: { target: "vehicle" },
      owner: { type: "militar", id: militar.id, name: "3º Sgt Silva", inside: false },
    });
    expect(db.entries.size).toBe(0);

    await scanJson({ kind: "militar", id: militar.id, mode: "Entrada", medium: "manual" });
    age();
    const exit = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Saída" });
    expect(exit.owner.inside).toBe(true);
    // O dono continua dentro depois que o carro sai.
    expect(await get("/access/inside/militares")).toHaveLength(1);
    expect(await get("/access/inside/vehicles")).toHaveLength(0);
  });

  it("militar sai a pé e o carro continua dentro", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    age();
    await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Saída" });

    expect(await get("/access/inside/militares")).toEqual([]);
    expect(await get("/access/inside/vehicles")).toMatchObject([
      { licensePlate: "XYZ2B34", ownerName: "3º Sgt Silva", ownerInside: false },
    ]);
  });

  it("permissionário funciona igual ao militar", async () => {
    const p = addPermissionario();
    addVehicle({ permissionarioId: p.id });
    await scanJson({ kind: "permissionario", key: CPF_PERMISSIONARIO, mode: "Entrada" });
    const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });

    expect(car.owner).toMatchObject({ type: "permissionario", inside: true });
    expect([...db.entries.values()][0]).toMatchObject({ isPermissionario: true, permissionarioId: p.id });
    // Permissionário aparece na tela inicial, não em Militares na OM.
    expect(await get("/access/inside/militares")).toEqual([]);
  });

  it("nova entrada sem saída: registra, avisa e encerra a anterior", async () => {
    addMilitar();
    const first = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    age();
    const second = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });

    expect(second.status).toBe("registered");
    expect(second.warnings).toMatchObject([{ code: "SEM_SAIDA" }]);
    expect(second.warnings[0].since).toBeTruthy();
    expect(db.entries.get(first.record.id)).toMatchObject({
      exited: true,
      closeReason: "SAIDA_NAO_REGISTRADA",
      closedBy: "guarda",
    });
    expect(await get("/access/inside/militares")).toHaveLength(1);
  });

  it("saída sem entrada: registra e avisa (pessoa e veículo)", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    for (const body of [
      { kind: "militar", key: CPF_MILITAR },
      { kind: "vehicle", key: "XYZ2B34" },
    ]) {
      const result = await scanJson({ ...body, mode: "Saída" });
      expect(result).toMatchObject({ status: "registered", warnings: [{ code: "SEM_ENTRADA" }] });
    }
  });

  it("saída normal não marca saída não registrada", async () => {
    addMilitar();
    const entry = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    age();
    const exit = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Saída" });
    expect(exit.warnings).toEqual([]);
    expect(db.entries.get(entry.record.id)).toMatchObject({ exited: true });
    expect(db.entries.get(entry.record.id)?.closeReason).toBeUndefined();
  });

  it("ignora leitura repetida no mesmo modo, mas não a troca de modo", async () => {
    addMilitar();
    await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    const repeated = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    expect(repeated.status).toBe("repeated");
    expect(db.entries.size).toBe(1);

    const exit = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Saída" });
    expect(exit.status).toBe("registered");
  });

  it("não registra inativo, nem Pessoa Não Autorizada (pessoa ou dono do carro)", async () => {
    const militar = addMilitar({ active: false });
    const p = addPermissionario();
    addVehicle({ permissionarioId: p.id });
    addVehicle({ licensePlate: "AAA1B11", militarId: militar.id });
    db.unauthorized.add(CPF_PERMISSIONARIO);

    const cases: [object, string][] = [
      [{ kind: "militar", key: CPF_MILITAR }, "INATIVO"],
      [{ kind: "vehicle", key: "AAA1B11" }, "DONO_INATIVO"],
      [{ kind: "permissionario", key: CPF_PERMISSIONARIO }, "NAO_AUTORIZADO"],
      [{ kind: "vehicle", key: "XYZ2B34" }, "NAO_AUTORIZADO"],
    ];
    for (const [body, reason] of cases) {
      expect(await scanJson({ ...body, mode: "Entrada" })).toMatchObject({ status: "blocked", reason });
    }
    expect(db.entries.size + db.movements.size).toBe(0);
  });

  it("veículo sem dono ou inativo não registra, mas pode sair se já estava dentro", async () => {
    const militar = addMilitar();
    const car = addVehicle();
    expect(await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" })).toMatchObject({
      status: "blocked",
      reason: "SEM_DONO",
      owner: null,
    });
    expect((await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Saída" })).status).toBe("blocked");

    car.militarId = militar.id;
    await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    car.active = false;
    age();
    expect(await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" })).toMatchObject({
      reason: "VEICULO_INATIVO",
    });
    expect((await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Saída" })).status).toBe("registered");
  });

  it("adesivo antigo ainda não migrado registra com aviso", async () => {
    addVehicle({ tagName: "Cb Souza", completeName: "Pedro Souza", idNumber: CPF_MILITAR });
    const result = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    expect(result).toMatchObject({
      status: "registered",
      warnings: [{ code: "NAO_MIGRADO" }],
      owner: { type: "legado", name: "Cb Souza", inside: null },
    });
  });

  it("avisa CNH e CPF pendentes sem bloquear", async () => {
    const militar = addMilitar({ CPF: null, driverLicense: null });
    addVehicle({ militarId: militar.id });
    const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    expect(car).toMatchObject({ status: "registered", warnings: [{ code: "CNH_PENDENTE" }] });
    const person = await scanJson({ kind: "militar", id: militar.id, mode: "Entrada", medium: "manual" });
    expect(person).toMatchObject({ status: "registered", warnings: [{ code: "CPF_PENDENTE" }] });
  });

  describe("desfazer", () => {
    const entrada = { kind: "militar", key: CPF_MILITAR, mode: "Entrada" };
    const saida = { ...entrada, mode: "Saída" };

    it("desfaz uma saída e reabre a entrada, sem apagar o registro", async () => {
      addMilitar();
      const first = await scanJson(entrada);
      const exit = await scanJson(saida);
      expect((await post(`/access/person/${exit.record.id}/cancel`)).statusCode).toBe(200);

      expect(db.entries.get(exit.record.id)).toMatchObject({ cancelledBy: "guarda" });
      expect(db.entries.get(first.record.id)).toMatchObject({ exited: false });
      expect(await get("/access/inside/militares")).toHaveLength(1);
      expect((await post(`/access/person/${exit.record.id}/cancel`)).statusCode).toBe(409);
    });

    it("desfaz uma entrada que encerrou outra por engano", async () => {
      addMilitar();
      const first = await scanJson(entrada);
      age();
      const second = await scanJson(entrada);
      await post(`/access/person/${second.record.id}/cancel`);
      expect(db.entries.get(first.record.id)).toMatchObject({ exited: false, closeReason: null });
      expect(await get("/access/inside/militares")).toHaveLength(1);
    });

    it("desfaz registro de veículo", async () => {
      const militar = addMilitar();
      addVehicle({ militarId: militar.id });
      const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
      expect((await post(`/access/vehicle/${car.record.id}/cancel`)).statusCode).toBe(200);
      expect(await get("/access/inside/vehicles")).toEqual([]);
    });

    it("depois de 10 minutos só a S2", async () => {
      addMilitar();
      const { record } = await scanJson(entrada);
      age(11 * 60_000);
      expect((await post(`/access/person/${record.id}/cancel`)).statusCode).toBe(403);
      expect((await post(`/access/person/${record.id}/cancel`, {}, s2)).statusCode).toBe(200);
    });

    it("só o registro mais recente; visitante não usa este caminho", async () => {
      addMilitar();
      const first = await scanJson(entrada);
      await scanJson(saida);
      expect((await post(`/access/person/${first.record.id}/cancel`)).statusCode).toBe(409);

      db.entries.set(900, { id: 900, type: "Entrada", isVisitor: true, time: new Date() });
      expect((await post("/access/person/900/cancel")).statusCode).toBe(400);
      expect((await post("/access/person/999/cancel")).statusCode).toBe(404);
      expect((await post("/access/vehicle/999/cancel")).statusCode).toBe(404);
    });
  });

  it("baixa manual registra a saída, uma vez só", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    const person = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });

    for (const url of [`/access/person/${person.record.id}/close`, `/access/vehicle/${car.record.id}/close`]) {
      expect((await post(url, {}, scmt)).statusCode).toBe(403);
      expect((await post(url)).statusCode).toBe(200);
      expect((await post(url)).statusCode).toBe(409);
    }
    for (const [table, opened] of [
      [db.entries, person],
      [db.movements, car],
    ] as const) {
      const exits = [...table.values()].filter((row) => row.type === "Saída");
      expect(exits).toHaveLength(1);
      expect(exits[0]).toMatchObject({
        medium: "manual",
        registeredBy: "guarda",
        closesId: opened.record.id,
      });
      expect(table.get(opened.record.id)).toMatchObject({ exited: true });
      expect(table.get(opened.record.id)?.closeReason).toBeUndefined();
    }
    expect([...db.entries.values()].at(-1)).toMatchObject({ name: "3º Sgt Silva", militarId: militar.id });

    // Aparece no relatório de veículos.
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();
    expect(await get(`/access/vehicle-movements?from=${from}&to=${to}`)).toMatchObject([
      { type: "Entrada", licensePlate: "XYZ2B34" },
      { type: "Saída", licensePlate: "XYZ2B34", ownerName: "3º Sgt Silva", medium: "manual" },
    ]);
  });

  it("baixa manual simultânea não duplica a saída", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    const person = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    for (const url of [`/access/person/${person.record.id}/close`, `/access/vehicle/${car.record.id}/close`]) {
      const codes = (await Promise.all([post(url), post(url)])).map((response) => response.statusCode);
      expect(codes.sort()).toEqual([200, 409]);
    }
    expect([...db.entries.values(), ...db.movements.values()].filter((r) => r.type === "Saída")).toHaveLength(2);
  });

  it("baixa de inativo e de veículo excluído; desfazer reabre a entrada", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    const person = await scanJson({ kind: "militar", key: CPF_MILITAR, mode: "Entrada" });
    const car = await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    militar.active = false;
    db.vehicles.clear();
    db.movements.get(car.record.id)!.vehicleId = null;

    expect((await post(`/access/person/${person.record.id}/close`)).statusCode).toBe(200);
    expect((await post(`/access/vehicle/${car.record.id}/close`)).statusCode).toBe(200);

    const exit = [...db.entries.values()].find((row) => row.type === "Saída")!;
    expect((await post(`/access/person/${exit.id}/cancel`)).statusCode).toBe(200);
    expect(await get("/access/inside/militares")).toHaveLength(1);
  });

  it("veículos na OM inclui o carro do visitante em visita", async () => {
    db.entries.set(50, {
      id: 50,
      type: "Entrada",
      isVisitor: true,
      exited: null,
      name: "Visitante",
      licensePlate: "VIS1A23",
      carModel: "Uno",
      color: "Branco",
      time: new Date(),
    });
    expect(await get("/access/inside/vehicles", scmt)).toMatchObject([
      { id: null, source: "visitante", licensePlate: "VIS1A23" },
    ]);
  });

  it("relatório de veículos por período", async () => {
    const militar = addMilitar();
    addVehicle({ militarId: militar.id });
    await scanJson({ kind: "vehicle", key: "XYZ2B34", mode: "Entrada" });
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();

    expect(await get(`/access/vehicle-movements?from=${from}&to=${to}`)).toMatchObject([
      { licensePlate: "XYZ2B34", ownerName: "3º Sgt Silva", type: "Entrada" },
    ]);
    const invalid = await app.inject({
      method: "GET",
      url: `/access/vehicle-movements?from=${to}&to=${from}`,
      cookies: { accessToken: s2 },
    });
    expect(invalid.statusCode).toBe(400);
  });
});
