-- AlterTable
ALTER TABLE "Teacher" ADD COLUMN "photoUrl" TEXT;

-- CreateEnum
CREATE TYPE "TeacherDocumentType" AS ENUM ('TEACHER_PHOTO', 'CNIC', 'QUALIFICATION_CERTIFICATE', 'OTHER');

-- CreateTable
CREATE TABLE "TeacherDocument" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "type" "TeacherDocumentType" NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" INTEGER,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeacherDocument_teacherId_type_idx" ON "TeacherDocument"("teacherId", "type");

-- AddForeignKey
ALTER TABLE "TeacherDocument" ADD CONSTRAINT "TeacherDocument_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
