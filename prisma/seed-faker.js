// Popula um banco de TESTE com poucos dados fictícios (cerca de 4 por tipo).
//
//   npx tsx prisma/seed-faker.js                 só acrescenta (exige banco sem cadastros)
//   CONFIRMA_APAGAR=<nome do banco> npx tsx prisma/seed-faker.js --reset
//
// --reset apaga cadastros, entradas, veículos e agendamentos antes de popular.
// Mantém os usuários e as seções de destino. Nunca rode em homolog/produção:
// por isso o nome do banco precisa ser digitado em CONFIRMA_APAGAR.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PrismaClient } from "@prisma/client";
import { faker } from "@faker-js/faker/locale/pt_BR";
import bcrypt from "bcrypt";
import { encryptImage } from "../src/helpers/imageEncryption.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const prisma = new PrismaClient();

const HOUR = 3600 * 1000;
const now = new Date();
const hoursAgo = (hours) => new Date(now.getTime() - hours * HOUR);
const pick = (list) => faker.helpers.arrayElement(list);
const chance = (probability) => Math.random() < probability;

// Mesmas cores do formulário.
const COLORS = ["Branco", "Preto", "Prata", "Cinza", "Vermelho", "Azul", "Verde", "Bege", "Marrom"];
const MODELS = ["Gol", "Civic", "Corolla", "HB20", "Onix", "Uno", "Palio", "Fox", "Kicks", "Creta", "Compass", "Renegade", "Argo", "Polo", "Hilux", "S10"];
const PGS = ["Sd EV", "Sd EP", "Cb", "3º Sgt", "2º Sgt", "1º Sgt", "S Ten", "2º Ten", "1º Ten", "Cap", "Maj"];
const SQUADRONS = ["1º Esqd", "2º Esqd", "Esqd C Ap"];
const SECTIONS = ["RP", "SFPC", "Cmt", "SCmt", "Estande", "Adj Cmdo", "SecInfor", "SecJur", "S1", "S2", "S3", "S4", "Pelotões", "SubCias", "Outros"];
const LOCATIONS = ["Cantina", "Manutenção", "Limpeza", "Barbearia", "Jardinagem", "Rancho", "Almoxarifado"];

const used = new Set();
function unique(generate) {
  let value;
  do value = generate();
  while (used.has(value));
  used.add(value);
  return value;
}

const cpf = () =>
  unique(() => {
    const digits = faker.string.numeric({ length: 9, allowLeadingZeros: true }).split("").map(Number);
    for (let i = 0; i < 2; i++) {
      const sum = digits.reduce((acc, digit, index) => acc + digit * (digits.length + 1 - index), 0);
      const rest = sum % 11;
      digits.push(rest < 2 ? 0 : 11 - rest);
    }
    return digits.join("");
  });

// Sem hífen e em maiúsculas, como o sistema grava.
const plate = () =>
  unique(() => {
    const letters = faker.string.alpha({ length: 3, casing: "upper" });
    return chance(0.5)
      ? letters + faker.string.numeric(4)
      : letters + faker.string.numeric(1) + faker.string.alpha({ length: 1, casing: "upper" }) + faker.string.numeric(2);
  });

const cnh = () => faker.string.numeric(11);
const phone = () => `(${faker.string.numeric({ length: 2, allowLeadingZeros: false })}) 9${faker.string.numeric(4)}-${faker.string.numeric(4)}`;
const fullName = () => `${faker.person.firstName()} ${faker.person.lastName()} ${faker.person.lastName()}`;
const car = (extra = {}) => ({ licensePlate: plate(), carModel: pick(MODELS), color: pick(COLORS), ...extra });

async function reset() {
  const [{ name }] = await prisma.$queryRaw`SELECT current_database()::text AS name`;
  if (process.env.NODE_ENV === "production" || process.env.CONFIRMA_APAGAR !== name) {
    throw new Error(`Nada foi apagado. Para limpar este banco, defina CONFIRMA_APAGAR=${name}`);
  }
  await prisma.$transaction([
    prisma.vehicleOwnerChange.deleteMany(),
    prisma.vehicleMovement.deleteMany(),
    prisma.entry.deleteMany(),
    prisma.vehicles.deleteMany(),
    prisma.militar.deleteMany(),
    prisma.permissionario.deleteMany(),
    prisma.pessoaNaoAutorizada.deleteMany(),
    // Módulos removidos do sistema.
    prisma.mission.deleteMany(),
    prisma.driver.deleteMany(),
    prisma.viatura.deleteMany(),
  ]);
  console.log(`Banco "${name}" limpo (usuários e destinos mantidos).`);
}

async function seedUsers() {
  for (const role of ["S2", "Guarda", "Scmt", "SFPC"]) {
    const login = role.toLowerCase();
    if (await prisma.user.findUnique({ where: { login } })) continue;
    await prisma.user.create({ data: { login, role, password: await bcrypt.hash("teste123", 10) } });
  }
}

async function seedDestinations() {
  if ((await prisma.destination.count()) > 0) return;
  await prisma.destination.createMany({
    data: SECTIONS.map((name, index) => ({ name, displayOrder: index + 1, isDefault: true })),
  });
}

// Copia a foto padrão, criptografada, para a pasta de cada tipo.
function photo(folder, prefix) {
  const source = path.join(__dirname, "person.png");
  if (!fs.existsSync(source)) return null;
  const dir = path.join(__dirname, "../uploads", folder);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${prefix}_seed.png`;
  fs.copyFileSync(source, path.join(dir, file));
  encryptImage(path.join(dir, file));
  return `/uploads/${folder}/${file}.encrypted`;
}

// Grava a linha do tempo em Entry (pessoa) ou VehicleMovement (veículo).
async function record(table, base, sessions) {
  for (const session of sessions) {
    const exited = Boolean(session.exit);
    const entry = await table.create({ data: { ...base, type: "Entrada", time: session.entry, exited } });
    if (exited) await table.create({ data: { ...base, type: "Saída", time: session.exit, closesId: entry.id } });
  }
}

const label = (m) => [m.pg, m.warName].filter(Boolean).join(" ");

const recordMilitar = (m, sessions) =>
  record(
    prisma.entry,
    {
      isVisitor: false, isPermissionario: false, name: label(m), idNumber: m.CPF ?? "", licensePlate: "", carModel: "", color: "",
      target: m.section ?? "", contactPerson: "", phoneNumber: m.phoneNumber ?? "", imagePath: m.imagePath, militarId: m.id,
      medium: "qr", registeredBy: "guarda",
    },
    sessions
  );

const recordPermissionario = (p, sessions) =>
  record(
    prisma.entry,
    {
      isVisitor: false, isPermissionario: true, name: p.completeName, idNumber: p.CPF, licensePlate: "", carModel: "", color: "",
      target: p.local ?? "", contactPerson: "", phoneNumber: p.phoneNumber ?? "", imagePath: p.imagePath, permissionarioId: p.id,
      medium: "qr", registeredBy: "guarda",
    },
    sessions
  );

const recordVehicle = (v, ownerType, ownerName, sessions) =>
  record(
    prisma.vehicleMovement,
    {
      medium: "qr", vehicleId: v.id, licensePlate: v.licensePlate, carModel: v.carModel, color: v.color, ownerType, ownerName,
      registeredBy: "guarda",
    },
    sessions
  );

const withVehicles = { include: { vehicles: true } };

const militarData = (extra = {}) => {
  const name = fullName();
  return {
    completeName: name, warName: name.split(" ")[1], pg: pick(PGS), CPF: cpf(), driverLicense: cnh(), company: pick(SQUADRONS),
    section: pick(SECTIONS), phoneNumber: phone(), ...extra,
  };
};

const permissionarioData = (extra = {}) => ({
  completeName: fullName(), CPF: cpf(), local: pick(LOCATIONS), driverLicense: cnh(), phoneNumber: phone(), ...extra,
});

// Cadastros com dados fixos, para repetir os testes com os mesmos QR.
async function seedFixtures(militarPhoto, permissionarioPhoto) {
  const fixed = { silva: "52998224725", souza: "11144477735", lima: "39053344705", rocha: "12345678909", pires: "98765432100" };
  Object.values(fixed).forEach((value) => used.add(value));
  ["SLV1A11", "SZA2B22", "LMA3C33", "SEM0D00", "VEL1234", "INA5E55", "NAU6F66", "CNH7G77"].forEach((value) => used.add(value));

  // Carro dentro, dono fora.
  const silva = await prisma.militar.create({
    data: militarData({
      completeName: "João da Silva", warName: "Silva", pg: "3º Sgt", CPF: fixed.silva, imagePath: militarPhoto,
      vehicles: { create: car({ licensePlate: "SLV1A11" }) },
    }),
    ...withVehicles,
  });
  await recordMilitar(silva, [{ entry: hoursAgo(5), exit: hoursAgo(1) }]);
  await recordVehicle(silva.vehicles[0], "militar", label(silva), [{ entry: hoursAgo(5), exit: null }]);

  // Permissionário e carro dentro.
  const souza = await prisma.permissionario.create({
    data: permissionarioData({
      completeName: "Maria Souza", CPF: fixed.souza, local: "Cantina", imagePath: permissionarioPhoto,
      vehicles: { create: car({ licensePlate: "SZA2B22" }) },
    }),
    ...withVehicles,
  });
  await recordPermissionario(souza, [{ entry: hoursAgo(3), exit: null }]);
  await recordVehicle(souza.vehicles[0], "permissionario", souza.completeName, [{ entry: hoursAgo(3), exit: null }]);

  // Militar sem carro, dentro há mais de 24h (destaque no painel).
  const lima = await prisma.militar.create({
    data: militarData({ completeName: "Ana Lima", warName: "Lima", pg: "1º Ten", CPF: fixed.lima, driverLicense: null }),
  });
  await recordMilitar(lima, [{ entry: hoursAgo(30), exit: null }]);

  // Militar inativo, com carro.
  await prisma.militar.create({
    data: militarData({
      completeName: "Pedro Rocha", warName: "Rocha", pg: "Cb", CPF: fixed.rocha, active: false,
      vehicles: { create: car({ licensePlate: "LMA3C33" }) },
    }),
  });

  // Permissionário que está na lista de Pessoas Não Autorizadas, com carro.
  await prisma.permissionario.create({
    data: permissionarioData({ completeName: "Carlos Pires", CPF: fixed.pires, vehicles: { create: car({ licensePlate: "NAU6F66" }) } }),
  });
  await prisma.pessoaNaoAutorizada.create({
    data: { nome: "Carlos Pires", CPF: fixed.pires, observacao: "Cadastro de teste: leitura deve ser bloqueada." },
  });

  // Pendências para a S2.
  await prisma.militar.create({
    data: militarData({ completeName: "Militar Pendente", warName: "Pendente", pg: null, CPF: null, driverLicense: null, vehicles: { create: car({ licensePlate: "CNH7G77" }) } }),
  });

  await prisma.vehicles.create({ data: car({ licensePlate: "SEM0D00" }) });
  await prisma.vehicles.create({ data: car({ licensePlate: "INA5E55", active: false, militarId: silva.id }) });
  // Cadastro antigo, para testar o aviso e o `migrate:militares`.
  await prisma.vehicles.create({
    data: car({
      licensePlate: "VEL1234", completeName: "Antonio Velho", tagName: "S Ten Velho", idNumber: cpf(), driverLicense: cnh(),
      company: "1º Esqd", section: "S4",
    }),
  });
}

async function main() {
  if (process.argv.includes("--reset")) await reset();
  else if ((await prisma.militar.count()) + (await prisma.vehicles.count()) + (await prisma.permissionario.count()) > 0) {
    throw new Error("O banco já tem cadastros. Use --reset num banco de teste.");
  }

  await seedUsers();
  await seedDestinations();
  const militarPhoto = photo("militares", "militar");
  const permissionarioPhoto = photo("permissionarios", "permissionario");
  const visitorPhoto = photo("visitors", "visitor");

  await seedFixtures(militarPhoto, permissionarioPhoto);

  // Os 4 militares vêm dos cadastros fixos. Permissionários: 2 fixos e mais 2,
  // um a pé dentro da OM e um com carro que já saiu.
  const pedestrian = await prisma.permissionario.create({ data: permissionarioData({ driverLicense: null }) });
  await recordPermissionario(pedestrian, [{ entry: hoursAgo(2), exit: null }]);

  const driver = await prisma.permissionario.create({
    data: permissionarioData({ imagePath: permissionarioPhoto, vehicles: { create: car() } }),
    ...withVehicles,
  });
  await recordPermissionario(driver, [{ entry: hoursAgo(26), exit: hoursAgo(20) }]);
  await recordVehicle(driver.vehicles[0], "permissionario", driver.completeName, [{ entry: hoursAgo(26), exit: hoursAgo(20) }]);

  // Com o Carlos Pires dos cadastros fixos, são 4 não autorizados.
  for (let i = 0; i < 3; i++) {
    await prisma.pessoaNaoAutorizada.create({
      data: { nome: fullName(), CPF: cpf(), observacao: "Registro fictício de teste." },
    });
  }

  // Visitantes: de carro dentro, a pé dentro, já saiu, e um que veio duas vezes
  // (autopreenchimento por CPF).
  const ON_FOOT = { licensePlate: "", carModel: "", color: "" };
  const visitors = [
    { vehicle: car(), sessions: [{ entry: hoursAgo(1), exit: null }] },
    { vehicle: ON_FOOT, sessions: [{ entry: hoursAgo(2), exit: null }] },
    { vehicle: car(), sessions: [{ entry: hoursAgo(6), exit: hoursAgo(4) }] },
    { vehicle: car(), sessions: [{ entry: hoursAgo(50), exit: hoursAgo(48) }, { entry: hoursAgo(8), exit: hoursAgo(7) }] },
  ];
  for (const { vehicle, sessions } of visitors) {
    await record(
      prisma.entry,
      {
        isVisitor: true, isPermissionario: false, name: fullName(), idNumber: cpf(), ...vehicle, target: pick(SECTIONS),
        contactPerson: fullName(), phoneNumber: phone(), imagePath: visitorPhoto,
      },
      sessions
    );
  }

  // Agendamentos: vencido, hoje (daqui a 1 hora), amanhã a pé e em 3 dias.
  for (const [hours, vehicle] of [[-26, car()], [1, car()], [24, ON_FOOT], [72, car()]]) {
    await prisma.entry.create({
      data: {
        type: "Entrada", isVisitor: true, isPermissionario: false, isScheduled: true,
        scheduledDate: new Date(now.getTime() + hours * HOUR), name: fullName(), idNumber: cpf(), ...vehicle,
        target: pick(SECTIONS), contactPerson: fullName(), phoneNumber: phone(), time: now,
      },
    });
  }

  const count = async (model, where) => prisma[model].count({ where });
  const inside = { type: "Entrada", exited: false, isScheduled: false };
  console.log("\nSeed concluído:");
  console.log(`  Militares: ${await count("militar")} (dentro: ${await count("entry", { ...inside, militarId: { not: null } })})`);
  console.log(`  Permissionários: ${await count("permissionario")} (dentro: ${await count("entry", { ...inside, permissionarioId: { not: null } })})`);
  console.log(`  Veículos: ${await count("vehicles")} (dentro: ${await count("vehicleMovement", { type: "Entrada", exited: false })})`);
  console.log(`  Não autorizados: ${await count("pessoaNaoAutorizada")}`);
  console.log(`  Visitantes dentro: ${await count("entry", { ...inside, isVisitor: true })}`);
  console.log(`  Agendamentos: ${await count("entry", { isScheduled: true })}`);
  console.log(`  Registros: ${await count("entry")} de pessoas, ${await count("vehicleMovement")} de veículos`);
  console.log("\nUsuários novos: s2, guarda, scmt, sfpc (senha teste123). Os que já existiam não foram alterados.");
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
