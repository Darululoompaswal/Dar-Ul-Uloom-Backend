const prisma = require("../../config/prisma");
const ApiError = require("../../utils/ApiError");
const { uniqueConstraintIncludes } = require("../../utils/numbered-value");
const { recordSyncDeletion } = require("../../utils/sync-deletion");

const classSelect = {
  id: true,
  departmentId: true,
  academicYearId: true,
  nameEn: true,
  nameUr: true,
  code: true,
  capacity: true,
  classType: true,
  isActive: true,
  department: { select: { id: true, code: true, nameEn: true, nameUr: true } },
  academicYear: { select: { id: true, name: true, isCurrent: true } }
};

function list({ departmentId, academicYearId, includeInactive }) {
  return prisma.class.findMany({
    where: {
      deletedAt: null,
      ...(includeInactive ? {} : { isActive: true }),
      ...(departmentId ? { departmentId } : {}),
      ...(academicYearId ? { academicYearId } : {})
    },
    orderBy: [{ department: { nameEn: "asc" } }, { nameEn: "asc" }],
    select: classSelect
  });
}

function classPayload(data, departmentId, academicYearId) {
  return {
    departmentId,
    academicYearId,
    nameEn: data.nameEn,
    nameUr: data.nameUr ?? null,
    code: data.code ?? null,
    capacity: data.capacity ?? null,
    classType: data.classType ?? null,
    isActive: data.isActive ?? true
  };
}

/** Soft-deleted rows still occupy @@unique([departmentId, academicYearId, nameEn]). */
async function reviveSoftDeletedClass(data, departmentId, academicYearId) {
  const ghost = await prisma.class.findFirst({
    where: {
      departmentId,
      academicYearId,
      nameEn: data.nameEn,
      deletedAt: { not: null }
    },
    select: { id: true }
  });
  if (!ghost) return null;

  return prisma.class.update({
    where: { id: ghost.id },
    data: {
      ...classPayload(data, departmentId, academicYearId),
      deletedAt: null
    },
    select: classSelect
  });
}

async function create(data) {
  const { id, departmentId, academicYearId } = data;

  const [department, academicYear] = await Promise.all([
    prisma.department.findUnique({ where: { id: departmentId } }),
    prisma.academicYear.findUnique({ where: { id: academicYearId } })
  ]);

  if (!department) throw new ApiError(404, "Department not found");
  if (!academicYear) throw new ApiError(404, "Academic year not found");

  const revived = await reviveSoftDeletedClass(data, departmentId, academicYearId);
  if (revived) return revived;

  try {
    return await prisma.class.create({
      data: {
        ...(id ? { id } : {}),
        ...classPayload(data, departmentId, academicYearId)
      },
      select: classSelect
    });
  } catch (error) {
    if (
      uniqueConstraintIncludes(error, "nameEn") ||
      (error?.code === "P2002" &&
        Array.isArray(error.meta?.target) &&
        error.meta.target.includes("nameEn"))
    ) {
      const recovered = await reviveSoftDeletedClass(data, departmentId, academicYearId);
      if (recovered) return recovered;
    }
    throw error;
  }
}

async function update(id, data) {
  const existing = await prisma.class.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, "Class not found");

  return prisma.class.update({
    where: { id },
    data: {
      ...(data.nameEn !== undefined ? { nameEn: data.nameEn } : {}),
      ...(data.nameUr !== undefined ? { nameUr: data.nameUr } : {}),
      ...(data.code !== undefined ? { code: data.code } : {}),
      ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
      ...(data.classType !== undefined ? { classType: data.classType } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {})
    },
    select: classSelect
  });
}

async function remove(id) {
  const existing = await prisma.class.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new ApiError(404, "Class not found");

  const activeAdmissions = await prisma.studentAdmission.count({
    where: {
      classId: id,
      status: "ACTIVE",
      student: { deletedAt: null }
    }
  });
  if (activeAdmissions > 0) {
    throw new ApiError(409, "Cannot delete a class with active student admissions");
  }

  const activeEnrollments = await prisma.studentEnrollment.count({
    where: { classId: id, status: "ACTIVE", student: { deletedAt: null } }
  });
  if (activeEnrollments > 0) {
    throw new ApiError(409, "Cannot delete a class with active student enrollments");
  }

  const snapshot = {
    classNameEn: existing.nameEn,
    classNameUr: existing.nameUr ?? null,
    classCode: existing.code ?? null
  };
  const now = new Date();

  // Hard-delete class, but keep student history rows with name snapshots.
  await prisma.$transaction(async (tx) => {
    await tx.studentAdmission.updateMany({
      where: { classId: id },
      data: { ...snapshot, classId: null }
    });

    await tx.studentEnrollment.updateMany({
      where: { classId: id, status: "ACTIVE" },
      data: {
        ...snapshot,
        classId: null,
        status: "TRANSFERRED",
        endDate: now
      }
    });
    await tx.studentEnrollment.updateMany({
      where: { classId: id },
      data: { ...snapshot, classId: null }
    });

    // Lectures / attendance / timetable cascade via FK; results keep denormalized className.
    await tx.class.delete({ where: { id } });
    await recordSyncDeletion("class", id, tx);
  });

  return { id };
}

/** Hard-delete soft-deleted class ghosts after snapshotting student history. */
async function purgeSoftDeletedClasses() {
  const ghosts = await prisma.class.findMany({ where: { deletedAt: { not: null } } });
  if (!ghosts.length) return 0;

  for (const existing of ghosts) {
    const snapshot = {
      classNameEn: existing.nameEn.replace(/__deleted__\d+$/, "") || existing.nameEn,
      classNameUr: existing.nameUr ?? null,
      classCode: existing.code ?? null
    };
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.studentAdmission.updateMany({
        where: { classId: existing.id },
        data: { ...snapshot, classId: null }
      });
      await tx.studentEnrollment.updateMany({
        where: { classId: existing.id },
        data: {
          ...snapshot,
          classId: null,
          status: "TRANSFERRED",
          endDate: now
        }
      });
      await tx.class.delete({ where: { id: existing.id } });
      await recordSyncDeletion("class", existing.id, tx);
    });
  }
  return ghosts.length;
}

async function listStudents(classId) {
  const existing = await prisma.class.findFirst({ where: { id: classId, deletedAt: null } });
  if (!existing) throw new ApiError(404, "Class not found");

  const [enrollments, admissions] = await Promise.all([
    prisma.studentEnrollment.findMany({
      where: { classId, status: "ACTIVE" },
      include: {
        student: {
          select: {
            id: true,
            fullNameEn: true,
            fullNameUr: true,
            fatherNameEn: true,
            fatherNameUr: true,
            registrationNumber: true
          }
        }
      },
      orderBy: { enrollmentDate: "desc" }
    }),
    prisma.studentAdmission.findMany({
      where: { classId, status: "ACTIVE" },
      include: {
        student: {
          select: {
            id: true,
            fullNameEn: true,
            fullNameUr: true,
            fatherNameEn: true,
            fatherNameUr: true,
            registrationNumber: true
          }
        }
      }
    })
  ]);

  const byStudent = new Map();

  for (const entry of enrollments) {
    const student = entry.student;
    if (!student) continue;
    byStudent.set(student.id, {
      id: entry.id,
      classId,
      academicYearId: entry.academicYearId,
      studentId: student.id,
      fullName: student.fullNameEn || student.fullNameUr || student.registrationNumber || student.id,
      fatherName: student.fatherNameEn || student.fatherNameUr || "",
      registrationNumber: student.registrationNumber ?? null,
      enrolledAt: entry.enrollmentDate.toISOString()
    });
  }

  for (const entry of admissions) {
    const student = entry.student;
    if (!student || byStudent.has(student.id)) continue;
    byStudent.set(student.id, {
      id: entry.id,
      classId,
      academicYearId: entry.academicYearId,
      studentId: student.id,
      fullName: student.fullNameEn || student.fullNameUr || student.registrationNumber || student.id,
      fatherName: student.fatherNameEn || student.fatherNameUr || "",
      registrationNumber: student.registrationNumber ?? null,
      enrolledAt: entry.admissionDate?.toISOString?.() ?? entry.createdAt.toISOString()
    });
  }

  return [...byStudent.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

module.exports = { list, create, update, remove, listStudents, purgeSoftDeletedClasses };
