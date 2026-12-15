-- Class history snapshots + nullable enrollment classId
ALTER TABLE "StudentAdmission" ADD COLUMN IF NOT EXISTS "classNameEn" TEXT;
ALTER TABLE "StudentAdmission" ADD COLUMN IF NOT EXISTS "classNameUr" TEXT;
ALTER TABLE "StudentAdmission" ADD COLUMN IF NOT EXISTS "classCode" TEXT;

ALTER TABLE "StudentEnrollment" ADD COLUMN IF NOT EXISTS "classNameEn" TEXT;
ALTER TABLE "StudentEnrollment" ADD COLUMN IF NOT EXISTS "classNameUr" TEXT;
ALTER TABLE "StudentEnrollment" ADD COLUMN IF NOT EXISTS "classCode" TEXT;
ALTER TABLE "StudentEnrollment" ALTER COLUMN "classId" DROP NOT NULL;

-- Soft-delete retention columns (finance 4w / results 2w)
ALTER TABLE "SalaryRecord" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "FeeRecord" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "KhataEntry" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "SupplyExpense" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "finance_sponsors" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "ExamResult" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "BoardExam" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "BoardRegistration" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "PrizeAward" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "HifzAnnualResult" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SalaryRecord_deletedAt_idx" ON "SalaryRecord"("deletedAt");
CREATE INDEX IF NOT EXISTS "FeeRecord_deletedAt_idx" ON "FeeRecord"("deletedAt");
CREATE INDEX IF NOT EXISTS "KhataEntry_deletedAt_idx" ON "KhataEntry"("deletedAt");
CREATE INDEX IF NOT EXISTS "SupplyExpense_deletedAt_idx" ON "SupplyExpense"("deletedAt");
CREATE INDEX IF NOT EXISTS "finance_sponsors_deletedAt_idx" ON "finance_sponsors"("deletedAt");
CREATE INDEX IF NOT EXISTS "ExamResult_deletedAt_idx" ON "ExamResult"("deletedAt");
CREATE INDEX IF NOT EXISTS "BoardExam_deletedAt_idx" ON "BoardExam"("deletedAt");
CREATE INDEX IF NOT EXISTS "BoardRegistration_deletedAt_idx" ON "BoardRegistration"("deletedAt");
CREATE INDEX IF NOT EXISTS "PrizeAward_deletedAt_idx" ON "PrizeAward"("deletedAt");
CREATE INDEX IF NOT EXISTS "HifzAnnualResult_deletedAt_idx" ON "HifzAnnualResult"("deletedAt");

-- FK: allow hard-delete of Class while keeping enrollment/admission history (snapshots + SetNull)
ALTER TABLE "StudentEnrollment" DROP CONSTRAINT IF EXISTS "StudentEnrollment_classId_fkey";
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_classId_fkey"
  FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StudentEnrollment" DROP CONSTRAINT IF EXISTS "StudentEnrollment_studentId_fkey";
ALTER TABLE "StudentEnrollment" ADD CONSTRAINT "StudentEnrollment_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AttendanceSession" DROP CONSTRAINT IF EXISTS "AttendanceSession_classId_fkey";
ALTER TABLE "AttendanceSession" ADD CONSTRAINT "AttendanceSession_classId_fkey"
  FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AttendanceRecord" DROP CONSTRAINT IF EXISTS "AttendanceRecord_studentId_fkey";
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TimetableEntry" DROP CONSTRAINT IF EXISTS "TimetableEntry_classId_fkey";
ALTER TABLE "TimetableEntry" ADD CONSTRAINT "TimetableEntry_classId_fkey"
  FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TimetableEntry" DROP CONSTRAINT IF EXISTS "TimetableEntry_teacherId_fkey";
ALTER TABLE "TimetableEntry" ADD CONSTRAINT "TimetableEntry_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StudentPrize" DROP CONSTRAINT IF EXISTS "StudentPrize_studentId_fkey";
ALTER TABLE "StudentPrize" ADD CONSTRAINT "StudentPrize_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Sponsorship" DROP CONSTRAINT IF EXISTS "Sponsorship_studentId_fkey";
ALTER TABLE "Sponsorship" ADD CONSTRAINT "Sponsorship_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BoardApplication" DROP CONSTRAINT IF EXISTS "BoardApplication_studentId_fkey";
ALTER TABLE "BoardApplication" ADD CONSTRAINT "BoardApplication_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Visit" DROP CONSTRAINT IF EXISTS "Visit_teacherId_fkey";
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "SyncDeletion" (
  "id" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SyncDeletion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SyncDeletion_entityType_entityId_key"
  ON "SyncDeletion"("entityType", "entityId");
CREATE INDEX IF NOT EXISTS "SyncDeletion_deletedAt_idx" ON "SyncDeletion"("deletedAt");
CREATE INDEX IF NOT EXISTS "SyncDeletion_entityType_deletedAt_idx"
  ON "SyncDeletion"("entityType", "deletedAt");
