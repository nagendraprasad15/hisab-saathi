/**
 * Pure ledger module for Hisab Saathi.
 * Confirmed transaction history is the single source of truth for all balances.
 */

export const TRANSACTION_TYPES = Object.freeze(['credit', 'payment', 'sale', 'expense']);

export const SEED_CUSTOMERS = Object.freeze([
  { id: 'ravi', name: 'Ravi', telName: 'రవి' },
  { id: 'sita', name: 'Sita', telName: 'సీత' },
  { id: 'lakshmi', name: 'Lakshmi', telName: 'లక్ష్మి' },
  { id: 'venkat', name: 'Venkat', telName: 'వెంకట్' },
  { id: 'anil', name: 'Anil', telName: 'అనిల్' },
]);

export const SEED_TRANSACTIONS = Object.freeze([
  {
    id: 'seed-tx-1',
    requestId: 'seed-req-1',
    customerId: 'ravi',
    customerName: 'Ravi',
    type: 'credit',
    amount: 800,
    note: '25kg Sona Masoori rice & cooking oil',
    confirmedAt: '2026-11-27T09:15:00.000Z',
  },
  {
    id: 'seed-tx-2',
    requestId: 'seed-req-2',
    customerId: 'ravi',
    customerName: 'Ravi',
    type: 'payment',
    amount: 200,
    note: 'Partial cash repayment',
    confirmedAt: '2026-11-28T17:30:00.000Z',
  },
  {
    id: 'seed-tx-3',
    requestId: 'seed-req-3',
    customerId: 'sita',
    customerName: 'Sita',
    type: 'credit',
    amount: 750,
    note: 'Toor dal, sugar, and household items',
    confirmedAt: '2026-11-27T11:00:00.000Z',
  },
  {
    id: 'seed-tx-4',
    requestId: 'seed-req-4',
    customerId: 'sita',
    customerName: 'Sita',
    type: 'payment',
    amount: 150,
    note: 'UPI payment',
    confirmedAt: '2026-11-28T14:20:00.000Z',
  },
  {
    id: 'seed-tx-5',
    requestId: 'seed-req-5',
    customerId: 'lakshmi',
    customerName: 'Lakshmi',
    type: 'credit',
    amount: 900,
    note: 'Monthly kirana groceries',
    confirmedAt: '2026-11-28T10:10:00.000Z',
  },
  {
    id: 'seed-tx-6',
    requestId: 'seed-req-6',
    customerId: 'venkat',
    customerName: 'Venkat',
    type: 'credit',
    amount: 450,
    note: 'Tea powder, biscuits, and milk',
    confirmedAt: '2026-11-26T16:00:00.000Z',
  },
  {
    id: 'seed-tx-7',
    requestId: 'seed-req-7',
    customerId: 'venkat',
    customerName: 'Venkat',
    type: 'payment',
    amount: 250,
    note: 'Cash payment',
    confirmedAt: '2026-11-28T19:00:00.000Z',
  },
  {
    id: 'seed-tx-8',
    requestId: 'seed-req-8',
    customerId: 'anil',
    customerName: 'Anil',
    type: 'credit',
    amount: 350,
    note: 'Eggs, bread, and snacks',
    confirmedAt: '2026-11-29T08:05:00.000Z',
  },
  {
    id: 'seed-tx-9',
    requestId: 'seed-req-9',
    customerId: null,
    customerName: null,
    type: 'sale',
    amount: 1450,
    note: 'Morning counter cash sales',
    confirmedAt: '2026-11-29T12:30:00.000Z',
  },
  {
    id: 'seed-tx-10',
    requestId: 'seed-req-10',
    customerId: null,
    customerName: null,
    type: 'expense',
    amount: 600,
    note: 'Wholesale vegetable & milk restock',
    confirmedAt: '2026-11-29T06:45:00.000Z',
  },
]);

export function createSeedState() {
  return {
    customers: SEED_CUSTOMERS.map((c) => ({ ...c })),
    transactions: SEED_TRANSACTIONS.map((tx) => ({ ...tx })),
  };
}

export function normalizeCustomerKey(name) {
  return String(name ?? '').trim().toLowerCase();
}

export function findCustomerByName(customers, name) {
  const key = normalizeCustomerKey(name);
  if (!key) return null;
  return (
    customers.find(
      (c) => normalizeCustomerKey(c.name) === key || normalizeCustomerKey(c.telName) === key
    ) ?? null
  );
}

export function validateTransactionDraft(draft) {
  const errors = [];
  if (!draft || typeof draft !== 'object') {
    return { valid: false, errors: ['Transaction must be an object.'] };
  }

  if (!TRANSACTION_TYPES.includes(draft.type)) {
    errors.push(`Invalid transaction type: ${String(draft.type)}`);
  }

  const amount = Number(draft.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    errors.push('Amount must be a positive number.');
  }

  const needsCustomer = draft.type === 'credit' || draft.type === 'payment';
  const hasCustomer = Boolean(String(draft.customerName ?? '').trim() || String(draft.customerId ?? '').trim());
  if (needsCustomer && !hasCustomer) {
    errors.push(`Customer name is required for ${draft.type} transactions.`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Derives customer balances exclusively from confirmed transaction history.
 */
export function calculateCustomerBalances(customers, transactions) {
  const map = new Map();

  for (const customer of customers) {
    map.set(customer.id, {
      id: customer.id,
      name: customer.name,
      telName: customer.telName ?? customer.name,
      balance: 0,
      totalCredit: 0,
      totalPayment: 0,
      transactionCount: 0,
    });
  }

  for (const tx of transactions) {
    if (!tx?.confirmedAt) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (tx.type !== 'credit' && tx.type !== 'payment') continue;

    let entry = tx.customerId ? map.get(tx.customerId) : null;
    if (!entry && tx.customerName) {
      const matched = findCustomerByName(customers, tx.customerName);
      if (matched) {
        entry = map.get(matched.id);
      } else {
        const dynamicId = normalizeCustomerKey(tx.customerName);
        if (!map.has(dynamicId)) {
          map.set(dynamicId, {
            id: dynamicId,
            name: tx.customerName.trim(),
            telName: tx.customerName.trim(),
            balance: 0,
            totalCredit: 0,
            totalPayment: 0,
            transactionCount: 0,
          });
        }
        entry = map.get(dynamicId);
      }
    }

    if (!entry) continue;

    if (tx.type === 'credit') {
      entry.totalCredit += amount;
      entry.balance += amount;
    } else if (tx.type === 'payment') {
      entry.totalPayment += amount;
      entry.balance -= amount;
    }
    entry.transactionCount += 1;
  }

  return Array.from(map.values());
}

export function calculateShopSummary(customers, transactions) {
  const balances = calculateCustomerBalances(customers, transactions);
  const totalCreditOutstanding = balances.reduce(
    (sum, c) => sum + (c.balance > 0 ? c.balance : 0),
    0
  );

  let totalSales = 0;
  let totalExpenses = 0;
  let totalPaymentsReceived = 0;

  for (const tx of transactions) {
    if (!tx?.confirmedAt) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    if (tx.type === 'sale') totalSales += amount;
    else if (tx.type === 'expense') totalExpenses += amount;
    else if (tx.type === 'payment') totalPaymentsReceived += amount;
  }

  return {
    totalCreditOutstanding,
    totalSales,
    totalExpenses,
    totalPaymentsReceived,
  };
}

export function whoOwesMost(customers, transactions) {
  const balances = calculateCustomerBalances(customers, transactions);
  const debtors = balances.filter((c) => c.balance > 0);
  if (debtors.length === 0) {
    return { customer: null, balance: 0, tiedCustomers: [] };
  }

  const maxBalance = Math.max(...debtors.map((c) => c.balance));
  const tiedCustomers = debtors.filter((c) => c.balance === maxBalance);
  return {
    customer: tiedCustomers[0],
    balance: maxBalance,
    tiedCustomers,
  };
}

/**
 * Commits confirmed drafts into transaction history, preventing duplicate saves via requestId.
 */
export function commitConfirmedTransactions({
  existingTransactions = [],
  existingCustomers = [],
  drafts = [],
  requestId,
  now = new Date().toISOString(),
}) {
  if (!requestId || typeof requestId !== 'string') {
    throw new Error('A unique requestId is required to commit confirmed transactions.');
  }

  if (existingTransactions.some((tx) => tx.requestId === requestId)) {
    return {
      duplicate: true,
      saved: [],
      customers: existingCustomers,
      transactions: existingTransactions,
    };
  }

  if (!Array.isArray(drafts) || drafts.length === 0) {
    throw new Error('At least one transaction draft is required.');
  }

  const nextCustomers = existingCustomers.map((c) => ({ ...c }));
  const saved = [];

  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index];
    const validation = validateTransactionDraft(draft);
    if (!validation.valid) {
      throw new Error(validation.errors.join(' '));
    }

    let customerId = null;
    let customerName = null;

    if (draft.type === 'credit' || draft.type === 'payment') {
      const matched =
        (draft.customerId && nextCustomers.find((c) => c.id === draft.customerId)) ||
        findCustomerByName(nextCustomers, draft.customerName);

      if (matched) {
        customerId = matched.id;
        customerName = matched.name;
      } else {
        const cleanName = String(draft.customerName).trim();
        customerId = normalizeCustomerKey(cleanName);
        customerName = cleanName;
        nextCustomers.push({
          id: customerId,
          name: cleanName,
          telName: cleanName,
        });
      }
    }

    saved.push({
      id: `${requestId}-${index + 1}`,
      requestId,
      customerId,
      customerName,
      type: draft.type,
      amount: Number(draft.amount),
      note: String(draft.note ?? '').trim() || `${draft.type} entry`,
      confirmedAt: now,
    });
  }

  return {
    duplicate: false,
    saved,
    customers: nextCustomers,
    transactions: [...existingTransactions, ...saved],
  };
}
