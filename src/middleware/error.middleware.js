const logger = require("../config/logger");
const { mapPrismaError } = require("../utils/prisma-error");

function notFound(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`
  });
}

function errorHandler(err, req, res, next) {
  const normalized = mapPrismaError(err);

  logger.error(normalized.message, {
    stack: normalized.stack || err.stack,
    code: err.code
  });

  const statusCode = normalized.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: normalized.isOperational ? normalized.message : "Internal server error",
    details: normalized.details || undefined
  });
}

module.exports = { notFound, errorHandler };
