/**
 * Separate persistence module for Hisab Saathi.
 * Stores customers and confirmed transaction history in localStorage.
 * Derived balances are never persisted as source of truth.
 * Enforces requestId deduplication at the storage layer.
 */

import {
  commitConfirmedTransactions,
  createSeedState,
} from './ledger.js';

export const STORAGE_KEY = 'hisab_saathi_ledger_v1';

function resolveStorage(storageBackend) {
  if (storageBackend) return storageBackend;
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

export function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

function dedupeTransactionsById(transactions = []) {
  const seenIds = new Set();
  const result = [];
  for (const tx of transactions) {
    if (!tx?.confirmedAt || !tx?.id) continue;
    if (seenIds.has(tx.id)) continue;
    seenIds.add(tx.id);
    result.push(tx);
  }
  return result;
}

export function loadLedgerState(storageBackend) {
  const storage = resolveStorage(storageBackend);
  const seed = createSeedState();

  if (!storage) {
    return seed;
  }

  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) {
    saveLedgerState(seed, storage);
    return seed;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.customers) || !Array.isArray(parsed.transactions)) {
      saveLedgerState(seed, storage);
      return seed;
    }
    return {
      customers: parsed.customers,
      transactions: dedupeTransactionsById(parsed.transactions),
    };
  } catch {
    saveLedgerState(seed, storage);
    return seed;
  }
}

export function saveLedgerState({ customers, transactions }, storageBackend) {
  const storage = resolveStorage(storageBackend);
  if (!storage) return false;

  const confirmedOnly = dedupeTransactionsById(transactions ?? []);
  storage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      customers: customers ?? [],
      transactions: confirmedOnly,
    })
  );
  return true;
}

/**
 * Storage-layer atomic batch persistence with requestId deduplication.
 * Reads the latest persisted state from storage so even stale callers or
 * concurrent invocations cannot persist the same requestId twice.
 */
export function commitBatchToStorage(
  { drafts, requestId, now = new Date().toISOString() },
  storageBackend
) {
  const current = loadLedgerState(storageBackend);
  const result = commitConfirmedTransactions({
    existingCustomers: current.customers,
    existingTransactions: current.transactions,
    drafts,
    requestId,
    now,
  });

  if (result.duplicate) {
    return {
      duplicate: true,
      saved: [],
      ledgerState: current,
    };
  }

  const nextLedgerState = {
    customers: result.customers,
    transactions: result.transactions,
  };
  saveLedgerState(nextLedgerState, storageBackend);

  return {
    duplicate: false,
    saved: result.saved,
    ledgerState: nextLedgerState,
  };
}

export function resetLedgerState(storageBackend) {
  const storage = resolveStorage(storageBackend);
  const seed = createSeedState();
  let customers = seed.customers;

  if (storage) {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.customers) && parsed.customers.length > 0) {
          customers = parsed.customers;
        }
      } catch {
        customers = seed.customers;
      }
    }
  }

  const clearedState = {
    customers,
    transactions: [],
  };

  if (storage) {
    saveLedgerState(clearedState, storage);
  }
  return clearedState;
}

export function loadDemoLedgerState(storageBackend) {
  const storage = resolveStorage(storageBackend);
  const seed = createSeedState();
  if (storage) {
    saveLedgerState(seed, storage);
  }
  return seed;
}
