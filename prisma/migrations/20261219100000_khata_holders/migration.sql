-- Holder profiles for khata ledgers. Existing KhataEntry rows are kept.
CREATE TABLE IF NOT EXISTS "KhataHolder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameUr" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "KhataHolder_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "KhataHolder_name_idx" ON "KhataHolder"("name");
CREATE INDEX IF NOT EXISTS "KhataHolder_deletedAt_idx" ON "KhataHolder"("deletedAt");

ALTER TABLE "KhataEntry" ADD COLUMN IF NOT EXISTS "holderId" TEXT;

-- One holder per distinct party name (case-insensitive). Entries stay intact.
INSERT INTO "KhataHolder" ("id", "name", "isActive", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, grouped.name, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
  SELECT MIN(TRIM("partyName")) AS name
  FROM "KhataEntry"
  WHERE TRIM("partyName") <> ''
  GROUP BY LOWER(TRIM("partyName"))
) grouped
WHERE NOT EXISTS (
  SELECT 1
  FROM "KhataHolder" existing
  WHERE LOWER(TRIM(existing."name")) = LOWER(grouped.name)
    AND existing."deletedAt" IS NULL
);

UPDATE "KhataEntry" AS entry
SET "holderId" = holder."id"
FROM "KhataHolder" AS holder
WHERE entry."holderId" IS NULL
  AND holder."deletedAt" IS NULL
  AND LOWER(TRIM(entry."partyName")) = LOWER(TRIM(holder."name"));

CREATE INDEX IF NOT EXISTS "KhataEntry_holderId_idx" ON "KhataEntry"("holderId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'KhataEntry_holderId_fkey'
  ) THEN
    ALTER TABLE "KhataEntry"
      ADD CONSTRAINT "KhataEntry_holderId_fkey"
      FOREIGN KEY ("holderId") REFERENCES "KhataHolder"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
