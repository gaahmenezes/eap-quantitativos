-- Endereço do InfoCustos da organização (botão "Abrir no InfoCustos") e versão para bloqueio otimista.
-- AlterTable
ALTER TABLE "organization" ADD COLUMN     "infocustosUrl" VARCHAR(300),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "organization" ADD CONSTRAINT organization_infocustos_url CHECK ("infocustosUrl" IS NULL OR "infocustosUrl" ~ '^(https://|http://(localhost|127\.0\.0\.1)[:/])');
