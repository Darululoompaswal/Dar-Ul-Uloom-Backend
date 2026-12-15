const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const ApiError = require("../../utils/ApiError");
const env = require("../../config/env");
const logger = require("../../config/logger");

/**
 * Prefer UPLOAD_DIR env, then Railway volume mount + /uploads, then local ./uploads.
 * Volume should be mounted at /data (parent); files live under /data/uploads/students.
 */
const UPLOAD_ROOT = path.resolve(
  env.UPLOAD_DIR ||
    (process.env.RAILWAY_VOLUME_MOUNT_PATH
      ? path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, "uploads")
      : path.join(__dirname, "..", "..", "..", "uploads"))
);
const UPLOAD_FOLDER = "students";
const UPLOAD_DIR = path.join(UPLOAD_ROOT, UPLOAD_FOLDER);
const MAX_FILE_SIZE = 5 * 1024 * 1024;

/** Extension comes from resolved mime type, never from the client file name alone. */
const EXTENSION_BY_MIME = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf"
};

const MIME_BY_EXTENSION = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf"
};

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/**
 * When the volume mount path changed from /data/uploads → /data, prior files sit at
 * /data/students. Move them into /data/uploads/students so URLs keep working.
 */
function migrateLegacyStudentsDir() {
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (!mount) return;
  const legacy = path.join(path.resolve(mount), UPLOAD_FOLDER);
  if (legacy === UPLOAD_DIR) return;
  if (!fs.existsSync(legacy) || !fs.statSync(legacy).isDirectory()) return;

  let moved = 0;
  for (const name of fs.readdirSync(legacy)) {
    const from = path.join(legacy, name);
    const to = path.join(UPLOAD_DIR, name);
    if (fs.existsSync(to)) continue;
    try {
      fs.renameSync(from, to);
      moved += 1;
    } catch {
      try {
        fs.copyFileSync(from, to);
        fs.unlinkSync(from);
        moved += 1;
      } catch {
        /* best-effort */
      }
    }
  }
  if (moved) {
    logger.info(`Migrated ${moved} upload file(s) from ${legacy} → ${UPLOAD_DIR}`);
  }
}

function writeVolumeMarker() {
  const marker = path.join(UPLOAD_ROOT, ".volume-ok");
  const payload = `${new Date().toISOString()} root=${UPLOAD_ROOT}\n`;
  fs.writeFileSync(marker, payload, "utf8");
  return marker;
}

try {
  migrateLegacyStudentsDir();
  const marker = writeVolumeMarker();
  const fileCount = fs.readdirSync(UPLOAD_DIR).length;
  logger.info("Upload storage ready", {
    uploadRoot: UPLOAD_ROOT,
    uploadDir: UPLOAD_DIR,
    marker,
    studentFileCount: fileCount,
    volumeMount: process.env.RAILWAY_VOLUME_MOUNT_PATH || null,
    uploadDirEnv: process.env.UPLOAD_DIR || null
  });
} catch (error) {
  logger.error("Upload storage init failed", { error: error.message, uploadRoot: UPLOAD_ROOT });
}
function resolveMimeType(file) {
  if (file.mimetype && EXTENSION_BY_MIME[file.mimetype]) {
    return file.mimetype;
  }
  const ext = path.extname(file.originalname || "").toLowerCase();
  return MIME_BY_EXTENSION[ext] || null;
}

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const mime = resolveMimeType(file);
    const extension = mime ? EXTENSION_BY_MIME[mime] : "";
    cb(null, `${crypto.randomUUID()}${extension}`);
  }
});

const handler = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (req, file, cb) => {
    const mime = resolveMimeType(file);
    if (!mime) {
      return cb(
        new ApiError(
          422,
          `Unsupported file type${file.mimetype ? `: ${file.mimetype}` : ""}. Allowed: JPEG, PNG, WebP, GIF, or PDF.`
        )
      );
    }
    // Normalize so controller / disk storage see a known type (helps empty browser MIME).
    file.mimetype = mime;
    cb(null, true);
  }
}).single("file");

const uploadSingle = (req, res, next) =>
  handler(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      const message =
        error.code === "LIMIT_FILE_SIZE"
          ? "File is larger than the 5 MB limit. Compress the scan or choose a smaller file."
          : `Upload failed: ${error.message}`;
      return next(new ApiError(422, message));
    }
    next(error);
  });

module.exports = { UPLOAD_ROOT, UPLOAD_FOLDER, uploadSingle, EXTENSION_BY_MIME };
