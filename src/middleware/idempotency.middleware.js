const prisma = require("../config/prisma");
const asyncHandler = require("../utils/asyncHandler");
const logger = require("../config/logger");

const STATUS = {
  IN_PROGRESS: "IN_PROGRESS",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED"
};

const KEY_RE = /^(\d{16}|[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|outbox-.+)$/i;
const WAIT_MS = 100;
const WAIT_ATTEMPTS = 100; // ~10s

function isTerminalHttpStatus(code) {
  if (code >= 200 && code < 500) return true;
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCompletion(userId, key) {
  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt++) {
    const row = await prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId, key } }
    });
    if (!row) return null;
    if (row.status === STATUS.COMPLETED && row.responseJson != null) {
      return row;
    }
    if (row.status === STATUS.FAILED) {
      return null;
    }
    await sleep(WAIT_MS);
  }
  return "timeout";
}

async function claimKey(userId, key, method, path) {
  try {
    return await prisma.idempotencyKey.create({
      data: {
        key,
        userId,
        method,
        path,
        status: STATUS.IN_PROGRESS,
        statusCode: 0,
        responseJson: null
      }
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error;
    return null;
  }
}

async function completeKey(userId, key, statusCode, responseJson) {
  await prisma.idempotencyKey.update({
    where: { userId_key: { userId, key } },
    data: {
      status: STATUS.COMPLETED,
      statusCode,
      responseJson
    }
  });
}

async function failKey(userId, key) {
  try {
    await prisma.idempotencyKey.delete({
      where: { userId_key: { userId, key } }
    });
  } catch (_) {
    try {
      await prisma.idempotencyKey.update({
        where: { userId_key: { userId, key } },
        data: { status: STATUS.FAILED, responseJson: null, statusCode: 0 }
      });
    } catch (_) {
      /* ignore */
    }
  }
}

/**
 * Honors `Idempotency-Key` on mutating requests.
 * Claims the key as IN_PROGRESS so concurrent duplicates do not double-run,
 * then stores terminal responses for replay.
 */
function idempotency() {
  return asyncHandler(async (req, res, next) => {
    const key = req.get("Idempotency-Key")?.trim();
    if (!key || !req.user?.id) {
      return next();
    }

    if (!KEY_RE.test(key)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Idempotency-Key format"
      });
    }

    const userId = req.user.id;

    const existing = await prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId, key } }
    });

    if (existing?.status === STATUS.COMPLETED && existing.responseJson != null) {
      logger.info("idempotency.replay", {
        key,
        userId,
        statusCode: existing.statusCode,
        path: existing.path
      });
      return res.status(existing.statusCode || 200).json(existing.responseJson);
    }

    if (existing?.status === STATUS.IN_PROGRESS) {
      const waited = await waitForCompletion(userId, key);
      if (waited && waited !== "timeout") {
        logger.info("idempotency.replay_after_wait", { key, userId });
        return res.status(waited.statusCode || 200).json(waited.responseJson);
      }
      if (waited === "timeout") {
        return res.status(409).json({
          success: false,
          message: "A request with this Idempotency-Key is still in progress. Retry shortly."
        });
      }
    }

    if (existing?.status === STATUS.FAILED) {
      await prisma.idempotencyKey
        .delete({ where: { userId_key: { userId, key } } })
        .catch(() => {});
    }

    let claimed = await claimKey(userId, key, req.method, req.originalUrl);
    if (!claimed) {
      const waited = await waitForCompletion(userId, key);
      if (waited && waited !== "timeout") {
        logger.info("idempotency.replay_after_race", { key, userId });
        return res.status(waited.statusCode || 200).json(waited.responseJson);
      }
      return res.status(409).json({
        success: false,
        message: "A request with this Idempotency-Key is still in progress. Retry shortly."
      });
    }

    logger.info("idempotency.claimed", { key, userId, method: req.method, path: req.originalUrl });

    const originalJson = res.json.bind(res);
    res.json = async (body) => {
      const statusCode = res.statusCode || 200;
      try {
        if (isTerminalHttpStatus(statusCode)) {
          await completeKey(userId, key, statusCode, body);
          logger.info("idempotency.completed", { key, userId, statusCode });
        } else {
          await failKey(userId, key);
          logger.info("idempotency.failed_cleared", { key, userId, statusCode });
        }
      } catch (error) {
        logger.error("idempotency.store_failed", {
          key,
          userId,
          message: error.message
        });
        // Unique race: another request completed first — prefer stored replay if present.
        const winner = await prisma.idempotencyKey.findUnique({
          where: { userId_key: { userId, key } }
        });
        if (winner?.status === STATUS.COMPLETED && winner.responseJson != null) {
          return originalJson.call(res.status(winner.statusCode || 200), winner.responseJson);
        }
      }
      return originalJson(body);
    };

    const originalEnd = res.end.bind(res);
    res.end = function idempotentEnd(...args) {
      if (!res.headersSent && res.statusCode >= 500) {
        void failKey(userId, key);
      }
      return originalEnd(...args);
    };

    return next();
  });
}

/** Deletes IdempotencyKey rows older than `maxAgeHours` (default 72). */
async function purgeExpiredIdempotencyKeys(maxAgeHours = 72) {
  const cutoff = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000);
  const result = await prisma.idempotencyKey.deleteMany({
    where: { createdAt: { lt: cutoff } }
  });
  if (result.count > 0) {
    logger.info("idempotency.purged", { count: result.count, cutoff: cutoff.toISOString() });
  }
  return result.count;
}

module.exports = idempotency;
module.exports.purgeExpiredIdempotencyKeys = purgeExpiredIdempotencyKeys;
module.exports.STATUS = STATUS;
