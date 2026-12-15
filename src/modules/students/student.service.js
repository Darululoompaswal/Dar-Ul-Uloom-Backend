const prisma = require("../../config/prisma");
const ApiError = require("../../utils/ApiError");
const { getPagination } = require("../../utils/pagination");
const {
  nextNumberedValue,
  uniqueConstraintIncludes
} = require("../../utils/numbered-value");
const { removeLocalUpload, removeLocalUploads } = require("../../utils/upload-cleanup");
const { recordSyncDeletion } = require("../../utils/sync-deletion");

const REGISTRATION_RETRY_LIMIT = 25;

async function classHistorySnapshot(txOrPrisma, classId) {
  if (!classId) {
    return { classNameEn: null, classNameUr: null, classCode: null };
  }
  const row = await txOrPrisma.class.findUnique({
    where: { id: classId },
    select: { nameEn: true, nameUr: true, code: true }
  });
  if (!row) return { classNameEn: null, classNameUr: null, classCode: null };
  return {
    classNameEn: row.nameEn,
    classNameUr: row.nameUr ?? null,
    classCode: row.code ?? null
  };
}

function splitStudentPayload(data) {
  const { guardians, admission, documents, statusReason, statusEffectiveDate, ...student } = data;
  return { student, guardians, admission, documents, statusReason, statusEffectiveDate };
}

function cloneCreatePayload(data) {
  return {
    ...data,
    guardians: Array.isArray(data.guardians) ? data.guardians.map((entry) => ({ ...entry })) : data.guardians,
    documents: Array.isArray(data.documents) ? data.documents.map((entry) => ({ ...entry })) : data.documents,
    admission: data.admission ? { ...data.admission } : data.admission
  };
}

function bumpRegistrationFields(payload) {
  const current = payload.registrationNumber;
  const next = nextNumberedValue(current);
  if (!next) return null;

  const nextPayload = { ...payload, registrationNumber: next };
  if (!payload.admission) return nextPayload;

  const admission = { ...payload.admission };
  const currentText = String(current ?? "").trim();
  if (
    admission.registrationNumber == null ||
    String(admission.registrationNumber).trim() === "" ||
    String(admission.registrationNumber).trim() === currentText
  ) {
    admission.registrationNumber = next;
  }
  if (admission.admissionNumber != null && String(admission.admissionNumber).trim() === currentText) {
    admission.admissionNumber = next;
  }
  nextPayload.admission = admission;
  return nextPayload;
}

async function createOnce(data) {
  const { student, guardians = [], admission, documents = [] } = splitStudentPayload(data);

  return prisma.$transaction(async (tx) => {
    const created = await tx.student.create({ data: student });

    await tx.studentStatusHistory.create({
      data: {
        studentId: created.id,
        status: created.status,
        effectiveDate: admission?.admissionDate ?? new Date(),
        reason: "Initial status"
      }
    });

    if (guardians.length) {
      await tx.guardian.createMany({
        data: guardians.map((guardian) => ({
          ...guardian,
          studentId: created.id
        }))
      });
    }

    const admissionSnapshot = await classHistorySnapshot(tx, admission?.classId);
    await tx.studentAdmission.create({
      data: {
        ...admission,
        ...admissionSnapshot,
        studentId: created.id
      }
    });

    if (admission?.classId) {
      await tx.studentEnrollment.create({
        data: {
          studentId: created.id,
          classId: admission.classId,
          departmentId: admission.departmentId,
          academicYearId: admission.academicYearId,
          enrollmentDate: admission.admissionDate ?? new Date(),
          startDate: admission.admissionDate ?? new Date(),
          status: "ACTIVE",
          ...admissionSnapshot
        }
      });
    }

    if (documents.length) {
      await tx.studentDocument.createMany({
        data: documents.map((document) => ({
          ...document,
          studentId: created.id
        }))
      });
    }

    return tx.student.findUnique({
      where: { id: created.id },
      include: {
        guardians: true,
        admissions: {
          include: {
            department: true,
            class: true,
            academicYear: true
          }
        },
        documents: true,
        enrollments: {
          include: { department: true, class: true, academicYear: true },
          orderBy: [{ startDate: "desc" }, { createdAt: "desc" }]
        },
        statusHistory: { orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }] }
      }
    });
  });
}

async function create(data) {
  let payload = cloneCreatePayload(data);

  for (let attempt = 0; attempt < REGISTRATION_RETRY_LIMIT; attempt++) {
    try {
      return await createOnce(payload);
    } catch (error) {
      if (uniqueConstraintIncludes(error, "registrationNumber")) {
        const bumped = bumpRegistrationFields(payload);
        if (!bumped) {
          throw new ApiError(409, "Registration number is already in use");
        }
        payload = bumped;
        continue;
      }

      if (uniqueConstraintIncludes(error, "admissionNumber") && payload.admission?.admissionNumber) {
        const nextAdmissionNumber = nextNumberedValue(payload.admission.admissionNumber);
        if (!nextAdmissionNumber) {
          throw new ApiError(409, "Admission number is already in use");
        }
        payload = {
          ...payload,
          admission: { ...payload.admission, admissionNumber: nextAdmissionNumber }
        };
        continue;
      }

      throw error;
    }
  }

  throw new ApiError(
    409,
    "Registration number is already in use and could not be auto-incremented"
  );
}

async function list(query) {
  const { page, limit, skip } = getPagination(query);
  const search = query.search?.trim();
  const status = query.status?.trim();
  const departmentId = query.departmentId?.trim();
  const classId = query.classId?.trim();
  const academicYearId = query.academicYearId?.trim();
  const admissionStatus = query.admissionStatus?.trim();
  const unassignedClass = query.unassignedClass === "true";

  const where = { deletedAt: null };

  if (search) {
    where.OR = [
      { registrationNumber: { contains: search, mode: "insensitive" } },
      { fullNameEn: { contains: search, mode: "insensitive" } },
      { fullNameUr: { contains: search } },
      { fatherNameEn: { contains: search, mode: "insensitive" } },
      { fatherNameUr: { contains: search } },
      { admissions: { some: { admissionNumber: { contains: search, mode: "insensitive" } } } }
    ];
  }

  if (status) {
    where.status = status;
  }

  if (departmentId || classId || academicYearId || admissionStatus || unassignedClass) {
    where.admissions = {
      some: {
        ...(admissionStatus ? { status: admissionStatus } : { status: "ACTIVE" }),
        ...(departmentId ? { departmentId } : {}),
        ...(classId ? { classId } : {}),
        ...(academicYearId ? { academicYearId } : {}),
        ...(unassignedClass ? { classId: null } : {})
      }
    };
  }

  const [data, total] = await Promise.all([
    prisma.student.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        admissions: {
          where: { status: "ACTIVE" },
          include: { department: true, class: true, academicYear: true }
        }
      }
    }),
    prisma.student.count({ where })
  ]);

  return { data, total, page, limit };
}

async function getById(id) {
  const student = await prisma.student.findFirst({
    where: { id, deletedAt: null },
    include: {
      guardians: true,
      admissions: {
        include: {
          department: true,
          class: true,
          academicYear: true
        },
        orderBy: { createdAt: "desc" }
      },
      documents: true,
      enrollments: {
        include: {
          department: true,
          class: true,
          academicYear: true
        },
        orderBy: [{ startDate: "desc" }, { createdAt: "desc" }]
      },
      statusHistory: { orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }] }
    }
  });

  if (!student) throw new ApiError(404, "Student not found");
  return student;
}

async function update(id, data) {
  const existing = await getById(id);
  const { student, guardians, documents, statusReason, statusEffectiveDate } = splitStudentPayload(data);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.student.update({
      where: { id },
      data: { ...student, version: { increment: 1 } }
    });

    const nextStatus = student.status;
    if (nextStatus && nextStatus !== existing.status) {
      await tx.studentStatusHistory.create({
        data: {
          studentId: id,
          status: nextStatus,
          effectiveDate: statusEffectiveDate ?? new Date(),
          reason: statusReason ?? null
        }
      });
    }

    if (guardians) {
      await tx.guardian.deleteMany({ where: { studentId: id } });
      if (guardians.length) {
        await tx.guardian.createMany({
          data: guardians.map((guardian) => ({ ...guardian, studentId: id }))
        });
      }
    }

    if (documents) {
      await tx.studentDocument.deleteMany({ where: { studentId: id } });
      if (documents.length) {
        await tx.studentDocument.createMany({
          data: documents.map((document) => ({ ...document, studentId: id }))
        });
      }
    }

    return tx.student.findUnique({
      where: { id: updated.id },
      include: {
        guardians: true,
        admissions: {
          include: { department: true, class: true, academicYear: true }
        },
        documents: true,
        statusHistory: { orderBy: { effectiveDate: "desc" } }
      }
    });
  });
}

async function remove(id) {
  const existing = await prisma.student.findFirst({
    where: { id, deletedAt: null },
    include: { documents: { select: { fileUrl: true } } }
  });

  if (!existing) throw new ApiError(404, "Student not found");

  const fileUrls = [
    existing.photoUrl,
    ...existing.documents.map((doc) => doc.fileUrl)
  ];

  // Hard delete — cascade docs/guardians/admissions/enrollments via Prisma/DB FKs.
  // Denormalized results (exam/board/hifz) keep name snapshots and are not FK-bound.
  await prisma.$transaction(async (tx) => {
    await tx.student.delete({ where: { id } });
    await recordSyncDeletion("student", id, tx);
  });
  await removeLocalUploads(fileUrls);

  return { id: existing.id };
}

/** Permanently remove soft-deleted student ghosts (and their upload files). */
async function purgeSoftDeletedStudents() {
  const ghosts = await prisma.student.findMany({
    where: { deletedAt: { not: null } },
    include: { documents: { select: { fileUrl: true } } }
  });
  if (!ghosts.length) return 0;

  const fileUrls = ghosts.flatMap((row) => [
    row.photoUrl,
    ...row.documents.map((doc) => doc.fileUrl)
  ]);
  await prisma.$transaction(async (tx) => {
    for (const row of ghosts) {
      await tx.student.delete({ where: { id: row.id } });
      await recordSyncDeletion("student", row.id, tx);
    }
  });
  await removeLocalUploads(fileUrls);
  return ghosts.length;
}

async function syncActiveEnrollment(tx, student, admission, classId, dates = {}) {
  const activeEnrollment = student.enrollments.find((entry) => entry.status === "ACTIVE");
  const previousEndDate = dates.previousEndDate ?? new Date();
  const startDate = dates.startDate ?? new Date();

  if (!classId) {
    if (activeEnrollment) {
      await tx.studentEnrollment.update({
        where: { id: activeEnrollment.id },
        data: { status: "TRANSFERRED", endDate: previousEndDate }
      });
    }
    return;
  }

  if (activeEnrollment) {
    const samePlacement =
      activeEnrollment.classId === classId &&
      activeEnrollment.departmentId === admission.departmentId &&
      activeEnrollment.academicYearId === admission.academicYearId;

    if (samePlacement) return;

    // Close the previous enrollment so class moves stay in history.
    await tx.studentEnrollment.update({
      where: { id: activeEnrollment.id },
      data: { status: "TRANSFERRED", endDate: previousEndDate }
    });
  }

  const snapshot = await classHistorySnapshot(tx, classId);
  await tx.studentEnrollment.create({
    data: {
      studentId: student.id,
      classId,
      departmentId: admission.departmentId,
      academicYearId: admission.academicYearId,
      enrollmentDate: startDate,
      startDate,
      status: "ACTIVE",
      ...snapshot
    }
  });
}

async function updateAdmissionPlacement(studentId, data) {
  const student = await getById(studentId);
  const activeAdmission =
    student.admissions.find((entry) => entry.status === "ACTIVE") ?? student.admissions[0];

  if (!activeAdmission) {
    throw new ApiError(400, "Student has no admission record");
  }

  const departmentId = data.departmentId ?? activeAdmission.departmentId;
  const academicYearId = data.academicYearId ?? activeAdmission.academicYearId;
  const classId = data.classId !== undefined ? data.classId : activeAdmission.classId;
  const enrollmentDates = {
    previousEndDate: data.previousEndDate,
    startDate: data.startDate
  };

  const [department, academicYear] = await Promise.all([
    prisma.department.findUnique({ where: { id: departmentId } }),
    prisma.academicYear.findUnique({ where: { id: academicYearId } })
  ]);

  if (!department) throw new ApiError(404, "Department not found");
  if (!academicYear) throw new ApiError(404, "Academic year not found");

  if (classId) {
    const targetClass = await prisma.class.findUnique({ where: { id: classId } });
    if (!targetClass) throw new ApiError(404, "Class not found");
    if (targetClass.departmentId !== departmentId) {
      throw new ApiError(400, "Class does not belong to the selected department");
    }
    if (targetClass.academicYearId !== academicYearId) {
      throw new ApiError(400, "Class does not belong to the selected academic year");
    }
  }

  await prisma.$transaction(async (tx) => {
    const snapshot = await classHistorySnapshot(tx, classId ?? null);
    const admissionPatch = {
      departmentId,
      academicYearId,
      classId: classId ?? null,
      ...snapshot
    };
    if (data.admissionNumber !== undefined) admissionPatch.admissionNumber = data.admissionNumber;
    if (data.registrationNumber !== undefined) {
      admissionPatch.registrationNumber = data.registrationNumber;
    }
    if (data.admissionDate !== undefined) admissionPatch.admissionDate = data.admissionDate;
    if (data.previousInstitution !== undefined) {
      admissionPatch.previousInstitution = data.previousInstitution;
    }
    if (data.previousClass !== undefined) admissionPatch.previousClass = data.previousClass;
    if (data.previousEducationDetails !== undefined) {
      admissionPatch.previousEducationDetails = data.previousEducationDetails;
    }
    if (data.remarks !== undefined) admissionPatch.remarks = data.remarks;

    const updatedAdmission = await tx.studentAdmission.update({
      where: { id: activeAdmission.id },
      data: admissionPatch
    });

    // Keep the student-level reg no in sync when the admission one is the source of truth.
    if (
      data.registrationNumber !== undefined &&
      data.registrationNumber &&
      !student.registrationNumber
    ) {
      await tx.student.update({
        where: { id: studentId },
        data: { registrationNumber: data.registrationNumber, version: { increment: 1 } }
      });
    }

    student.admissions = student.admissions.map((entry) =>
      entry.id === updatedAdmission.id ? { ...entry, ...updatedAdmission } : entry
    );

    await syncActiveEnrollment(tx, student, updatedAdmission, classId ?? null, enrollmentDates);
  });

  return getById(studentId);
}

async function assignClass(studentId, { classId, previousEndDate, startDate }) {
  const student = await getById(studentId);
  const activeAdmission =
    student.admissions.find((entry) => entry.status === "ACTIVE") ?? student.admissions[0];

  if (!activeAdmission) {
    throw new ApiError(400, "Student has no admission record");
  }

  if (classId) {
    const targetClass = await prisma.class.findUnique({ where: { id: classId } });
    if (!targetClass) {
      throw new ApiError(404, "Class not found");
    }
  }

  await prisma.$transaction(async (tx) => {
    const snapshot = await classHistorySnapshot(tx, classId ?? null);
    const updatedAdmission = await tx.studentAdmission.update({
      where: { id: activeAdmission.id },
      data: { classId: classId ?? null, ...snapshot }
    });

    await syncActiveEnrollment(tx, student, updatedAdmission, classId ?? null, {
      previousEndDate,
      startDate
    });
  });

  return getById(studentId);
}

module.exports = {
  create,
  list,
  getById,
  update,
  remove,
  assignClass,
  updateAdmissionPlacement,
  purgeSoftDeletedStudents,
  removeLocalUpload
};
