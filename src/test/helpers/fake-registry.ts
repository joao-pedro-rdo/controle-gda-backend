// Banco em memória para militares, permissionários, veículos e presença.
// Uso: vi.mock("../../repositories/x.js", async () => ({
//   prismaX: (await import("../helpers/fake-registry.js")).fakeX }));

import type { Entry, VehicleMovement } from "@prisma/client";

type Row = Record<string, any> & { id: number };

export const db = {
  militares: new Map<number, Row>(),
  permissionarios: new Map<number, Row>(),
  vehicles: new Map<number, Row>(),
  ownerChanges: [] as Row[],
  entries: new Map<number, Row>(),
  movements: new Map<number, Row>(),
  unauthorized: new Set<string>(),
  deletedImages: [] as string[],
  nextId: 1,
};

export function resetDb() {
  for (const table of [db.militares, db.permissionarios, db.vehicles, db.entries, db.movements]) table.clear();
  db.ownerChanges.length = 0;
  db.deletedImages.length = 0;
  db.unauthorized.clear();
  db.nextId = 1;
}

const values = (table: Map<number, Row>) => [...table.values()];

function insert(table: Map<number, Row>, data: Record<string, any>): Row {
  const row = { ...data, id: data.id ?? db.nextId++ } as Row;
  db.nextId = Math.max(db.nextId, row.id + 1);
  table.set(row.id, row);
  return row;
}

function patch(table: Map<number, Row>, id: number, data: Record<string, any>): Row {
  const row = table.get(id);
  if (!row) throw { code: "P2025" };
  // Como o Prisma: undefined não altera.
  for (const [key, value] of Object.entries(data)) if (value !== undefined) row[key] = value;
  return row;
}

export function addMilitar(data: Record<string, any> = {}) {
  return insert(db.militares, {
    completeName: "João da Silva",
    warName: "Silva",
    pg: "3º Sgt",
    CPF: "52998224725",
    driverLicense: "12345678901",
    company: null,
    section: "S2",
    phoneNumber: null,
    imagePath: null,
    active: true,
    ...data,
  });
}

export function addPermissionario(data: Record<string, any> = {}) {
  return insert(db.permissionarios, {
    completeName: "Maria Souza",
    CPF: "11144477735",
    local: "Cantina",
    driverLicense: "98765432109",
    phoneNumber: null,
    imagePath: null,
    active: true,
    ...data,
  });
}

export function addVehicle(data: Record<string, any> = {}) {
  return insert(db.vehicles, {
    licensePlate: "XYZ2B34",
    carModel: "Onix",
    color: "Preto",
    active: true,
    militarId: null,
    permissionarioId: null,
    completeName: null,
    tagName: null,
    driverLicense: null,
    idNumber: null,
    ...data,
  });
}

const withVehicles = (row: Row | undefined, column: string): any =>
  row ? { ...row, vehicles: values(db.vehicles).filter((v) => v[column] === row.id) } : null;

function personRepository(table: Map<number, Row>, column: "militarId" | "permissionarioId") {
  return {
    async findMany() {
      return values(table).map((row) => withVehicles(row, column));
    },
    async findById(id: number) {
      return withVehicles(table.get(id), column);
    },
    async findByCpf(cpf: string) {
      return withVehicles(values(table).find((row) => row.CPF === cpf), column);
    },
    async create(data: Record<string, any>, vehicle?: Record<string, any>) {
      const row = insert(table, { active: true, ...data });
      if (vehicle) addVehicle({ ...vehicle, [column]: row.id });
      return withVehicles(row, column);
    },
    async update(id: number, data: Record<string, any>) {
      return withVehicles(patch(table, id, data), column);
    },
  };
}

export const fakeMilitarRepository: any = {
  ...personRepository(db.militares, "militarId"),
  async merge(fromId: number, toId: number) {
    for (const row of [...values(db.vehicles), ...values(db.entries)]) {
      if (row.militarId === fromId) row.militarId = toId;
    }
    db.militares.delete(fromId);
  },
};

export const fakePermissionarioRepository: any = personRepository(db.permissionarios, "permissionarioId");

const withOwner = (row: Row | undefined): any =>
  row
    ? {
        ...row,
        militar: db.militares.get(row.militarId) ?? null,
        permissionario: db.permissionarios.get(row.permissionarioId) ?? null,
      }
    : null;

const ownerColumns = (owner: { type: string; id: number } | null) => ({
  militarId: owner?.type === "militar" ? owner.id : null,
  permissionarioId: owner?.type === "permissionario" ? owner.id : null,
});

export const fakeVehicleRepository: any = {
  async findMany() {
    return values(db.vehicles).map(withOwner);
  },
  async findById(id: number) {
    return withOwner(db.vehicles.get(id));
  },
  async findByPlate(plate: string) {
    return withOwner(values(db.vehicles).find((v) => v.licensePlate === plate));
  },
  async create(data: Record<string, any>, owner: any) {
    return withOwner(addVehicle({ ...data, ...ownerColumns(owner) }));
  },
  async update(id: number, data: Record<string, any>) {
    return withOwner(patch(db.vehicles, id, data));
  },
  async setOwner(id: number, owner: any, change: Record<string, any>) {
    db.ownerChanges.push({ id: db.nextId++, vehicleId: id, createdAt: new Date(), ...change });
    return withOwner(patch(db.vehicles, id, ownerColumns(owner)));
  },
  async ownerChanges(id: number) {
    return db.ownerChanges.filter((change) => change.vehicleId === id);
  },
};

const byLatest = (a: Row, b: Row) => b.time.getTime() - a.time.getTime() || b.id - a.id;

function ofPerson(person: { kind: string; id: number }) {
  const column = person.kind === "militar" ? "militarId" : "permissionarioId";
  return values(db.entries)
    .filter((e) => e[column] === person.id && !e.cancelledAt)
    .sort(byLatest);
}

function ofVehicle(vehicleId: number) {
  return values(db.movements)
    .filter((m) => m.vehicleId === vehicleId && !m.cancelledAt)
    .sort(byLatest);
}

const isOpen = (row: Row) => row.type === "Entrada" && !row.exited;

function recordRepository(table: Map<number, Row>) {
  return {
    async save(data: Record<string, any>, close: Record<string, any> | null) {
      const row = insert(table, { cancelledAt: null, exited: false, ...data });
      if (data.closesId) patch(table, data.closesId, { exited: true, ...(close ?? {}) });
      return { ...row } as any;
    },
    async get(id: number) {
      const row = table.get(id);
      return (row ? { ...row } : null) as any;
    },
    async close(id: number, close: Record<string, any>) {
      return patch(table, id, { exited: true, ...close }) as any;
    },
    async exit(openId: number, data: Record<string, any>) {
      const open = table.get(openId);
      if (!open || open.exited || open.cancelledAt) return null;
      patch(table, openId, { exited: true });
      return { ...insert(table, { cancelledAt: null, exited: false, ...data, closesId: openId }) } as any;
    },
    async cancel(record: Entry | VehicleMovement, by: string) {
      if (record.closesId) {
        patch(table, record.closesId, { exited: false, closeReason: null, closedAt: null, closedBy: null });
      }
      return patch(table, record.id, { cancelledAt: new Date(), cancelledBy: by, exited: true }) as any;
    },
  };
}

const entries = recordRepository(db.entries);
const movements = recordRepository(db.movements);

export const fakeAccessRepository: any = {
  isUnauthorized: async (cpf: string) => db.unauthorized.has(cpf),
  findOpenEntry: async (person: any) => ofPerson(person).find(isOpen) ?? null,
  findLastEntry: async (person: any) => ofPerson(person)[0] ?? null,
  saveEntry: entries.save,
  getEntry: entries.get,
  closeEntry: entries.close,
  exitEntry: entries.exit,
  cancelEntry: entries.cancel,
  findOpenMovement: async (id: number) => ofVehicle(id).find(isOpen) ?? null,
  findLastMovement: async (id: number) => ofVehicle(id)[0] ?? null,
  saveMovement: movements.save,
  getMovement: movements.get,
  exitMovement: movements.exit,
  cancelMovement: movements.cancel,
  listOpenMilitarEntries: async () => values(db.entries).filter((e) => e.militarId && isOpen(e) && !e.cancelledAt),
  listOpenMovements: async () => values(db.movements).filter((m) => isOpen(m) && !m.cancelledAt),
  listOpenVisitorCars: async () => values(db.entries).filter((e) => e.isVisitor && isOpen(e) && e.licensePlate),
  listMovements: async (from: Date, to: Date) =>
    values(db.movements).filter((m) => m.time >= from && m.time < to),
};

export const fakeImageStorage: any = {
  saveMilitarImage: async () => "/uploads/militares/stubbed.jpg.encrypted",
  savePermissionarioImage: async () => "/uploads/permissionarios/stubbed.jpg.encrypted",
  deleteImage: async (imagePath: string | null) => {
    if (imagePath) db.deletedImages.push(imagePath);
  },
};

export const fakeUserRepository: any = {
  async findById(id: number) {
    const roles: Record<number, string> = { 1: "S2", 2: "Guarda", 3: "Scmt", 4: "SFPC" };
    return roles[id] ? { id, login: roles[id].toLowerCase(), password: "x", role: roles[id] } : null;
  },
};

export function multipart(
  fields: Record<string, string>,
  file?: { fieldname: string; filename: string; contentType: string; data: Buffer }
) {
  const boundary = "----vitest-boundary";
  let head = "";
  for (const [key, value] of Object.entries(fields)) {
    head += `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
  }
  if (file) {
    head += `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`;
  }
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(head, "utf8"),
      file ? file.data : Buffer.alloc(0),
      Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
    ]) as never,
  };
}

export const csvFile = (text: string | Buffer) => ({
  fieldname: "file",
  filename: "dados.csv",
  contentType: "text/csv",
  data: Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8"),
});
