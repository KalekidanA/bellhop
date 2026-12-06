ALTER TABLE "Widget" ALTER COLUMN "botName" SET DEFAULT 'Ostel';
UPDATE "Widget" SET "botName" = 'Ostel' WHERE "botName" = 'Bellhop';
