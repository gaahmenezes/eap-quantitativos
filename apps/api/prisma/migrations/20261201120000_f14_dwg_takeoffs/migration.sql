-- F14.2 — Levantamentos do DWG (ADR-027): itens medidos no DWG Quant e as medições que eles geram.
-- AlterEnum
ALTER TYPE "MeasurementMethod" ADD VALUE 'DWG';

-- AlterTable
ALTER TABLE "measurement" ADD COLUMN     "takeoffId" UUID,
ADD COLUMN     "takeoffKey" VARCHAR(64);

-- CreateTable
CREATE TABLE "dwg_takeoff" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "fileName" VARCHAR(200) NOT NULL,
    "drawingFile" VARCHAR(200),
    "fingerprint" VARCHAR(128),
    "drawingUnit" VARCHAR(4) NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "launchedHash" CHAR(64),
    "launchedAt" TIMESTAMPTZ(3),
    "archivedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dwg_takeoff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dwg_takeoff_projectId_archivedAt_idx" ON "dwg_takeoff"("projectId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "dwg_takeoff_id_projectId_key" ON "dwg_takeoff"("id", "projectId");

-- CreateIndex
CREATE INDEX "measurement_takeoffId_idx" ON "measurement"("takeoffId");

-- AddForeignKey
ALTER TABLE "measurement" ADD CONSTRAINT "measurement_takeoffId_projectId_fkey" FOREIGN KEY ("takeoffId", "projectId") REFERENCES "dwg_takeoff"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dwg_takeoff" ADD CONSTRAINT "dwg_takeoff_projectId_organizationId_fkey" FOREIGN KEY ("projectId", "organizationId") REFERENCES "project"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Unidade do desenho conhecida; lançado = impressão digital + data juntas.
ALTER TABLE "dwg_takeoff" ADD CONSTRAINT dwg_takeoff_unit CHECK ("drawingUnit" IN ('m', 'cm', 'mm'));
ALTER TABLE "dwg_takeoff" ADD CONSTRAINT dwg_takeoff_launch CHECK (("launchedAt" IS NULL) = ("launchedHash" IS NULL));

-- Levantamentos não são apagados (arquivamento).
CREATE OR REPLACE FUNCTION dwg_takeoff_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'levantamentos do DWG não são apagados; use arquivamento' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER dwg_takeoff_keep BEFORE DELETE ON "dwg_takeoff" FOR EACH ROW EXECUTE FUNCTION dwg_takeoff_no_delete();

-- Uma origem por medição (ficha, quadro ou levantamento do DWG); a origem nunca muda; uma medição ativa por item.
ALTER TABLE "measurement" ADD CONSTRAINT measurement_takeoff_origin CHECK (("takeoffId" IS NULL) = ("takeoffKey" IS NULL));
ALTER TABLE "measurement" DROP CONSTRAINT measurement_single_origin;
ALTER TABLE "measurement" ADD CONSTRAINT measurement_single_origin CHECK (num_nonnulls("sheetId", "scheduleId", "takeoffId") <= 1);
CREATE OR REPLACE FUNCTION measurement_takeoff_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."takeoffId" IS DISTINCT FROM OLD."takeoffId" OR NEW."takeoffKey" IS DISTINCT FROM OLD."takeoffKey" THEN
    RAISE EXCEPTION 'o levantamento de origem de uma medição não muda' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER measurement_takeoff_identity BEFORE UPDATE ON "measurement" FOR EACH ROW EXECUTE FUNCTION measurement_takeoff_guard();
CREATE UNIQUE INDEX measurement_takeoff_key_active ON "measurement"("takeoffId", "takeoffKey") WHERE "takeoffId" IS NOT NULL AND "archivedAt" IS NULL;
