import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCustomerBalances,
  createSeedState,
  whoOwesMost,
} from '../src/core/ledger.js';
import { parseUtterance } from '../src/core/parser.js';
import {
  createMemoryStorage,
  loadLedgerState,
  saveLedgerState,
} from '../src/core/storage.js';
import {
  CONFIRMATION_STATES,
  applyVoiceCorrectionToMachine,
  cancelConfirmation,
  confirmPendingBatch,
  createInitialConfirmationState,
  editPendingDraft,
  enterConfirmationListening,
  handleConfirmationListeningError,
  loadDraftsIntoMachine,
} from '../src/core/confirmationMachine.js';
import {
  formatReadbackScript,
  formatTopDebtorSpeech,
} from '../src/voice/speechSynthesis.js';

test('rejects voice confirmation outside active confirmation_listening state', () => {
  const ledger = createSeedState();
  const parsed = parseUtterance('Ravi account-lo 500 add cheyyi', {
    customers: ledger.customers,
  });

  // 1. Idle state
  const idleOutcome = confirmPendingBatch({
    confirmationState: createInitialConfirmationState(),
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(idleOutcome.committed, false);
  assert.equal(idleOutcome.ignoredOutsideActiveState, true);

  // 2. Readback state (before confirmation_listening starts)
  const readbackState = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'batch-outside-1'
  );
  assert.equal(readbackState.status, CONFIRMATION_STATES.READBACK);

  const readbackOutcome = confirmPendingBatch({
    confirmationState: readbackState,
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(readbackOutcome.committed, false);
  assert.equal(readbackOutcome.ignoredOutsideActiveState, true);
  assert.equal(readbackOutcome.ledgerState.transactions.length, ledger.transactions.length);

  // 3. Pending state (e.g. after listening error)
  const pendingState = handleConfirmationListeningError(readbackState, 'no-speech');
  assert.equal(pendingState.status, CONFIRMATION_STATES.PENDING);
  const pendingVoiceOutcome = confirmPendingBatch({
    confirmationState: pendingState,
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(pendingVoiceOutcome.committed, false);
  assert.equal(pendingVoiceOutcome.ignoredOutsideActiveState, true);

  // 4. Cancelled state
  const cancelled = cancelConfirmation(readbackState);
  const cancelledOutcome = confirmPendingBatch({
    confirmationState: cancelled,
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(cancelledOutcome.committed, false);
  assert.equal(cancelledOutcome.ignoredOutsideActiveState, true);
});

test('rejection clears pending drafts and never mutates ledger', () => {
  const ledger = createSeedState();
  const parsed = parseUtterance(
    'Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi',
    { customers: ledger.customers }
  );

  const readback = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'batch-cancel-1'
  );
  const listening = enterConfirmationListening(readback);
  assert.equal(listening.status, CONFIRMATION_STATES.CONFIRMATION_LISTENING);

  const cancelled = cancelConfirmation(listening, 'vaddu');
  assert.equal(cancelled.status, CONFIRMATION_STATES.CANCELLED);
  assert.equal(cancelled.pendingDrafts.length, 0);
  assert.equal(cancelled.batchRequestId, null);

  // Confirm button after cancel does nothing
  const afterCancel = confirmPendingBatch({
    confirmationState: cancelled,
    ledgerState: ledger,
    source: 'button',
  });
  assert.equal(afterCancel.committed, false);
});

test('prevents duplicate confirmation across repeated voice or button attempts', () => {
  const ledger = createSeedState();
  const parsed = parseUtterance('Ravi account-lo 500 add cheyyi', {
    customers: ledger.customers,
  });

  const readback = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'batch-dedupe-1'
  );
  const listening = enterConfirmationListening(readback);

  const first = confirmPendingBatch({
    confirmationState: listening,
    ledgerState: ledger,
    source: 'voice',
    now: '2026-11-29T15:00:00.000Z',
  });
  assert.equal(first.committed, true);
  assert.equal(first.confirmationState.status, CONFIRMATION_STATES.CONFIRMED);
  assert.equal(first.ledgerState.transactions.length, ledger.transactions.length + 1);

  // Repeated confirmation using updated CONFIRMED state
  const secondButton = confirmPendingBatch({
    confirmationState: first.confirmationState,
    ledgerState: first.ledgerState,
    source: 'button',
  });
  assert.equal(secondButton.committed, false);
  assert.equal(secondButton.duplicate, true);
  assert.equal(secondButton.ledgerState.transactions.length, first.ledgerState.transactions.length);

  // Repeated confirmation using stale listening state with same batchRequestId
  const staleDoubleClick = confirmPendingBatch({
    confirmationState: listening,
    ledgerState: first.ledgerState,
    source: 'button',
  });
  assert.equal(staleDoubleClick.committed, false);
  assert.equal(staleDoubleClick.duplicate, true);
  assert.equal(
    staleDoubleClick.ledgerState.transactions.length,
    first.ledgerState.transactions.length
  );
});

test('tap-to-edit and voice correction require fresh readback and reconfirmation', () => {
  const ledger = createSeedState();
  const parsed = parseUtterance(
    'Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi',
    { customers: ledger.customers }
  );

  let machine = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'batch-v1'
  );
  machine = enterConfirmationListening(machine);

  // Voice correction ("300 kadu, 500") resets out of confirmation_listening back to readback
  const correction = parseUtterance('300 kadu, 500', { customers: ledger.customers });
  machine = applyVoiceCorrectionToMachine(machine, correction.correction, 'batch-v2');
  assert.equal(machine.status, CONFIRMATION_STATES.READBACK);
  assert.equal(machine.batchRequestId, 'batch-v2');
  assert.equal(machine.revision, 2);
  assert.equal(machine.pendingDrafts[0].amount, 500);

  // Voice confirm must be blocked while still in readback after correction
  const blockedDuringReadback = confirmPendingBatch({
    confirmationState: machine,
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(blockedDuringReadback.committed, false);

  // Tap-to-edit customer from Sita to Lakshmi also forces fresh readback and revision bump
  machine = editPendingDraft(
    machine,
    { index: 1, customerName: 'Lakshmi', amount: 250, customers: ledger.customers },
    'batch-v3'
  );
  assert.equal(machine.status, CONFIRMATION_STATES.READBACK);
  assert.equal(machine.batchRequestId, 'batch-v3');
  assert.equal(machine.revision, 3);
  assert.equal(machine.pendingDrafts[1].customerName, 'Lakshmi');
  assert.equal(machine.pendingDrafts[1].amount, 250);

  // Re-enter confirmation listening and confirm
  machine = enterConfirmationListening(machine);
  const confirmed = confirmPendingBatch({
    confirmationState: machine,
    ledgerState: ledger,
    source: 'voice',
  });
  assert.equal(confirmed.committed, true);
  assert.equal(confirmed.ledgerState.transactions.length, ledger.transactions.length + 2);
});

test('commits multi-transaction batch atomically and persists across reload', () => {
  const mem = createMemoryStorage();
  const initialLedger = loadLedgerState(mem);

  // Partial commit guard: 1 valid + 1 invalid draft must save 0 transactions
  const mixedDrafts = [
    { customerId: 'ravi', customerName: 'Ravi', type: 'credit', amount: 500, note: 'valid' },
    { customerId: null, customerName: null, type: 'credit', amount: 200, note: 'missing customer' },
  ];
  const invalidMachine = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    mixedDrafts,
    'batch-partial-guard'
  );
  assert.equal(invalidMachine.status, CONFIRMATION_STATES.PENDING);

  const refused = confirmPendingBatch({
    confirmationState: invalidMachine,
    ledgerState: initialLedger,
    source: 'button',
  });
  assert.equal(refused.committed, false);
  assert.equal(refused.ledgerState.transactions.length, initialLedger.transactions.length);

  // Valid multi-transaction batch ("Ravi +500 credit, Sita -200 payment")
  const parsed = parseUtterance(
    'Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi',
    { customers: initialLedger.customers }
  );
  let machine = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'batch-persist-1'
  );
  machine = enterConfirmationListening(machine);

  const outcome = confirmPendingBatch({
    confirmationState: machine,
    ledgerState: initialLedger,
    source: 'voice',
    now: '2026-11-29T15:30:00.000Z',
  });
  assert.equal(outcome.committed, true);
  saveLedgerState(outcome.ledgerState, mem);

  // Simulate page reload from storage
  const reloaded = loadLedgerState(mem);
  assert.equal(reloaded.transactions.length, initialLedger.transactions.length + 2);

  const balances = calculateCustomerBalances(reloaded.customers, reloaded.transactions);
  assert.equal(balances.find((c) => c.name === 'Ravi').balance, 1100);
  assert.equal(balances.find((c) => c.name === 'Sita').balance, 400);
  assert.equal(whoOwesMost(reloaded.customers, reloaded.transactions).customer.name, 'Ravi');
});

test('formats Telugu readback and top-debtor text fallback clearly', () => {
  const ledger = createSeedState();
  const parsed = parseUtterance(
    'Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi',
    { customers: ledger.customers }
  );

  const script = formatReadbackScript(parsed.transactions, ledger.customers);
  assert.match(script.speechText, /రవి.*500/);
  assert.match(script.speechText, /సీత.*200/);
  assert.match(script.speechText, /అవును/);
  assert.match(script.displayText, /Ravi credit ₹500/);
  assert.match(script.displayText, /Sita payment ₹200/);

  const top = whoOwesMost(ledger.customers, ledger.transactions);
  assert.match(formatTopDebtorSpeech(top), /లక్ష్మి.*900/);
});
