const crypto = require("crypto");
const prisma = require("../config/prisma");

/** Record a hard-delete so sync pull can tombstone the row on other devices. */
async function recordSyncDeletion(entityType, entityId, tx = prisma) {
  if (!entityType || !entityId) return;
  await tx.syncDeletion.upsert({
    where: {
      entityType_entityId: { entityType, entityId }
    },
    create: {
      id: crypto.randomUUID(),
      entityType,
      entityId,
      deletedAt: new Date()
    },
    update: { deletedAt: new Date() }
  });
}

module.exports = { recordSyncDeletion };
