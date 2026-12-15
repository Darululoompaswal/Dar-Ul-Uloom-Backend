const router = require("express").Router();
const controller = require("./academicYear.controller");
const validate = require("../../middleware/validate.middleware");
const { authenticate } = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");
const { forbidRoles } = require("../../middleware/role.middleware");
const audit = require("../../middleware/audit.middleware");
const idempotency = require("../../middleware/idempotency.middleware");
const {
  listSchema,
  idSchema,
  createSchema,
  updateSchema
} = require("./academicYear.validation");

router.use(authenticate);
router.use(forbidRoles("ADMIN"));

const writeRoles = authorize("SUPER_ADMIN", "DATA_ENTRY");
const deleteRoles = authorize("SUPER_ADMIN");

router.get("/", validate(listSchema), controller.list);
router.get("/:id", validate(idSchema), controller.getById);
router.post(
  "/",
  writeRoles,
  idempotency(),
  validate(createSchema),
  audit("CREATE", "ACADEMIC_YEAR", (_, body) => body?.data?.id),
  controller.create
);
router.patch(
  "/:id",
  writeRoles,
  idempotency(),
  validate(updateSchema),
  audit("UPDATE", "ACADEMIC_YEAR", (req) => req.params.id),
  controller.update
);
router.post(
  "/:id/set-current",
  writeRoles,
  idempotency(),
  validate(idSchema),
  audit("UPDATE", "ACADEMIC_YEAR_CURRENT", (req) => req.params.id),
  controller.setCurrent
);
router.delete(
  "/:id",
  deleteRoles,
  idempotency(),
  validate(idSchema),
  audit("DELETE", "ACADEMIC_YEAR", (req) => req.params.id),
  controller.remove
);

module.exports = router;
