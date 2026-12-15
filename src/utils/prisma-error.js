const ApiError = require("./ApiError");

/** Single-field unique → user-facing message (+ optional form field for details.fieldErrors). */
const UNIQUE_FIELD_MESSAGES = {
  username: { message: "Username is already taken", field: "username" },
  code: { message: "This code is already in use", field: "code" },
  name: { message: "This name is already in use", field: "name" },
  nameEn: { message: "This name is already in use", field: "nameEn" },
  registrationNumber: {
    message: "Registration number is already in use",
    field: "registrationNumber"
  },
  bFormNumber: { message: "B-Form number is already in use", field: "bFormNumber" },
  // UI collects B-Form/CNIC in one field (`bFormNumber`); highlight that input.
  cnicNumber: { message: "CNIC / B-Form number is already in use", field: "bFormNumber" },
  admissionNumber: {
    message: "Admission number is already in use",
    field: "admission.admissionNumber"
  },
  employeeNumber: { message: "Employee number is already in use", field: "employeeNumber" },
  applicationNumber: {
    message: "Application number is already in use",
    field: "applicationNumber"
  },
  clientMutationId: { message: "This change was already synced", field: null }
};

/** Composite unique targets (sorted join key) → message. */
const UNIQUE_COMPOSITE_MESSAGES = {
  "academicYearId,departmentId,nameEn":
    "A class with this name already exists for this department and academic year",
  "date,teacherId": "Attendance already exists for this teacher on this date",
  "departmentId,teacherId": "Teacher is already linked to this department",
  "classId,date,sessionType": "An attendance session already exists for this class and date",
  "attendanceSessionId,studentId": "Attendance is already recorded for this student in this session",
  "classId,studentId": "This student is already linked to this class",
  "academicYear,classId,studentId":
    "A record already exists for this student, class, and academic year",
  "key,userId": "This setting already exists"
};

function normalizeUniqueTargets(target) {
  if (!target) return [];
  if (Array.isArray(target)) {
    return target.map((part) => String(part).trim()).filter(Boolean);
  }
  return String(target)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function uniqueConflictFromTargets(targets) {
  if (targets.length === 1) {
    const field = targets[0];
    const mapped = UNIQUE_FIELD_MESSAGES[field];
    if (mapped) {
      const details = mapped.field
        ? { fieldErrors: { [mapped.field]: [mapped.message] } }
        : undefined;
      return new ApiError(409, mapped.message, details);
    }
    return new ApiError(409, `A record with this ${field} already exists`);
  }

  if (targets.length > 1) {
    const key = [...targets].sort().join(",");
    const message =
      UNIQUE_COMPOSITE_MESSAGES[key] ||
      "A record with these values already exists";
    return new ApiError(409, message);
  }

  return new ApiError(409, "A record with these values already exists");
}

/**
 * Turns known Prisma client errors into operational ApiErrors so the client
 * gets a clear message instead of "Internal server error".
 */
function mapPrismaError(error) {
  if (!error || error.isOperational) return error;

  if (error.code === "P2002") {
    return uniqueConflictFromTargets(normalizeUniqueTargets(error.meta?.target));
  }

  if (error.code === "P2003") {
    return new ApiError(422, "A related record does not exist or cannot be linked");
  }

  if (error.code === "P2025") {
    return new ApiError(404, "Record not found");
  }

  return error;
}

module.exports = {
  mapPrismaError,
  UNIQUE_FIELD_MESSAGES,
  UNIQUE_COMPOSITE_MESSAGES
};
