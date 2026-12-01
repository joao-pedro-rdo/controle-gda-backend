-- A CNH deixou de ser usada no sistema. Apaga os números já gravados.
-- (A tabela "Driver", do módulo antigo de missões, não é alterada.)
ALTER TABLE "Militar" DROP COLUMN IF EXISTS "driverLicense";
ALTER TABLE "Permissionario" DROP COLUMN IF EXISTS "driverLicense";
ALTER TABLE "Vehicles" DROP COLUMN IF EXISTS "driverLicense";
