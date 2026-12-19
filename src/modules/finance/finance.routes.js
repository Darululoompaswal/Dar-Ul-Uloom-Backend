const router = require("express").Router();
const controller = require("./finance.controller");
const validate = require("../../middleware/validate.middleware");
const { authenticate } = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");
const audit = require("../../middleware/audit.middleware");
const idempotency = require("../../middleware/idempotency.middleware");
const {
  listCashSchema,
  createCashSchema,
  updateCashSchema,
  listSalarySchema,
  createSalarySchema,
  updateSalarySchema,
  listFeeSchema,
  createFeeSchema,
  updateFeeSchema,
  listKhataSchema,
  createKhataSchema,
  updateKhataSchema,
  listKhataHoldersSchema,
  createKhataHolderSchema,
  updateKhataHolderSchema,
  listSupplySchema,
  createSupplySchema,
  updateSupplySchema,
  listInventorySchema,
  createInventorySchema,
  updateInventorySchema,
  listInventoryUsageSchema,
  createInventoryUsageSchema,
  inventoryDailySummarySchema,
  listSponsorSchema,
  createSponsorSchema,
  updateSponsorSchema,
  upsertSponsorPerformanceSchema,
  financeIdSchema
} = require("./finance.validation");

router.use(authenticate);

/** Cashbook / khata / expenses / inventory / sponsors — Super Admin + Finance. */
const cashbookRoles = authorize("SUPER_ADMIN", "ADMIN");
/** Fee collection + salary payment registers — Super Admin + Staff. */
const payrollRoles = authorize("SUPER_ADMIN", "DATA_ENTRY");
/** Shared reads used by both sides (summary cards / store). */
const storeRoles = authorize("SUPER_ADMIN", "ADMIN", "DATA_ENTRY");

router.get("/summary", storeRoles, controller.getSummary);
router.get("/store", storeRoles, controller.getStore);

router.get("/cash-transactions", cashbookRoles, validate(listCashSchema), controller.listCash);
router.post(
  "/cash-transactions",
  cashbookRoles,
  idempotency(),
  validate(createCashSchema),
  audit("CREATE", "CASH_TRANSACTION", (_, body) => body?.data?.id),
  controller.createCash
);
router.put(
  "/cash-transactions/:id",
  cashbookRoles,
  idempotency(),
  validate(updateCashSchema),
  audit("UPDATE", "CASH_TRANSACTION", (req) => req.params.id),
  controller.updateCash
);
router.delete(
  "/cash-transactions/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "CASH_TRANSACTION", (req) => req.params.id),
  controller.deleteCash
);

router.get("/salaries", payrollRoles, validate(listSalarySchema), controller.listSalaries);
router.post(
  "/salaries",
  payrollRoles,
  idempotency(),
  validate(createSalarySchema),
  audit("CREATE", "SALARY_RECORD", (_, body) => body?.data?.id),
  controller.createSalary
);
router.put(
  "/salaries/:id",
  payrollRoles,
  idempotency(),
  validate(updateSalarySchema),
  audit("UPDATE", "SALARY_RECORD", (req) => req.params.id),
  controller.updateSalary
);
router.delete(
  "/salaries/:id",
  payrollRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "SALARY_RECORD", (req) => req.params.id),
  controller.deleteSalary
);

router.get("/fees", payrollRoles, validate(listFeeSchema), controller.listFees);
router.post(
  "/fees",
  payrollRoles,
  idempotency(),
  validate(createFeeSchema),
  audit("CREATE", "FEE_RECORD", (_, body) => body?.data?.id),
  controller.createFee
);
router.put(
  "/fees/:id",
  payrollRoles,
  idempotency(),
  validate(updateFeeSchema),
  audit("UPDATE", "FEE_RECORD", (req) => req.params.id),
  controller.updateFee
);
router.delete(
  "/fees/:id",
  payrollRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "FEE_RECORD", (req) => req.params.id),
  controller.deleteFee
);

router.get("/khata-holders", cashbookRoles, validate(listKhataHoldersSchema), controller.listKhataHolders);
router.post(
  "/khata-holders",
  cashbookRoles,
  idempotency(),
  validate(createKhataHolderSchema),
  audit("CREATE", "KHATA_HOLDER", (_, body) => body?.data?.id),
  controller.createKhataHolder
);
router.get("/khata-holders/:id", cashbookRoles, validate(financeIdSchema), controller.getKhataHolder);
router.put(
  "/khata-holders/:id",
  cashbookRoles,
  idempotency(),
  validate(updateKhataHolderSchema),
  audit("UPDATE", "KHATA_HOLDER", (req) => req.params.id),
  controller.updateKhataHolder
);
router.delete(
  "/khata-holders/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "KHATA_HOLDER", (req) => req.params.id),
  controller.deleteKhataHolder
);

router.get("/khata-entries", cashbookRoles, validate(listKhataSchema), controller.listKhata);
router.post(
  "/khata-entries",
  cashbookRoles,
  idempotency(),
  validate(createKhataSchema),
  audit("CREATE", "KHATA_ENTRY", (_, body) => body?.data?.id),
  controller.createKhata
);
router.put(
  "/khata-entries/:id",
  cashbookRoles,
  idempotency(),
  validate(updateKhataSchema),
  audit("UPDATE", "KHATA_ENTRY", (req) => req.params.id),
  controller.updateKhata
);
router.delete(
  "/khata-entries/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "KHATA_ENTRY", (req) => req.params.id),
  controller.deleteKhata
);

router.get("/supply-expenses", cashbookRoles, validate(listSupplySchema), controller.listSupplies);
router.post(
  "/supply-expenses",
  cashbookRoles,
  idempotency(),
  validate(createSupplySchema),
  audit("CREATE", "SUPPLY_EXPENSE", (_, body) => body?.data?.id),
  controller.createSupply
);
router.put(
  "/supply-expenses/:id",
  cashbookRoles,
  idempotency(),
  validate(updateSupplySchema),
  audit("UPDATE", "SUPPLY_EXPENSE", (req) => req.params.id),
  controller.updateSupply
);
router.delete(
  "/supply-expenses/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "SUPPLY_EXPENSE", (req) => req.params.id),
  controller.deleteSupply
);

router.get("/inventory-items", cashbookRoles, validate(listInventorySchema), controller.listInventory);
router.post(
  "/inventory-items",
  cashbookRoles,
  idempotency(),
  validate(createInventorySchema),
  audit("CREATE", "FINANCE_INVENTORY", (_, body) => body?.data?.id),
  controller.createInventory
);
router.put(
  "/inventory-items/:id",
  cashbookRoles,
  idempotency(),
  validate(updateInventorySchema),
  audit("UPDATE", "FINANCE_INVENTORY", (req) => req.params.id),
  controller.updateInventory
);
router.delete(
  "/inventory-items/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "FINANCE_INVENTORY", (req) => req.params.id),
  controller.deleteInventory
);

router.get(
  "/inventory-usages",
  cashbookRoles,
  validate(listInventoryUsageSchema),
  controller.listInventoryUsages
);
router.get(
  "/inventory-usages/daily-summary",
  cashbookRoles,
  validate(inventoryDailySummarySchema),
  controller.getInventoryDailySummary
);
router.post(
  "/inventory-usages",
  cashbookRoles,
  idempotency(),
  validate(createInventoryUsageSchema),
  audit("CREATE", "FINANCE_INVENTORY_USAGE", (_, body) => body?.data?.id),
  controller.createInventoryUsage
);

router.get("/sponsors", cashbookRoles, validate(listSponsorSchema), controller.listSponsors);
router.post(
  "/sponsors",
  cashbookRoles,
  idempotency(),
  validate(createSponsorSchema),
  audit("CREATE", "FINANCE_SPONSOR", (_, body) => body?.data?.id),
  controller.createSponsor
);
router.put(
  "/sponsors/:id",
  cashbookRoles,
  idempotency(),
  validate(updateSponsorSchema),
  audit("UPDATE", "FINANCE_SPONSOR", (req) => req.params.id),
  controller.updateSponsor
);
router.delete(
  "/sponsors/:id",
  cashbookRoles,
  idempotency(),
  validate(financeIdSchema),
  audit("DELETE", "FINANCE_SPONSOR", (req) => req.params.id),
  controller.deleteSponsor
);
router.put(
  "/sponsors/:id/students/:studentId/performance",
  cashbookRoles,
  idempotency(),
  validate(upsertSponsorPerformanceSchema),
  audit("UPDATE", "FINANCE_SPONSOR_PERFORMANCE", (req) => req.params.id),
  controller.upsertSponsorPerformance
);

module.exports = router;
