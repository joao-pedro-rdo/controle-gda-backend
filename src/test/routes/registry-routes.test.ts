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
vi.mock("../../services/image-storage-service.js", async () => ({
  fsImageStorage: (await import("../helpers/fake-registry.js")).fakeImageStorage,
}));

import { signAccessToken } from "../../lib/auth.js";
import { createTestApp } from "../helpers/create-test-app.js";
import {
  addMilitar,
  addPermissionario,
  addVehicle,
  csvFile,
  db,
  multipart,
  resetDb,
} from "../helpers/fake-registry.js";

const tokens = {
  s2: signAccessToken({ id: 1, login: "s2", role: "S2" }),
  guarda: signAccessToken({ id: 2, login: "guarda", role: "Guarda" }),
};
const JPEG = {
  fieldname: "image",
  filename: "a.jpg",
  contentType: "image/jpeg",
  data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
};

const CPF_A = "52998224725";
const CPF_B = "11144477735";

const militarBody = {
  completeName: "João da Silva",
  warName: "Silva",
  pg: "3o sgt",
  CPF: "529.982.247-25",
  company: "1º Esqd",
  section: "S2",
  phoneNumber: "(11) 99999-9999",
};
const car = { vehiclePlate: "abc-1d23", vehicleModel: "Gol", vehicleColor: "Prata" };

describe("cadastros", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(resetDb);
  afterAll(() => app.close());

  type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  const call = (method: Method, url: string, payload?: object, who: keyof typeof tokens | null = "s2") =>
    app.inject({ method, url, payload, cookies: who ? { accessToken: tokens[who] } : {} });
  const form = (
    method: Method,
    url: string,
    fields: Record<string, string>,
    file?: Parameters<typeof multipart>[1],
    who: keyof typeof tokens | null = "s2"
  ) => app.inject({ method, url, ...multipart(fields, file), cookies: who ? { accessToken: tokens[who] } : {} });

  describe("militares", () => {
    it("só a S2 cadastra e lista; a Guarda só busca", async () => {
      addMilitar();
      for (const [method, url] of [
        ["GET", "/militares"],
        ["GET", "/militares/1"],
        ["POST", "/militares"],
        ["PATCH", "/militares/1"],
        ["PUT", "/militares/1/active"],
        ["POST", "/militares/import-csv"],
      ] as [Method, string][]) {
        expect((await call(method, url, undefined, "guarda")).statusCode).toBe(403);
        expect((await call(method, url, undefined, null)).statusCode).toBe(401);
      }
      const search = await call("GET", "/militares/search", undefined, "guarda");
      expect(search.statusCode).toBe(200);
      expect((await call("GET", "/militares/pgs", undefined, "guarda")).json()).toContain("3º Sgt");
    });

    it("cadastra sem veículo, normalizando CPF e P/G", async () => {
      const response = await form("POST", "/militares", militarBody);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ pg: "3º Sgt", CPF: CPF_A, vehicles: [] });
    });

    it("cadastra já com veículo e foto, sem pedir CNH", async () => {
      const response = await form("POST", "/militares", { ...militarBody, ...car }, JPEG);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        imagePath: "/uploads/militares/stubbed.jpg.encrypted",
        vehicles: [{ licensePlate: "ABC1D23", carModel: "Gol" }],
      });
    });

    it("rejeita carro incompleto, placa repetida, P/G desconhecido e CPF inválido", async () => {
      const body = { ...militarBody };
      expect((await form("POST", "/militares", { ...body, vehiclePlate: "ABC1D23" })).statusCode).toBe(400);
      expect((await form("POST", "/militares", { ...body, pg: "SC" })).statusCode).toBe(400);
      expect((await form("POST", "/militares", { ...body, CPF: "11111111111" })).statusCode).toBe(400);
      addVehicle({ licensePlate: "ABC1D23" });
      expect((await form("POST", "/militares", { ...body, ...car })).statusCode).toBe(409);
      expect(db.militares.size).toBe(0);
    });

    it("CPF único, inclusive contra permissionário ativo", async () => {
      const p = addPermissionario({ CPF: CPF_A });
      expect((await form("POST", "/militares", militarBody)).statusCode).toBe(409);
      p.active = false;
      expect((await form("POST", "/militares", militarBody)).statusCode).toBe(201);
      expect((await form("POST", "/militares", militarBody)).statusCode).toBe(409);
      // Reativar o permissionário com o mesmo CPF também é barrado.
      expect((await call("PUT", `/permissionarios/${p.id}/active`, { active: true })).statusCode).toBe(409);
    });

    it("edita, troca e remove a foto", async () => {
      addMilitar({ id: 1, imagePath: "/uploads/militares/old.jpg.encrypted" });
      expect((await form("PATCH", "/militares/1", { warName: "Souza" })).json()).toMatchObject({
        warName: "Souza",
        imagePath: "/uploads/militares/old.jpg.encrypted",
      });
      expect((await form("PATCH", "/militares/1", { warName: "Souza" }, JPEG)).json().imagePath).toContain("stubbed");
      expect(db.deletedImages).toEqual(["/uploads/militares/old.jpg.encrypted"]);
      expect((await form("PATCH", "/militares/1", { removeImage: "true" })).json().imagePath).toBeNull();
      expect((await form("PATCH", "/militares/99", { warName: "X" })).statusCode).toBe(404);
    });

    it("CPF pendente: completar com CPF novo, ou unificar com o militar que já tem o CPF", async () => {
      addMilitar({ id: 1, CPF: CPF_A });
      addMilitar({ id: 2, CPF: null, warName: "Pendente" });
      addVehicle({ id: 10, militarId: 2 });
      addMilitar({ id: 3, CPF: null });

      const merged = await form("PATCH", "/militares/2", { CPF: CPF_A });
      expect(merged.json()).toMatchObject({ id: 1, mergedInto: 1, vehicles: [{ id: 10 }] });
      expect(db.militares.has(2)).toBe(false);

      expect((await form("PATCH", "/militares/3", { CPF: CPF_B })).json()).toMatchObject({ id: 3, CPF: CPF_B });
      // Quem já tem CPF não pode virar outro militar.
      expect((await form("PATCH", "/militares/3", { CPF: CPF_A })).statusCode).toBe(409);
    });

    it("inativar encerra a presença da pessoa, mas não a do carro", async () => {
      addMilitar({ id: 1 });
      addVehicle({ id: 10, militarId: 1 });
      const scan = (kind: string, id: number) =>
        call("POST", "/access/scan", { kind, id, mode: "Entrada", medium: "manual" }, "guarda");
      await scan("militar", 1);
      await scan("vehicle", 10);

      expect((await call("PUT", "/militares/1/active", { active: false })).json().active).toBe(false);
      expect((await call("GET", "/access/inside/militares")).json()).toEqual([]);
      expect((await call("GET", "/access/inside/vehicles")).json()).toHaveLength(1);
      expect([...db.entries.values()][0]).toMatchObject({ closeReason: "SAIDA_NAO_REGISTRADA", closedBy: "s2" });
    });
  });

  describe("permissionários", () => {
    const body = { completeName: "Maria Souza", CPF: CPF_B, local: "Cantina" };

    it("cadastra com veículo, como o militar", async () => {
      const response = await form("POST", "/permissionarios", { ...body, ...car });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ CPF: CPF_B, vehicles: [{ licensePlate: "ABC1D23" }] });
    });

    it("rejeita CPF de militar ativo", async () => {
      addMilitar({ CPF: CPF_B });
      expect((await form("POST", "/permissionarios", body)).statusCode).toBe(409);
    });

    it("rejeita trocar para o CPF de outro permissionário", async () => {
      addPermissionario({ id: 1, CPF: CPF_A });
      addPermissionario({ id: 2, CPF: CPF_B });
      expect((await form("PATCH", "/permissionarios/2", { CPF: CPF_A })).statusCode).toBe(409);
    });
  });

  describe("veículos", () => {
    const body = { licensePlate: "abc-1d23", carModel: "Gol", color: "Prata" };

    it("exige dono cadastrado e ativo", async () => {
      addMilitar({ id: 1 });
      addMilitar({ id: 3, CPF: null, active: false });
      expect((await call("POST", "/vehicles", body)).statusCode).toBe(400);
      for (const [ownerId, status] of [[99, 404], [3, 400], [1, 201], [1, 409]]) {
        const response = await call("POST", "/vehicles", { ...body, ownerType: "militar", ownerId });
        expect(response.statusCode).toBe(status);
      }
      expect((await call("GET", "/vehiclebyplate/abc1d23")).json()).toMatchObject({
        licensePlate: "ABC1D23",
        owner: { type: "militar", id: 1, name: "3º Sgt Silva" },
      });
    });

    it("escritas são só da S2 e não há mais exclusão", async () => {
      addVehicle({ id: 1 });
      expect((await call("POST", "/vehicles", body, "guarda")).statusCode).toBe(403);
      expect((await call("PATCH", "/vehicles/1", { color: "Azul" }, "guarda")).statusCode).toBe(403);
      expect((await call("PUT", "/vehicles/1/owner", {}, "guarda")).statusCode).toBe(403);
      expect((await call("PUT", "/vehicles/1/active", {}, "guarda")).statusCode).toBe(403);
      expect((await call("DELETE", "/vehicles/1")).statusCode).toBe(404);
    });

    it("vincula, transfere entre tipos e guarda o histórico", async () => {
      addMilitar({ id: 1 });
      addPermissionario({ id: 2 });
      addVehicle({ id: 10 });

      const setOwner = (ownerType: string, ownerId: number) =>
        call("PUT", "/vehicles/10/owner", { ownerType, ownerId });
      expect((await setOwner("militar", 1)).json().owner.name).toBe("3º Sgt Silva");
      expect((await setOwner("militar", 1)).statusCode).toBe(409);
      expect((await setOwner("permissionario", 2)).json().owner).toMatchObject({ type: "permissionario", id: 2 });

      expect(db.vehicles.get(10)).toMatchObject({ militarId: null, permissionarioId: 2 });
      expect((await call("GET", "/vehicles/10")).json().ownerChanges).toMatchObject([
        { previousOwner: null, newOwner: "3º Sgt Silva", changedBy: "s2" },
        { previousOwner: "3º Sgt Silva", newOwner: "Maria Souza" },
      ]);
    });

    it("não deixa editar para a placa de outro veículo", async () => {
      addVehicle({ id: 1 });
      addVehicle({ id: 2, licensePlate: "ABC1D23" });
      expect((await call("PATCH", "/vehicles/1", { licensePlate: "abc1d23" })).statusCode).toBe(409);
      expect((await call("PATCH", "/vehicles/1", { color: "Azul" })).json().color).toBe("Azul");
      expect((await call("PUT", "/vehicles/1/active", { active: false })).json().active).toBe(false);
    });
  });

  describe("importação CSV", () => {
    const upload = async (entity: string, text: string | Buffer) => {
      const response = await form("POST", `/${entity}/import-csv`, {}, csvFile(text));
      return { status: response.statusCode, body: response.json(), results: response.json().results };
    };

    it("militares: importa, conta duplicados e erros por linha", async () => {
      const { results } = await upload(
        "militares",
        [
          "Nome;Nome de Guerra;PG;CPF;CNH;Esquadrão;Seção;Telefone",
          `João da Silva;Silva;3º Sgt;${CPF_A};;1º Esqd;S2;`,
          `João da Silva;Silva;3º Sgt;${CPF_A};;;;`,
          `Ana Lima;Lima;Cap;123;;;;`,
          `Ana Lima;Lima;Cap;${CPF_B};;;;`,
        ].join("\r\n")
      );
      expect(results).toMatchObject({ total: 4, sucessos: 2, duplicados: 1, falhas: 1 });
      expect(results.erros.map((e: { linha: number }) => e.linha)).toEqual([3, 4]);
      expect([...db.militares.values()].map((m) => m.pg)).toEqual(["3º Sgt", "Cap"]);
    });

    it("aceita CSV do Excel em Windows-1252", async () => {
      const text = Buffer.from(`NOME;NOME DE GUERRA;PG;CPF;SE\xc7\xc3O\r\nJo\xe3o;Jo\xe3o;1\xba Ten;${CPF_A};S2`, "latin1");
      expect((await upload("militares", text)).results).toMatchObject({ sucessos: 1 });
      expect([...db.militares.values()][0]).toMatchObject({ completeName: "João", pg: "1º Ten", section: "S2" });
    });

    it("permissionários: importa", async () => {
      const { results } = await upload("permissionarios", `NOME,CPF,LOCAL\nMaria Souza,${CPF_B},Cantina`);
      expect(results).toMatchObject({ total: 1, sucessos: 1 });
      expect([...db.permissionarios.values()][0]).toMatchObject({ CPF: CPF_B, local: "Cantina" });
    });

    it("veículos: CPF_DONO opcional vincula militar ou permissionário", async () => {
      const m = addMilitar({ CPF: CPF_A });
      const p = addPermissionario({ CPF: CPF_B });
      const { results } = await upload(
        "vehicles",
        [
          "PLACA;MODELO;COR;CPF_DONO",
          "AAA1A11;Gol;Prata;529.982.247-25",
          `BBB2B22;Uno;Preto;${CPF_B}`,
          "CCC3C33;Onix;Azul;",
          "DDD4D44;Onix;Azul;39053344705",
          "EEE5E55;Onix;Azul;123",
          "AAA1A11;Gol;Prata;",
        ].join("\n")
      );
      expect(results).toMatchObject({ total: 6, sucessos: 4, falhas: 1, duplicados: 1 });
      expect(results.avisos).toHaveLength(2);
      expect(results.avisos[1].erro).toContain("CPF_DONO não encontrado");
      expect([...db.vehicles.values()]).toMatchObject([
        { licensePlate: "AAA1A11", militarId: m.id },
        { licensePlate: "BBB2B22", permissionarioId: p.id },
        { licensePlate: "CCC3C33", militarId: null, permissionarioId: null },
        { licensePlate: "DDD4D44", militarId: null },
      ]);
    });

    it("recusa a planilha antiga inteira e arquivo sem coluna obrigatória", async () => {
      const old = await upload("vehicles", "NOME;POSTO;MODELO;PLACA;COR;CPF\nJoão;Cb Silva;Gol;AAA1A11;Prata;");
      expect(old.status).toBe(400);
      expect(old.body.message).toContain("NOME, POSTO, CPF");
      const missing = await upload("vehicles", "PLACA;MODELO\nAAA1A11;Gol");
      expect(missing.status).toBe(400);
      expect(missing.body.message).toContain("COR");
      expect(db.vehicles.size).toBe(0);
    });

    const download = async (entity: string) => (await call("GET", `/${entity}/export-csv`)).body;

    it("exporta com ID e máscara; reenviar sem mudar nada não altera", async () => {
      addMilitar({ id: 7, CPF: null, pg: null, phoneNumber: "61999998888", company: "1/2" });
      addPermissionario({ id: 8, phoneNumber: "+55 61 3333" });
      addVehicle({ id: 9, militarId: 7, licensePlate: "MAR2024" });

      const response = await call("GET", "/militares/export-csv");
      expect(response.headers["content-type"]).toContain("text/csv");
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toBe(
        "\uFEFFID;NOME;NOME_DE_GUERRA;PG;CPF;ESQUADRAO;SECAO;TELEFONE;SITUACAO\r\n" +
          "7;João da Silva;Silva;;;'1/2;S2;(61) 99999-8888;Ativo\r\n"
      );
      expect(await download("permissionarios")).toContain("8;Maria Souza;111.444.777-35;Cantina;'+55 61 3333;Ativo");
      expect(await download("vehicles")).toContain("9;'MAR2024;Onix;Preto;;Silva;Ativo");

      const before = JSON.stringify([[...db.militares], [...db.permissionarios], [...db.vehicles]]);
      for (const entity of ["militares", "permissionarios", "vehicles"]) {
        const { results } = await upload(entity, await download(entity));
        expect(results).toMatchObject({ total: 1, semAlteracao: 1, atualizados: 0, falhas: 0, erros: [] });
      }
      expect(JSON.stringify([[...db.militares], [...db.permissionarios], [...db.vehicles]])).toBe(before);
    });

    it("linha com ID completa o CPF (mesmo sem o zero que o Excel tira) e mantém célula vazia", async () => {
      addMilitar({ id: 1, CPF: null, warName: "Silva", phoneNumber: "6133334444" });
      const { results } = await upload(
        "militares",
        "ID;NOME;NOME_DE_GUERRA;PG;CPF;ESQUADRAO;SECAO;TELEFONE;SITUACAO\r\n1;João da Silva;Silva;2º Sgt;1234567890;;;;Ativo"
      );
      expect(results).toMatchObject({ atualizados: 1, sucessos: 0, erros: [] });
      expect(results.alteracoes).toMatchObject([{ linha: 2, erro: "PG, CPF" }]);
      expect(db.militares.get(1)).toMatchObject({ CPF: "01234567890", pg: "2º Sgt", section: "S2", phoneNumber: "6133334444" });
    });

    it("linha com ID e linha nova no mesmo arquivo; erros não param o resto", async () => {
      addPermissionario({ id: 1, CPF: CPF_B });
      const { results } = await upload(
        "permissionarios",
        [
          "ID;NOME;CPF;LOCAL;CNH",
          `1;Maria de Souza;${CPF_B};Cantina;`,
          `;Ana Lima;${CPF_A};Barbearia;123`,
          "99;Fulano;;;",
          "abc;Fulano;;;",
          "1;Maria;;;",
        ].join("\n")
      );
      expect(results).toMatchObject({ total: 5, sucessos: 1, atualizados: 1, falhas: 2, duplicados: 1 });
      expect(db.permissionarios.get(1)).toMatchObject({ completeName: "Maria de Souza", CPF: CPF_B });
    });

    it("recusa ID de outro registro, CPF já usado e valor inválido, sem gravar", async () => {
      addMilitar({ id: 1, CPF: CPF_A });
      addMilitar({ id: 2, CPF: null, completeName: "Ana Lima", warName: "Lima" });
      addMilitar({ id: 3, CPF: null, completeName: "Rui Sá", warName: "Sá" });
      const { results } = await upload(
        "militares",
        [
          "ID;NOME;NOME_DE_GUERRA;PG;CPF",
          `1;Outra Pessoa;Outra;Cap;${CPF_B}`,
          `2;Ana Lima;Lima;Cap;${CPF_A}`,
          "3;Rui Sá;Sá;Cap;123",
        ].join("\n")
      );
      expect(results).toMatchObject({ atualizados: 0, falhas: 3 });
      expect(results.erros[0].erro).toContain("outro registro");
      expect(results.erros[1].erro).toContain("unificar");
      expect(db.militares.size).toBe(3);
      expect(db.militares.get(1)).toMatchObject({ completeName: "João da Silva", CPF: CPF_A });
      expect(db.militares.get(3)).toMatchObject({ pg: "3º Sgt", CPF: null });
    });

    it("veículos: com ID corrige placa e troca o dono pelo CPF_DONO, com histórico", async () => {
      addMilitar({ id: 1, CPF: CPF_A });
      addPermissionario({ id: 2, CPF: CPF_B });
      addVehicle({ id: 10, militarId: 1 });
      addVehicle({ id: 11, licensePlate: "AAA1A11" });
      const { results } = await upload(
        "vehicles",
        [
          "ID;PLACA;MODELO;COR;CPF_DONO;NOME_DONO;SITUACAO",
          `10;XYZ2B35;Onix;Preto;${CPF_B};;`,
          "11;AAA1A11;Gol;Azul;39053344705;;",
        ].join("\n")
      );
      expect(results).toMatchObject({ atualizados: 1, falhas: 1 });
      expect(db.vehicles.get(10)).toMatchObject({ licensePlate: "XYZ2B35", militarId: null, permissionarioId: 2 });
      expect(db.ownerChanges).toMatchObject([{ vehicleId: 10, changedBy: "s2", newOwner: "Maria Souza" }]);
      // Dono não encontrado: a linha não entra pela metade.
      expect(db.vehicles.get(11)).toMatchObject({ carModel: "Onix", color: "Preto" });
    });

    it("só S2", async () => {
      for (const entity of ["militares", "permissionarios", "vehicles"]) {
        expect((await call("GET", `/${entity}/export-csv`, undefined, "guarda")).statusCode).toBe(403);
        expect((await call("GET", `/${entity}/export-csv`, undefined, null)).statusCode).toBe(401);
        const response = await form("POST", `/${entity}/import-csv`, {}, csvFile("x"), "guarda");
        expect(response.statusCode).toBe(403);
      }
    });
  });
});
