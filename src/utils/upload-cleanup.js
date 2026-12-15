const fs = require("fs/promises");
const path = require("path");
const { UPLOAD_ROOT } = require("../modules/uploads/upload.middleware");

const UPLOAD_URL_PREFIX = "/uploads/";
const UPLOAD_BASE = path.resolve(UPLOAD_ROOT);

/** Best-effort unlink for a single `/uploads/...` URL. */
async function removeLocalUpload(fileUrl) {
  if (typeof fileUrl !== "string" || !fileUrl.startsWith(UPLOAD_URL_PREFIX)) return;

  const target = path.resolve(UPLOAD_BASE, fileUrl.slice(UPLOAD_URL_PREFIX.length));
  if (!target.startsWith(UPLOAD_BASE + path.sep)) return;

  await fs.unlink(target).catch(() => {});
}

/** Collect and unlink many upload URLs (docs + photos). */
async function removeLocalUploads(urls = []) {
  const unique = [...new Set(urls.filter(Boolean))];
  await Promise.all(unique.map((url) => removeLocalUpload(url)));
}

module.exports = {
  UPLOAD_URL_PREFIX,
  removeLocalUpload,
  removeLocalUploads
};
