const cron = require("node-cron");
const logger = require("../config/logger");
const { purgeExpiredIdempotencyKeys } = require("../middleware/idempotency.middleware");

/** Daily purge of IdempotencyKey rows older than 72 hours. */
function startIdempotencyCleanupJob() {
  cron.schedule("15 3 * * *", async () => {
    try {
      await purgeExpiredIdempotencyKeys(72);
    } catch (error) {
      logger.error("idempotency.purge_job_failed", { message: error.message });
    }
  });
}

module.exports = { startIdempotencyCleanupJob };
