const cron = require("node-cron");
const prisma = require("../config/prisma");
const logger = require("../config/logger");
const studentService = require("../modules/students/student.service");
const teacherService = require("../modules/teachers/teacher.service");
const classesService = require("../modules/classes/classes.service");

const RESULTS_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // 2 weeks
const FINANCE_RETENTION_MS = 28 * 24 * 60 * 60 * 1000; // 4 weeks

async function purgeSoftDeletedByAge(model, cutoff) {
  const result = await prisma[model].deleteMany({
    where: { deletedAt: { lt: cutoff, not: null } }
  });
  return result.count;
}

/** Hard-purge soft-deleted results (2w) and finance (4w); also wipe people/class ghosts once. */
async function runRetentionPurge() {
  const resultsCutoff = new Date(Date.now() - RESULTS_RETENTION_MS);
  const financeCutoff = new Date(Date.now() - FINANCE_RETENTION_MS);

  const studentGhosts = await studentService.purgeSoftDeletedStudents();
  const teacherGhosts = await teacherService.purgeSoftDeletedTeachers();
  const classGhosts = await classesService.purgeSoftDeletedClasses();

  const resultsPurged = {
    examResult: await purgeSoftDeletedByAge("examResult", resultsCutoff),
    boardExam: await purgeSoftDeletedByAge("boardExam", resultsCutoff),
    boardRegistration: await purgeSoftDeletedByAge("boardRegistration", resultsCutoff),
    prizeAward: await purgeSoftDeletedByAge("prizeAward", resultsCutoff),
    hifzAnnualResult: await purgeSoftDeletedByAge("hifzAnnualResult", resultsCutoff)
  };

  const financePurged = {
    cashTransaction: await purgeSoftDeletedByAge("cashTransaction", financeCutoff),
    salaryRecord: await purgeSoftDeletedByAge("salaryRecord", financeCutoff),
    feeRecord: await purgeSoftDeletedByAge("feeRecord", financeCutoff),
    khataEntry: await purgeSoftDeletedByAge("khataEntry", financeCutoff),
    khataHolder: await purgeSoftDeletedByAge("khataHolder", financeCutoff),
    supplyExpense: await purgeSoftDeletedByAge("supplyExpense", financeCutoff),
    financeSponsor: await purgeSoftDeletedByAge("financeSponsor", financeCutoff)
  };

  // Drop old sync tombstones after finance retention (enough for offline clients to catch up).
  const tombstoneCutoff = financeCutoff;
  const tombstones = await prisma.syncDeletion.deleteMany({
    where: { deletedAt: { lt: tombstoneCutoff } }
  });

  logger.info("retention.purge", {
    studentGhosts,
    teacherGhosts,
    classGhosts,
    resultsPurged,
    financePurged,
    syncTombstonesPurged: tombstones.count,
    resultsCutoff: resultsCutoff.toISOString(),
    financeCutoff: financeCutoff.toISOString()
  });

  return {
    studentGhosts,
    teacherGhosts,
    classGhosts,
    resultsPurged,
    financePurged,
    syncTombstonesPurged: tombstones.count
  };
}

function startRetentionJob() {
  // Daily 03:45 — after idempotency TTL cleanup at 03:15
  cron.schedule("45 3 * * *", async () => {
    try {
      await runRetentionPurge();
    } catch (error) {
      logger.error("retention.purge_failed", { message: error.message });
    }
  });

  // One-shot ghost cleanup shortly after boot (people/classes soft-deleted leftovers).
  setTimeout(() => {
    void runRetentionPurge().catch((error) => {
      logger.error("retention.startup_purge_failed", { message: error.message });
    });
  }, 15_000);
}

module.exports = { startRetentionJob, runRetentionPurge };
