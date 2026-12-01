import { describe, expect, it } from "vitest";

import {
  cpfDigits,
  longText,
  personName,
  phoneText,
  shortText,
} from "../../lib/text-rules.js";
import { createMilitarSchema } from "../../schemas/militar-schema.js";
import { createPermissionarioSchema } from "../../schemas/permissionario-schema.js";
import { createPessoaNaoAutorizadaSchema } from "../../schemas/pessoa-nao-autorizada-schema.js";

describe("text rules", () => {
  describe("personName", () => {
    const name = personName("Nome", 150);

    it.each(["João da Conceição", "Maria D'Ávila", "Ana-Lúcia S. Gonçalves"])(
      "accepts %s",
      (value) => {
        expect(name.safeParse(value).success).toBe(true);
      }
    );

    it.each(["João <b>", "Maria; DROP", "Ana{1}", "Pedro$", "José2"])(
      "rejects %s",
      (value) => {
        expect(name.safeParse(value).success).toBe(false);
      }
    );
  });

  describe("shortText", () => {
    const text = shortText("Campo", 50);

    it.each(["3º Sgt Silva", "2ª Seção", "Gol 1.0/G5 (prata)", "S&M", ""])(
      "accepts %s",
      (value) => {
        expect(text.safeParse(value).success).toBe(true);
      }
    );

    it.each(["<script>", "a|b", "a\\b", "`cmd`", "a{b}", "a;b"])("rejects %s", (value) => {
      expect(text.safeParse(value).success).toBe(false);
    });
  });

  it("longText allows sentence punctuation but not markup", () => {
    const text = longText("Obs", 500);
    expect(text.safeParse('Visto em 10/01: "atenção"! 100% ok?').success).toBe(true);
    expect(text.safeParse("<img src=x>").success).toBe(false);
  });

  it("phoneText accepts masked numbers only", () => {
    const phone = phoneText("Telefone", 30);
    expect(phone.safeParse("(61) 99999-0000").success).toBe(true);
    expect(phone.safeParse("ramal abc").success).toBe(false);
  });

  describe("cpfDigits", () => {
    it("accepts masked or raw CPF and returns digits", () => {
      expect(cpfDigits.parse("529.982.247-25")).toBe("52998224725");
      expect(cpfDigits.parse("52998224725")).toBe("52998224725");
    });

    it.each([
      ["letters", "529.982.247-2A", "CPF deve conter apenas números"],
      ["short", "529.982.247", "CPF deve ter 11 dígitos"],
      ["wrong check digit", "529.982.247-26", "CPF inválido"],
      ["empty", "", "CPF obrigatório"],
    ])("rejects %s", (_label, value, message) => {
      const result = cpfDigits.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.message)).toContain(message);
      }
    });
  });
});

describe("schemas using text rules", () => {
  const militar = {
    completeName: "João D'Ávila Conceição",
    warName: "Ávila",
    pg: "3º Sgt",
    CPF: "529.982.247-25",
  };

  it("militar stores CPF as digits", () => {
    expect(createMilitarSchema.parse(militar)).toMatchObject({
      CPF: "52998224725",
    });
  });

  it.each([
    ["completeName", "João <script>"],
    ["warName", "Ávila;"],
    ["CPF", "abc"],
  ])("militar rejects invalid %s", (field, value) => {
    expect(createMilitarSchema.safeParse({ ...militar, [field]: value }).success).toBe(false);
  });

  it("permissionario rejects an invalid optional plate", () => {
    const result = createPermissionarioSchema.safeParse({
      completeName: "Maria Souza",
      CPF: "529.982.247-25",
      vehiclePlate: "XX",
      vehicleModel: "Gol",
      vehicleColor: "Prata",
    });
    expect(result.success).toBe(false);
  });

  it("pessoa nao autorizada rejects markup in observacao", () => {
    const result = createPessoaNaoAutorizadaSchema.safeParse({
      nome: "Fulano de Tal",
      CPF: "529.982.247-25",
      observacao: "<b>perigoso</b>",
    });
    expect(result.success).toBe(false);
  });
});
