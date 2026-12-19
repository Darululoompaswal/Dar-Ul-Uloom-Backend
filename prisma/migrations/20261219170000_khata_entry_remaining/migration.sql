-- Store the holder balance still owed after each khata entry.
ALTER TABLE "KhataEntry" ADD COLUMN IF NOT EXISTS "pendingAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;
