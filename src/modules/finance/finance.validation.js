const { z } = require("zod");

const nullableString = z.string().trim().min(1).optional().nullable();
const optional = (schema) => z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const CASH_TRANSACTION_TYPES = ["IN", "OUT"];
const SALARY_STATUSES = ["PAID", "PENDING"];
const KHATA_ENTRY_TYPES = ["DEBIT", "CREDIT"];
const SUPPLY_CATEGORIES = ["VEGETABLES", "WOOD", "CONSTRUCTION"];

const positiveAmount = z.coerce.number().positive("Amount must be greater than zero");
const nonNegativeAmount = z.coerce.number().min(0, "Amount must be zero or greater");
const positiveQuantity = z.coerce.number().positive("Quantity must be greater than zero");
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");
const monthString = z.string().regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM");

const idParams = z.object({ id: z.string().uuid() });

const listCashSchema = z.object({
  body: z.object({}),
  query: z.object({
    type: optional(z.enum(CASH_TRANSACTION_TYPES))
  }),
  params: z.object({})
});

const createCashSchema = z.object({
  body: z.object({
    type: z.enum(CASH_TRANSACTION_TYPES),
    amount: positiveAmount,
    date: dateString,
    category: z.string().trim().min(1),
    description: z.string().trim().min(1),
    reference: nullableString,
    receiptNumber: nullableString,
    donorName: nullableString,
    donorAddress: nullableString,
    donorContact: nullableString,
    billNumber: nullableString,
    paidBy: nullableString
  }),
  query: z.object({}),
  params: z.object({})
});

const listSalarySchema = z.object({
  body: z.object({}),
  query: z.object({
    status: optional(z.enum(SALARY_STATUSES))
  }),
  params: z.object({})
});

const createSalarySchema = z.object({
  body: z.object({
    employeeName: z.string().trim().min(1),
    month: monthString,
    amount: positiveAmount,
    status: z.enum(SALARY_STATUSES).default("PENDING"),
    paidDate: optional(dateString.nullable()),
    notes: nullableString
  }),
  query: z.object({}),
  params: z.object({})
});

const listFeeSchema = z.object({
  body: z.object({}),
  query: z.object({
    month: optional(monthString)
  }),
  params: z.object({})
});

const createFeeSchema = z.object({
  body: z
    .object({
      date: dateString,
      month: monthString,
      studentName: z.string().trim().min(1),
      fatherName: z.string().trim().min(1),
      className: z.string().trim().min(1),
      studentId: nullableString,
      feeAmount: positiveAmount,
      concessionAmount: nonNegativeAmount.default(0),
      otherAmount: nonNegativeAmount.default(0),
      notes: nullableString
    })
    .superRefine((value, ctx) => {
      if (value.concessionAmount > value.feeAmount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["concessionAmount"],
          message: "Concession cannot exceed fee amount"
        });
      }
    }),
  query: z.object({}),
  params: z.object({})
});

const listKhataSchema = z.object({
  body: z.object({}),
  query: z.object({}),
  params: z.object({})
});

const createKhataSchema = z.object({
  body: z
    .object({
      holderId: z.string().uuid().optional().nullable(),
      partyName: z.string().trim().min(1).optional(),
      type: z.enum(KHATA_ENTRY_TYPES),
      amount: positiveAmount,
      settledAmount: nonNegativeAmount.default(0),
      pendingAmount: nonNegativeAmount.optional(),
      date: dateString,
      description: z.string().trim().min(1)
    })
    .superRefine((value, ctx) => {
      if (!value.holderId && !value.partyName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["holderId"],
          message: "Select a khata holder"
        });
      }
      if (value.settledAmount > value.amount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["settledAmount"],
          message: "Settled amount cannot exceed total amount"
        });
      }
    }),
  query: z.object({}),
  params: z.object({})
});

const listKhataHoldersSchema = z.object({
  body: z.object({}),
  query: z.object({}),
  params: z.object({})
});

const createKhataHolderSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1),
    nameUr: nullableString,
    phone: nullableString,
    address: nullableString,
    notes: nullableString,
    isActive: z.boolean().optional()
  }),
  query: z.object({}),
  params: z.object({})
});

const updateKhataHolderSchema = z.object({
  body: createKhataHolderSchema.shape.body,
  query: z.object({}),
  params: idParams
});

const listSupplySchema = z.object({
  body: z.object({}),
  query: z.object({
    category: optional(z.enum(SUPPLY_CATEGORIES))
  }),
  params: z.object({})
});

const createSupplySchema = z.object({
  body: z
    .object({
      category: z.enum(SUPPLY_CATEGORIES),
      amount: positiveAmount,
      date: dateString,
      description: z.string().trim().min(1),
      vendor: nullableString,
      payDate: optional(dateString.nullable()),
      payerName: nullableString,
      paidAmount: nonNegativeAmount.default(0),
      pendingAmount: optional(nonNegativeAmount),
      quantity: positiveQuantity.default(1)
    })
    .superRefine((value, ctx) => {
      if (value.paidAmount > value.amount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["paidAmount"],
          message: "Paid amount cannot exceed total amount"
        });
      }
      if (value.paidAmount > 0 && !value.payDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["payDate"],
          message: "Pay date is required when paid amount is greater than zero"
        });
      }
    }),
  query: z.object({}),
  params: z.object({})
});

const listInventorySchema = z.object({
  body: z.object({}),
  query: z.object({}),
  params: z.object({})
});

const createInventorySchema = z.object({
  body: z.object({
    name: z.string().trim().min(1),
    quantity: z.coerce.number().int().min(0),
    unit: z.string().trim().min(1).default("pcs"),
    notes: nullableString
  }),
  query: z.object({}),
  params: z.object({})
});

const listInventoryUsageSchema = z.object({
  body: z.object({}),
  query: z.object({
    date: optional(dateString),
    itemId: optional(z.string().uuid())
  }),
  params: z.object({})
});

const inventoryDailySummarySchema = z.object({
  body: z.object({}),
  query: z.object({
    date: dateString
  }),
  params: z.object({})
});

const createInventoryUsageSchema = z.object({
  body: z.object({
    itemId: z.string().uuid(),
    quantity: z.coerce.number().int().positive(),
    date: dateString,
    notes: nullableString
  }),
  query: z.object({}),
  params: z.object({})
});

const listSponsorSchema = z.object({
  body: z.object({}),
  query: z.object({}),
  params: z.object({})
});

const SPONSOR_CURRENCIES = ["PKR", "USD", "GBP"];

const createSponsorSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1),
    phone: nullableString,
    address: nullableString,
    monthlyAmount: positiveAmount,
    currency: z.enum(SPONSOR_CURRENCIES).default("PKR"),
    studentCount: z.coerce.number().int().min(1).default(1),
    studentIds: z.array(z.string().trim().min(1)).default([]),
    durationMonths: z.coerce.number().int().min(1).default(12),
    startsOn: optional(dateString.nullable()),
    reference: nullableString,
    notes: nullableString,
    studentProfiles: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    isActive: z.boolean().default(true)
  }),
  query: z.object({}),
  params: z.object({})
});

const upsertSponsorPerformanceSchema = z.object({
  body: z
    .object({
      studentId: z.string().trim().min(1).optional(),
      expenditureEducation: z.string().optional().default(""),
      expenditureFood: z.string().optional().default(""),
      expenditureDress: z.string().optional().default(""),
      expenditureOther: z.string().optional().default(""),
      expenditurePrize: z.string().optional().default(""),
      firstTermIslamicSubject: z.string().optional().default(""),
      firstTermIslamicPerformance: z.string().optional().default(""),
      firstTermSecularSubject: z.string().optional().default(""),
      firstTermSecularPerformance: z.string().optional().default(""),
      annualIslamicSubject: z.string().optional().default(""),
      annualIslamicPerformance: z.string().optional().default(""),
      annualSecularSubject: z.string().optional().default(""),
      annualSecularPerformance: z.string().optional().default(""),
      sportsType: z.string().optional().default(""),
      sportsPerformance: z.string().optional().default(""),
      bazamType: z.string().optional().default(""),
      bazamPerformance: z.string().optional().default(""),
      computerType: z.string().optional().default(""),
      computerPerformance: z.string().optional().default("")
    })
    .passthrough(),
  query: z.object({}),
  params: z.object({
    id: z.string().uuid(),
    studentId: z.string().trim().min(1)
  })
});

const financeIdSchema = z.object({
  body: z.object({}),
  query: z.object({}),
  params: idParams
});

const updateCashSchema = z.object({
  body: createCashSchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateSalarySchema = z.object({
  body: createSalarySchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateFeeSchema = z.object({
  body: createFeeSchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateKhataSchema = z.object({
  body: createKhataSchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateSupplySchema = z.object({
  body: createSupplySchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateInventorySchema = z.object({
  body: createInventorySchema.shape.body,
  query: z.object({}),
  params: idParams
});

const updateSponsorSchema = z.object({
  body: createSponsorSchema.shape.body,
  query: z.object({}),
  params: idParams
});

module.exports = {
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
};
