import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEED_CUSTOMERS,
  calculateCustomerBalances,
  calculateShopSummary,
  commitConfirmedTransactions,
  createSeedState,
  validateTransactionDraft,
  whoOwesMost,
} from '../src/core/ledger.js';

test('seeds all 5 required kirana customers with realistic confirmed history', () => {
  const { customers, transactions } = createSeedState();
  assert.deepEqual(
    customers.map((c) => c.name),
    ['Ravi', 'Sita', 'Lakshmi', 'Venkat', 'Anil']
  );
  assert.equal(SEED_CUSTOMERS.length, 5);
  assert.ok(transactions.length >= 8);
  assert.ok(transactions.every((tx) => Boolean(tx.confirmedAt)));
});

test('calculates customer balances exclusively from confirmed transactions', () => {
  const { customers, transactions } = createSeedState();
  const withUnconfirmed = [
    ...transactions,
    {
      id: 'draft-1',
      requestId: 'req-draft',
      customerId: 'ravi',
      customerName: 'Ravi',
      type: 'credit',
      amount: 9999,
      confirmedAt: null,
    },
  ];

  const balances = calculateCustomerBalances(customers, withUnconfirmed);
  const ravi = balances.find((c) => c.name === 'Ravi');
  const sita = balances.find((c) => c.name === 'Sita');
  const lakshmi = balances.find((c) => c.name === 'Lakshmi');

  assert.equal(ravi.balance, 600);
  assert.equal(sita.balance, 600);
  assert.equal(lakshmi.balance, 900);

  const summary = calculateShopSummary(customers, withUnconfirmed);
  assert.equal(summary.totalCreditOutstanding, 2650);
  assert.equal(summary.totalSales, 1450);
  assert.equal(summary.totalExpenses, 600);
});

test('commits confirmed transactions, updates whoOwesMost, and blocks duplicate requestId', () => {
  const state = createSeedState();
  assert.equal(whoOwesMost(state.customers, state.transactions).customer.name, 'Lakshmi');

  const commit = commitConfirmedTransactions({
    existingCustomers: state.customers,
    existingTransactions: state.transactions,
    drafts: [
      { customerName: 'Ravi', type: 'credit', amount: 500, note: 'Voice credit' },
      { customerName: 'Sita', type: 'payment', amount: 200, note: 'Voice payment' },
    ],
    requestId: 'req-m1-demo-1',
    now: '2026-11-29T14:00:00.000Z',
  });

  assert.equal(commit.duplicate, false);
  assert.equal(commit.saved.length, 2);

  const balances = calculateCustomerBalances(commit.customers, commit.transactions);
  assert.equal(balances.find((c) => c.name === 'Ravi').balance, 1100);
  assert.equal(balances.find((c) => c.name === 'Sita').balance, 400);
  assert.equal(whoOwesMost(commit.customers, commit.transactions).customer.name, 'Ravi');

  const duplicateAttempt = commitConfirmedTransactions({
    existingCustomers: commit.customers,
    existingTransactions: commit.transactions,
    drafts: [{ customerName: 'Ravi', type: 'credit', amount: 500 }],
    requestId: 'req-m1-demo-1',
  });

  assert.equal(duplicateAttempt.duplicate, true);
  assert.equal(duplicateAttempt.transactions.length, commit.transactions.length);
});

test('validates transaction types and required customer fields', () => {
  assert.equal(validateTransactionDraft({ type: 'sale', amount: 300 }).valid, true);
  assert.equal(validateTransactionDraft({ type: 'expense', amount: 120 }).valid, true);
  assert.equal(validateTransactionDraft({ type: 'credit', amount: 100 }).valid, false);
  assert.equal(validateTransactionDraft({ type: 'payment', customerName: 'Sita', amount: -5 }).valid, false);
});
