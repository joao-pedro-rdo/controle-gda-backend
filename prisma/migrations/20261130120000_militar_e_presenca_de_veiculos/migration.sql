-- AlterTable
ALTER TABLE "Vehicles" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "militarId" INTEGER,
ADD COLUMN     "permissionarioId" INTEGER,
ALTER COLUMN "completeName" DROP NOT NULL,
ALTER COLUMN "tagName" DROP NOT NULL,
ALTER COLUMN "driverLicense" DROP NOT NULL,
ALTER COLUMN "idNumber" DROP NOT NULL,
ALTER COLUMN "company" DROP NOT NULL,
ALTER COLUMN "section" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Permissionario" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "driverLicense" VARCHAR(30),
ADD COLUMN     "phoneNumber" VARCHAR(30);

-- AlterTable
ALTER TABLE "Entry" ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledBy" VARCHAR(100),
ADD COLUMN     "closeReason" VARCHAR(30),
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "closedBy" VARCHAR(100),
ADD COLUMN     "closesId" INTEGER,
ADD COLUMN     "medium" VARCHAR(10),
ADD COLUMN     "militarId" INTEGER,
ADD COLUMN     "permissionarioId" INTEGER,
ADD COLUMN     "registeredBy" VARCHAR(100);

-- CreateTable
CREATE TABLE "Militar" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completeName" VARCHAR(150) NOT NULL,
    "warName" VARCHAR(100) NOT NULL,
    "pg" VARCHAR(20),
    "CPF" VARCHAR(11),
    "driverLicense" VARCHAR(30),
    "company" VARCHAR(10),
    "section" VARCHAR(50),
    "phoneNumber" VARCHAR(30),
    "imagePath" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Militar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleMovement" (
    "id" SERIAL NOT NULL,
    "time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" VARCHAR(10) NOT NULL,
    "medium" VARCHAR(10) NOT NULL,
    "vehicleId" INTEGER,
    "licensePlate" VARCHAR(10) NOT NULL,
    "carModel" VARCHAR(50) NOT NULL,
    "color" VARCHAR(20) NOT NULL,
    "ownerType" VARCHAR(20),
    "ownerName" VARCHAR(250),
    "registeredBy" VARCHAR(100),
    "exited" BOOLEAN NOT NULL DEFAULT false,
    "closeReason" VARCHAR(30),
    "closedAt" TIMESTAMP(3),
    "closedBy" VARCHAR(100),
    "closesId" INTEGER,
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" VARCHAR(100),

    CONSTRAINT "VehicleMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleOwnerChange" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vehicleId" INTEGER NOT NULL,
    "previousOwner" VARCHAR(250),
    "newOwner" VARCHAR(250),
    "changedBy" VARCHAR(100) NOT NULL,

    CONSTRAINT "VehicleOwnerChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Militar_CPF_key" ON "Militar"("CPF");

-- CreateIndex
CREATE INDEX "VehicleMovement_vehicleId_time_idx" ON "VehicleMovement"("vehicleId", "time");

-- CreateIndex
CREATE INDEX "VehicleMovement_time_idx" ON "VehicleMovement"("time");

-- CreateIndex
CREATE INDEX "VehicleOwnerChange_vehicleId_idx" ON "VehicleOwnerChange"("vehicleId");

-- CreateIndex
CREATE INDEX "Vehicles_militarId_idx" ON "Vehicles"("militarId");

-- CreateIndex
CREATE INDEX "Vehicles_permissionarioId_idx" ON "Vehicles"("permissionarioId");

-- CreateIndex
CREATE INDEX "Vehicles_licensePlate_idx" ON "Vehicles"("licensePlate");

-- CreateIndex
CREATE INDEX "Entry_militarId_time_idx" ON "Entry"("militarId", "time");

-- CreateIndex
CREATE INDEX "Entry_permissionarioId_time_idx" ON "Entry"("permissionarioId", "time");

-- AddForeignKey
ALTER TABLE "Vehicles" ADD CONSTRAINT "Vehicles_militarId_fkey" FOREIGN KEY ("militarId") REFERENCES "Militar"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vehicles" ADD CONSTRAINT "Vehicles_permissionarioId_fkey" FOREIGN KEY ("permissionarioId") REFERENCES "Permissionario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleMovement" ADD CONSTRAINT "VehicleMovement_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleOwnerChange" ADD CONSTRAINT "VehicleOwnerChange_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_militarId_fkey" FOREIGN KEY ("militarId") REFERENCES "Militar"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_permissionarioId_fkey" FOREIGN KEY ("permissionarioId") REFERENCES "Permissionario"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Um veículo tem no máximo um dono: militar ou permissionário.
ALTER TABLE "Vehicles" ADD CONSTRAINT "Vehicles_um_dono" CHECK ("militarId" IS NULL OR "permissionarioId" IS NULL);
