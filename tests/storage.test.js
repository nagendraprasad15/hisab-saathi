import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  commitBatchToStorage,
  createMemoryStorage,
  loadLedgerState,
  resetLedgerState,
  saveLedgerState,
} from '../src/core/storage.js';

test('storage initializes seed data and never stores derived balances', () => {
  const mem = createMemoryStorage();
  const loaded = loadLedgerState(mem);

  assert.equal(loaded.customers.length, 5);
  assert.ok(loaded.transactions.length >= 8);

  const raw = JSON.parse(mem.getItem(STORAGE_KEY));
  assert.equal(raw.balances, undefined);
  assert.equal(raw.customers[0].balance, undefined);
});

test('storage filters out unconfirmed entries and resets cleanly', () => {
  const mem = createMemoryStorage();
  const state = loadLedgerState(mem);

  saveLedgerState(
    {
      customers: state.customers,
      transactions: [
        ...state.transactions,
        { id: 'unconfirmed', requestId: 'x', type: 'credit', amount: 500, confirmedAt: null },
      ],
    },
    mem
  );

  const reloaded = loadLedgerState(mem);
  assert.equal(reloaded.transactions.length, state.transactions.length);

  const reset = resetLedgerState(mem);
  assert.equal(reset.customers.length, 5);
});

test('storage layer enforces requestId deduplication across direct repeated commits', () => {
  const mem = createMemoryStorage();
  const initial = loadLedgerState(mem);

  const first = commitBatchToStorage(
    {
      drafts: [
        { customerName: 'Ravi', type: 'credit', amount: 500, note: 'Rice' },
        { customerName: 'Sita', type: 'payment', amount: 200, note: 'Cash' },
      ],
      requestId: 'storage-req-1',
      now: '2026-11-29T16:00:00.000Z',
    },
    mem
  );

  assert.equal(first.duplicate, false);
  assert.equal(first.saved.length, 2);
  assert.equal(first.ledgerState.transactions.length, initial.transactions.length + 2);

  // Direct second call to storage with same requestId is blocked at storage layer
  const second = commitBatchToStorage(
    {
      drafts: [
        { customerName: 'Ravi', type: 'credit', amount: 500, note: 'Rice' },
        { customerName: 'Sita', type: 'payment', amount: 200, note: 'Cash' },
      ],
      requestId: 'storage-req-1',
      now: '2026-11-29T16:00:05.000Z',
    },
    mem
  );

  assert.equal(second.duplicate, true);
  assert.equal(second.saved.length, 0);
  assert.equal(loadLedgerState(mem).transactions.length, initial.transactions.length + 2);
});
