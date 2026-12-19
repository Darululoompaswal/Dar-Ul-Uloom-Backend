const prisma = require("../../config/prisma");
const ApiError = require("../../utils/ApiError");
const {
  toDateOnly,
  formatDateOnly,
  decimalToNumber,
  serializeCashTransaction,
  serializeSalaryRecord,
  serializeFeeRecord,
  serializeKhataEntry,
  serializeKhataHolder,
  serializeSupplyExpense,
  serializeInventoryItem,
  serializeInventoryUsage,
  serializeSponsorRecord
} = require("./finance.serializer");

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Role-scoped finance bundle.
 * - SUPER_ADMIN: full store
 * - ADMIN (finance): cashbook / khata / expenses / inventory / sponsors (no fee/salary registers)
 * - DATA_ENTRY (staff): fee + salary registers only
 */
function normalizePartyKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function emptyHolderTotals() {
  return { entryCount: 0, creditTotal: 0, debitTotal: 0, settledTotal: 0, outstanding: 0 };
}

function entryPaidAmount(entry) {
  if (entry.type !== "DEBIT") return 0;
  const settledAmount = Number(entry.settledAmount ?? 0);
  return settledAmount > 0 ? settledAmount : Number(entry.amount);
}

function entryReceivedAmount(entry) {
  return entry.type === "CREDIT" ? Number(entry.amount) : 0;
}

function addEntryToTotals(totals, entry) {
  const amount = Number(entry.amount);
  const settledAmount = Number(entry.settledAmount ?? 0);
  totals.entryCount += 1;
  totals.settledTotal += settledAmount;
  totals.outstanding += entryReceivedAmount(entry) - entryPaidAmount(entry);
  if (entry.type === "CREDIT") {
    totals.creditTotal += amount;
  } else {
    totals.debitTotal += amount;
  }
  return totals;
}

async function recomputeKhataRemaining(holderId) {
  if (!holderId) return;
  const entries = await prisma.khataEntry.findMany({
    where: { holderId, deletedAt: null },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }]
  });
  let balance = 0;
  for (const entry of entries) {
    balance += entryReceivedAmount(entry) - entryPaidAmount(entry);
    await prisma.khataEntry.update({
      where: { id: entry.id },
      data: { pendingAmount: balance }
    });
  }
}

async function recomputeAllKhataRemaining() {
  const holders = await prisma.khataEntry.findMany({
    where: { deletedAt: null, holderId: { not: null } },
    distinct: ["holderId"],
    select: { holderId: true }
  });
  for (const row of holders) {
    await recomputeKhataRemaining(row.holderId);
  }
}

/** Create holder profiles from existing party names without deleting any entries. */
async function ensureKhataHoldersFromEntries() {
  const entries = await prisma.khataEntry.findMany({
    where: { holderId: null },
    select: { id: true, partyName: true }
  });
  if (!entries.length) return 0;

  const holders = await prisma.khataHolder.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true }
  });
  const byName = new Map(holders.map((row) => [normalizePartyKey(row.name), row.id]));

  let linked = 0;
  for (const entry of entries) {
    const name = String(entry.partyName ?? "").trim();
    if (!name) continue;
    const key = normalizePartyKey(name);
    let holderId = byName.get(key);
    if (!holderId) {
      const created = await prisma.khataHolder.create({ data: { name } });
      holderId = created.id;
      byName.set(key, holderId);
    }
    await prisma.khataEntry.update({
      where: { id: entry.id },
      data: { holderId }
    });
    linked += 1;
  }
  return linked;
}

async function resolveKhataHolder({ holderId, partyName }) {
  await ensureKhataHoldersFromEntries();

  if (holderId) {
    const holder = await prisma.khataHolder.findFirst({
      where: { id: holderId, deletedAt: null }
    });
    if (!holder) throw new ApiError(404, "Khata holder not found");
    return holder;
  }

  const name = String(partyName ?? "").trim();
  if (!name) throw new ApiError(422, "Select a khata holder");

  const existing = await prisma.khataHolder.findFirst({
    where: { deletedAt: null, name: { equals: name, mode: "insensitive" } }
  });
  if (existing) return existing;
  return prisma.khataHolder.create({ data: { name } });
}

async function holderTotalsMap() {
  const entries = await prisma.khataEntry.findMany({
    where: { deletedAt: null, holderId: { not: null } },
    select: { holderId: true, type: true, amount: true, settledAmount: true }
  });
  const map = new Map();
  for (const entry of entries) {
    const current = map.get(entry.holderId) ?? emptyHolderTotals();
    map.set(entry.holderId, addEntryToTotals(current, entry));
  }
  return map;
}

async function getStore(role) {
  const isSuper = role === "SUPER_ADMIN";
  const isFinance = role === "ADMIN" || isSuper;
  const isPayroll = role === "DATA_ENTRY" || isSuper;

  if (isFinance) {
    await ensureKhataHoldersFromEntries();
    await recomputeAllKhataRemaining();
  }

  const [
    cashTransactions,
    salaries,
    feeRecords,
    khataEntries,
    supplyExpenses,
    inventoryItems,
    sponsors
  ] = await Promise.all([
    isFinance
      ? prisma.cashTransaction.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } })
      : Promise.resolve([]),
    isPayroll ? prisma.salaryRecord.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    isPayroll ? prisma.feeRecord.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    isFinance ? prisma.khataEntry.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    isFinance ? prisma.supplyExpense.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([]),
    isFinance
      ? prisma.financeInventoryItem.findMany({ orderBy: { updatedAt: "desc" } })
      : Promise.resolve([]),
    isFinance ? prisma.financeSponsor.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } }) : Promise.resolve([])
  ]);

  return {
    cashTransactions: cashTransactions.map(serializeCashTransaction),
    salaries: salaries.map(serializeSalaryRecord),
    feeRecords: feeRecords.map(serializeFeeRecord),
    khataEntries: khataEntries.map(serializeKhataEntry),
    supplyExpenses: supplyExpenses.map(serializeSupplyExpense),
    inventoryItems: inventoryItems.map(serializeInventoryItem),
    sponsors: sponsors.map(serializeSponsorRecord)
  };
}

async function payrollSummaryTotals() {
  const month = currentMonthKey();
  const [salaries, feeRecords] = await Promise.all([
    prisma.salaryRecord.findMany({
      where: { deletedAt: null },
      select: { status: true, month: true, amount: true }
    }),
    prisma.feeRecord.findMany({
      where: { deletedAt: null },
      select: { month: true, feeAmount: true, concessionAmount: true, otherAmount: true }
    })
  ]);

  const salariesPending = salaries
    .filter((row) => row.status === "PENDING")
    .reduce((sum, row) => sum + decimalToNumber(row.amount), 0);

  const salariesPaidThisMonth = salaries
    .filter((row) => row.status === "PAID" && row.month === month)
    .reduce((sum, row) => sum + decimalToNumber(row.amount), 0);

  const feesThisMonth = feeRecords
    .filter((row) => row.month === month)
    .reduce((sum, row) => {
      const feeAmount = decimalToNumber(row.feeAmount);
      const concessionAmount = decimalToNumber(row.concessionAmount);
      const otherAmount = decimalToNumber(row.otherAmount);
      return sum + Math.max(0, feeAmount - concessionAmount + otherAmount);
    }, 0);

  return { salariesPending, salariesPaidThisMonth, feesThisMonth };
}

async function getSummary(role) {
  const isSuper = role === "SUPER_ADMIN";
  const isFinance = role === "ADMIN" || isSuper;
  const isPayroll = role === "DATA_ENTRY" || isSuper;

  const store = await getStore(role);
  const month = currentMonthKey();

  const cashIn = store.cashTransactions
    .filter((row) => row.type === "IN")
    .reduce((sum, row) => sum + row.amount, 0);

  const cashOut = store.cashTransactions
    .filter((row) => row.type === "OUT")
    .reduce((sum, row) => sum + row.amount, 0);

  /** Finance sees fee/salary totals for cashbook posting context without register rows. */
  const payroll =
    isFinance && !isPayroll ? await payrollSummaryTotals() : null;

  const salariesPending = payroll
    ? payroll.salariesPending
    : store.salaries
        .filter((row) => row.status === "PENDING")
        .reduce((sum, row) => sum + row.amount, 0);

  const salariesPaidThisMonth = payroll
    ? payroll.salariesPaidThisMonth
    : store.salaries
        .filter((row) => row.status === "PAID" && row.month === month)
        .reduce((sum, row) => sum + row.amount, 0);

  const feesThisMonth = payroll
    ? payroll.feesThisMonth
    : (store.feeRecords ?? [])
        .filter((row) => row.month === month)
        .reduce((sum, row) => sum + row.totalAmount, 0);

  const khataBalance = store.khataEntries.reduce(
    (sum, row) => sum + entryReceivedAmount(row) - entryPaidAmount(row),
    0
  );

  const suppliesThisMonth = store.supplyExpenses
    .filter((row) => row.date.startsWith(month))
    .reduce((sum, row) => sum + row.amount, 0);

  const activeSponsors = store.sponsors.filter((row) => row.isActive).length;

  const usdToPkr = Number(process.env.FX_USD_TO_PKR) > 0 ? Number(process.env.FX_USD_TO_PKR) : 280;
  const gbpToPkr = Number(process.env.FX_GBP_TO_PKR) > 0 ? Number(process.env.FX_GBP_TO_PKR) : 360;
  const toPkr = (amount, currency) => {
    if (currency === "USD") return amount * usdToPkr;
    if (currency === "GBP") return amount * gbpToPkr;
    return amount;
  };

  const sponsorshipMonthly = store.sponsors
    .filter((row) => row.isActive)
    .reduce((sum, row) => sum + toPkr(row.monthlyAmount, row.currency), 0);

  return {
    cashIn: isFinance ? cashIn : 0,
    cashOut: isFinance ? cashOut : 0,
    netCash: isFinance ? cashIn - cashOut : 0,
    salariesPending: isPayroll || isFinance ? salariesPending : 0,
    salariesPaidThisMonth: isPayroll || isFinance ? salariesPaidThisMonth : 0,
    feesThisMonth: isPayroll || isFinance ? feesThisMonth : 0,
    khataBalance: isFinance ? khataBalance : 0,
    suppliesThisMonth: isFinance ? suppliesThisMonth : 0,
    inventoryItems: isFinance ? store.inventoryItems.length : 0,
    activeSponsors: isFinance ? activeSponsors : 0,
    sponsorshipMonthly: isFinance ? sponsorshipMonthly : 0
  };
}

async function listCashTransactions(query) {
  const rows = await prisma.cashTransaction.findMany({
    where: {
      deletedAt: null,
      ...(query.type ? { type: query.type } : {})
    },
    orderBy: { createdAt: "desc" }
  });
  return rows.map(serializeCashTransaction);
}

function cashDetailFields(data) {
  return {
    reference: data.reference ?? null,
    receiptNumber: data.receiptNumber ?? null,
    donorName: data.donorName ?? null,
    donorAddress: data.donorAddress ?? null,
    donorContact: data.donorContact ?? null,
    billNumber: data.billNumber ?? null,
    paidBy: data.paidBy ?? null
  };
}

async function createCashTransaction(data) {
  const row = await prisma.cashTransaction.create({
    data: {
      type: data.type,
      amount: data.amount,
      date: toDateOnly(data.date),
      category: data.category,
      description: data.description,
      ...cashDetailFields(data)
    }
  });
  return serializeCashTransaction(row);
}

async function updateCashTransaction(id, data) {
  await assertExists("cashTransaction", id, "Cash transaction not found");
  const row = await prisma.cashTransaction.update({
    where: { id },
    data: {
      type: data.type,
      amount: data.amount,
      date: toDateOnly(data.date),
      category: data.category,
      description: data.description,
      ...cashDetailFields(data),
      version: { increment: 1 }
    }
  });
  return serializeCashTransaction(row);
}

async function deleteCashTransaction(id) {
  await assertExists("cashTransaction", id, "Cash transaction not found");
  await prisma.cashTransaction.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      version: { increment: 1 }
    }
  });
  return { id };
}

async function listSalaryRecords(query) {
  const rows = await prisma.salaryRecord.findMany({
    where: {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {})
    },
    orderBy: { createdAt: "desc" }
  });
  return rows.map(serializeSalaryRecord);
}

async function createSalaryRecord(data) {
  const paidDate = data.status === "PAID"
    ? toDateOnly(data.paidDate ?? new Date().toISOString().slice(0, 10))
    : null;

  const row = await prisma.salaryRecord.create({
    data: {
      employeeName: data.employeeName,
      month: data.month,
      amount: data.amount,
      status: data.status,
      paidDate,
      notes: data.notes ?? null
    }
  });
  return serializeSalaryRecord(row);
}

async function updateSalaryRecord(id, data) {
  await assertExists("salaryRecord", id, "Salary record not found");
  const paidDate = data.status === "PAID"
    ? toDateOnly(data.paidDate ?? new Date().toISOString().slice(0, 10))
    : null;

  const row = await prisma.salaryRecord.update({
    where: { id },
    data: {
      employeeName: data.employeeName,
      month: data.month,
      amount: data.amount,
      status: data.status,
      paidDate,
      notes: data.notes ?? null
    }
  });
  return serializeSalaryRecord(row);
}

async function deleteSalaryRecord(id) {
  await assertExists("salaryRecord", id, "Salary record not found");
  await prisma.salaryRecord.update({ where: { id }, data: { deletedAt: new Date() } });
  return { id };
}

function feePayload(data) {
  return {
    date: toDateOnly(data.date),
    month: data.month,
    studentName: data.studentName,
    fatherName: data.fatherName,
    className: data.className,
    studentId: data.studentId ?? null,
    feeAmount: data.feeAmount,
    concessionAmount: data.concessionAmount ?? 0,
    otherAmount: data.otherAmount ?? 0,
    notes: data.notes ?? null
  };
}

async function listFeeRecords(query) {
  const rows = await prisma.feeRecord.findMany({
    where: {
      deletedAt: null,
      ...(query.month ? { month: query.month } : {})
    },
    orderBy: { createdAt: "desc" }
  });
  return rows.map(serializeFeeRecord);
}

async function createFeeRecord(data) {
  const row = await prisma.feeRecord.create({ data: feePayload(data) });
  return serializeFeeRecord(row);
}

async function updateFeeRecord(id, data) {
  await assertExists("feeRecord", id, "Fee record not found");
  const row = await prisma.feeRecord.update({
    where: { id },
    data: feePayload(data)
  });
  return serializeFeeRecord(row);
}

async function deleteFeeRecord(id) {
  await assertExists("feeRecord", id, "Fee record not found");
  await prisma.feeRecord.update({ where: { id }, data: { deletedAt: new Date() } });
  return { id };
}

async function listKhataEntries() {
  await ensureKhataHoldersFromEntries();
  await recomputeAllKhataRemaining();
  const rows = await prisma.khataEntry.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } });
  return rows.map(serializeKhataEntry);
}

async function createKhataEntry(data) {
  const holder = await resolveKhataHolder(data);
  const row = await prisma.khataEntry.create({
    data: {
      holderId: holder.id,
      partyName: holder.name,
      type: data.type,
      amount: data.amount,
      settledAmount: Number(data.settledAmount ?? 0),
      pendingAmount: Number(data.pendingAmount ?? 0),
      date: toDateOnly(data.date),
      description: data.description
    }
  });
  await recomputeKhataRemaining(holder.id);
  const saved = await prisma.khataEntry.findUnique({ where: { id: row.id } });
  return serializeKhataEntry(saved);
}

async function updateKhataEntry(id, data) {
  await assertExists("khataEntry", id, "Khata entry not found");
  const existing = await prisma.khataEntry.findFirst({ where: { id, deletedAt: null } });
  const holder = await resolveKhataHolder(data);
  const row = await prisma.khataEntry.update({
    where: { id },
    data: {
      holderId: holder.id,
      partyName: holder.name,
      type: data.type,
      amount: data.amount,
      settledAmount: Number(data.settledAmount ?? 0),
      pendingAmount: Number(data.pendingAmount ?? existing.pendingAmount ?? 0),
      date: toDateOnly(data.date),
      description: data.description
    }
  });
  await recomputeKhataRemaining(holder.id);
  if (existing.holderId && existing.holderId !== holder.id) {
    await recomputeKhataRemaining(existing.holderId);
  }
  const saved = await prisma.khataEntry.findUnique({ where: { id: row.id } });
  return serializeKhataEntry(saved);
}

async function deleteKhataEntry(id) {
  await assertExists("khataEntry", id, "Khata entry not found");
  const existing = await prisma.khataEntry.findFirst({ where: { id, deletedAt: null } });
  await prisma.khataEntry.update({ where: { id }, data: { deletedAt: new Date() } });
  await recomputeKhataRemaining(existing.holderId);
  return { id };
}

async function listKhataHolders() {
  await ensureKhataHoldersFromEntries();
  await recomputeAllKhataRemaining();
  const [rows, totals] = await Promise.all([
    prisma.khataHolder.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
    holderTotalsMap()
  ]);
  return rows.map((row) => serializeKhataHolder(row, totals.get(row.id)));
}

async function getKhataHolder(id) {
  await ensureKhataHoldersFromEntries();
  await recomputeKhataRemaining(id);
  const row = await prisma.khataHolder.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw new ApiError(404, "Khata holder not found");
  const entries = await prisma.khataEntry.findMany({
    where: { holderId: id, deletedAt: null },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }]
  });
  const totals = entries.reduce((acc, entry) => addEntryToTotals(acc, entry), emptyHolderTotals());
  return {
    ...serializeKhataHolder(row, totals),
    entries: entries.map(serializeKhataEntry)
  };
}

async function createKhataHolder(data) {
  const name = String(data.name ?? "").trim();
  const duplicate = await prisma.khataHolder.findFirst({
    where: { deletedAt: null, name: { equals: name, mode: "insensitive" } }
  });
  if (duplicate) throw new ApiError(409, "A khata holder with this name already exists");

  const row = await prisma.khataHolder.create({
    data: {
      name,
      nameUr: data.nameUr ?? null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      notes: data.notes ?? null,
      isActive: data.isActive !== false
    }
  });
  return serializeKhataHolder(row, emptyHolderTotals());
}

async function updateKhataHolder(id, data) {
  const existing = await prisma.khataHolder.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new ApiError(404, "Khata holder not found");

  const name = String(data.name ?? "").trim();
  const duplicate = await prisma.khataHolder.findFirst({
    where: {
      deletedAt: null,
      id: { not: id },
      name: { equals: name, mode: "insensitive" }
    }
  });
  if (duplicate) throw new ApiError(409, "A khata holder with this name already exists");

  const row = await prisma.khataHolder.update({
    where: { id },
    data: {
      name,
      nameUr: data.nameUr ?? null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      notes: data.notes ?? null,
      isActive: data.isActive !== false
    }
  });

  if (name !== existing.name) {
    await prisma.khataEntry.updateMany({
      where: { holderId: id, deletedAt: null },
      data: { partyName: name }
    });
  }

  const totals = (await holderTotalsMap()).get(id);
  return serializeKhataHolder(row, totals);
}

async function deleteKhataHolder(id) {
  const existing = await prisma.khataHolder.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new ApiError(404, "Khata holder not found");

  const liveEntries = await prisma.khataEntry.count({
    where: { holderId: id, deletedAt: null }
  });
  if (liveEntries > 0) {
    throw new ApiError(409, "This holder still has khata entries. Keep the profile so those records stay visible.");
  }

  await prisma.khataHolder.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
  return { id };
}

async function listSupplyExpenses(query) {
  const rows = await prisma.supplyExpense.findMany({
    where: {
      deletedAt: null,
      ...(query.category ? { category: query.category } : {})
    },
    orderBy: { createdAt: "desc" }
  });
  return rows.map(serializeSupplyExpense);
}

function resolveSupplyPaymentFields(data) {
  const paidAmount = Number(data.paidAmount ?? 0);
  const pendingAmount = Math.max(0, Number(data.amount) - paidAmount);
  return {
    payDate: data.payDate ? toDateOnly(data.payDate) : null,
    payerName: data.payerName ?? null,
    paidAmount,
    pendingAmount,
    quantity: Number(data.quantity ?? 1)
  };
}

async function createSupplyExpense(data) {
  const payment = resolveSupplyPaymentFields(data);
  const row = await prisma.supplyExpense.create({
    data: {
      category: data.category,
      amount: data.amount,
      date: toDateOnly(data.date),
      description: data.description,
      vendor: data.vendor ?? null,
      ...payment
    }
  });
  return serializeSupplyExpense(row);
}

async function updateSupplyExpense(id, data) {
  await assertExists("supplyExpense", id, "Supply expense not found");
  const payment = resolveSupplyPaymentFields(data);
  const row = await prisma.supplyExpense.update({
    where: { id },
    data: {
      category: data.category,
      amount: data.amount,
      date: toDateOnly(data.date),
      description: data.description,
      vendor: data.vendor ?? null,
      ...payment
    }
  });
  return serializeSupplyExpense(row);
}

async function deleteSupplyExpense(id) {
  await assertExists("supplyExpense", id, "Supply expense not found");
  await prisma.supplyExpense.update({ where: { id }, data: { deletedAt: new Date() } });
  return { id };
}

async function listInventoryItems() {
  const rows = await prisma.financeInventoryItem.findMany({ orderBy: { updatedAt: "desc" } });
  return rows.map(serializeInventoryItem);
}

async function createInventoryItem(data) {
  const row = await prisma.financeInventoryItem.create({
    data: {
      name: data.name,
      quantity: data.quantity,
      unit: data.unit ?? "pcs",
      notes: data.notes ?? null
    }
  });
  return serializeInventoryItem(row);
}

async function updateInventoryItem(id, data) {
  await assertExists("financeInventoryItem", id, "Inventory item not found");
  const row = await prisma.financeInventoryItem.update({
    where: { id },
    data: {
      name: data.name,
      quantity: data.quantity,
      unit: data.unit ?? "pcs",
      notes: data.notes ?? null
    }
  });
  return serializeInventoryItem(row);
}

async function deleteInventoryItem(id) {
  await assertExists("financeInventoryItem", id, "Inventory item not found");
  await prisma.financeInventoryItem.delete({ where: { id } });
  return { id };
}

async function listInventoryUsages(query = {}) {
  const where = {};
  if (query.date) {
    where.date = toDateOnly(query.date);
  }
  if (query.itemId) {
    where.itemId = query.itemId;
  }

  const rows = await prisma.financeInventoryUsage.findMany({
    where,
    include: { item: { select: { name: true, unit: true } } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: query.date ? undefined : 100
  });

  return rows.map(serializeInventoryUsage);
}

async function createInventoryUsage(data) {
  const item = await prisma.financeInventoryItem.findUnique({ where: { id: data.itemId } });
  if (!item) throw new ApiError(404, "Inventory item not found");
  if (data.quantity > item.quantity) {
    throw new ApiError(400, "Usage quantity exceeds available stock");
  }

  const row = await prisma.$transaction(async (tx) => {
    const usage = await tx.financeInventoryUsage.create({
      data: {
        itemId: data.itemId,
        quantity: data.quantity,
        date: toDateOnly(data.date),
        notes: data.notes ?? null
      },
      include: { item: { select: { name: true, unit: true } } }
    });

    await tx.financeInventoryItem.update({
      where: { id: data.itemId },
      data: { quantity: { decrement: data.quantity } }
    });

    return usage;
  });

  return serializeInventoryUsage(row);
}

async function getInventoryDailySummary(date) {
  const day = toDateOnly(date);
  const rows = await prisma.financeInventoryUsage.findMany({
    where: { date: day },
    include: { item: { select: { id: true, name: true, unit: true, quantity: true } } },
    orderBy: { createdAt: "asc" }
  });

  const byItem = new Map();
  for (const row of rows) {
    const existing = byItem.get(row.itemId);
    if (existing) {
      existing.quantityUsed += row.quantity;
    } else {
      byItem.set(row.itemId, {
        itemId: row.itemId,
        name: row.item.name,
        unit: row.item.unit,
        quantityUsed: row.quantity,
        currentStock: row.item.quantity
      });
    }
  }

  return {
    date: formatDateOnly(day),
    items: Array.from(byItem.values()).sort((a, b) => a.name.localeCompare(b.name)),
    usages: rows.map(serializeInventoryUsage)
  };
}

async function listSponsorRecords() {
  const rows = await prisma.financeSponsor.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } });
  return rows.map(serializeSponsorRecord);
}

function normalizeStudentIds(value) {
  return Array.isArray(value) ? value.filter(Boolean).map(String) : [];
}

function sponsorWriteData(data) {
  const studentIds = normalizeStudentIds(data.studentIds);
  return {
    name: data.name,
    phone: data.phone ?? null,
    address: data.address ?? null,
    monthlyAmount: data.monthlyAmount,
    currency: data.currency ?? "PKR",
    studentCount: data.studentCount ?? Math.max(studentIds.length, 1),
    studentIds,
    durationMonths: data.durationMonths ?? 12,
    startsOn: data.startsOn ? toDateOnly(data.startsOn) : null,
    reference: data.reference ?? null,
    notes: data.notes ?? null,
    ...(data.studentProfiles && typeof data.studentProfiles === "object"
      ? { studentProfiles: data.studentProfiles }
      : {}),
    isActive: data.isActive ?? true
  };
}

async function createSponsorRecord(data) {
  const row = await prisma.financeSponsor.create({
    data: {
      ...sponsorWriteData(data),
      studentProfiles: data.studentProfiles ?? {}
    }
  });
  return serializeSponsorRecord(row);
}

async function updateSponsorRecord(id, data) {
  await assertExists("financeSponsor", id, "Sponsor record not found");
  const existing = await prisma.financeSponsor.findUnique({ where: { id } });
  const studentIds = normalizeStudentIds(data.studentIds);
  const previousProfiles =
    existing?.studentProfiles &&
    typeof existing.studentProfiles === "object" &&
    !Array.isArray(existing.studentProfiles)
      ? existing.studentProfiles
      : {};
  const allowed = new Set(studentIds);
  const studentProfiles =
    data.studentProfiles && typeof data.studentProfiles === "object"
      ? data.studentProfiles
      : Object.fromEntries(
          Object.entries(previousProfiles).filter(([studentId]) => allowed.has(String(studentId)))
        );

  const row = await prisma.financeSponsor.update({
    where: { id },
    data: {
      ...sponsorWriteData(data),
      studentProfiles
    }
  });
  return serializeSponsorRecord(row);
}

async function upsertSponsorStudentPerformance(sponsorId, studentId, profile) {
  await assertExists("financeSponsor", sponsorId, "Sponsor record not found");
  const existing = await prisma.financeSponsor.findUnique({ where: { id: sponsorId } });
  const previousProfiles =
    existing?.studentProfiles &&
    typeof existing.studentProfiles === "object" &&
    !Array.isArray(existing.studentProfiles)
      ? existing.studentProfiles
      : {};
  const studentIds = normalizeStudentIds(existing?.studentIds);
  if (!studentIds.includes(String(studentId))) {
    studentIds.push(String(studentId));
  }

  const nextProfile = {
    ...profile,
    studentId: String(studentId),
    updatedAt: new Date().toISOString()
  };
  const studentProfiles = {
    ...previousProfiles,
    [String(studentId)]: nextProfile
  };

  await prisma.financeSponsor.update({
    where: { id: sponsorId },
    data: {
      studentIds,
      studentCount: Math.max(existing?.studentCount ?? 1, studentIds.length),
      studentProfiles
    }
  });

  return nextProfile;
}

async function deleteSponsorRecord(id) {
  await assertExists("financeSponsor", id, "Sponsor record not found");
  await prisma.financeSponsor.update({ where: { id }, data: { deletedAt: new Date() } });
  return { id };
}

async function assertExists(model, id, message) {
  const softDeleteModels = new Set([
    "cashTransaction",
    "salaryRecord",
    "feeRecord",
    "khataEntry",
    "supplyExpense",
    "financeSponsor"
  ]);
  const row = softDeleteModels.has(model)
    ? await prisma[model].findFirst({ where: { id, deletedAt: null }, select: { id: true } })
    : await prisma[model].findUnique({ where: { id }, select: { id: true } });
  if (!row) throw new ApiError(404, message);
}

module.exports = {
  getStore,
  getSummary,
  listCashTransactions,
  createCashTransaction,
  updateCashTransaction,
  deleteCashTransaction,
  listSalaryRecords,
  createSalaryRecord,
  updateSalaryRecord,
  deleteSalaryRecord,
  listFeeRecords,
  createFeeRecord,
  updateFeeRecord,
  deleteFeeRecord,
  listKhataEntries,
  createKhataEntry,
  updateKhataEntry,
  deleteKhataEntry,
  listKhataHolders,
  getKhataHolder,
  createKhataHolder,
  updateKhataHolder,
  deleteKhataHolder,
  ensureKhataHoldersFromEntries,
  listSupplyExpenses,
  createSupplyExpense,
  updateSupplyExpense,
  deleteSupplyExpense,
  listInventoryItems,
  createInventoryItem,
  updateInventoryItem,
  deleteInventoryItem,
  listInventoryUsages,
  createInventoryUsage,
  getInventoryDailySummary,
  listSponsorRecords,
  createSponsorRecord,
  updateSponsorRecord,
  upsertSponsorStudentPerformance,
  deleteSponsorRecord
};
