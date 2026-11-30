import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCustomerBalances,
  whoOwesMost,
} from '../src/core/ledger.js';
import { INTENT_TYPES, parseUtterance } from '../src/core/parser.js';
import {
  createMemoryStorage,
  loadLedgerState,
} from '../src/core/storage.js';
import {
  CONFIRMATION_STATES,
  applyVoiceCorrectionToMachine,
  confirmPendingBatch,
  createInitialConfirmationState,
  enterConfirmationListening,
  loadDraftsIntoMachine,
} from '../src/core/confirmationMachine.js';
import { formatReadbackScript } from '../src/voice/speechSynthesis.js';

test('complete 7-step acceptance test: two tx -> split -> voice correction -> readback -> avunu -> balance update -> top debtor', () => {
  const mem = createMemoryStorage();
  const initialLedger = loadLedgerState(mem);

  // Before flow: Lakshmi owes most (900); Ravi owes 600, Sita owes 600
  assert.equal(whoOwesMost(initialLedger.customers, initialLedger.transactions).customer.name, 'Lakshmi');

  // Step 1 & 2: One sentence containing two transactions (with 300 to be corrected to 500)
  const spokenSentence = 'Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi';
  const parsed = parseUtterance(spokenSentence, { customers: initialLedger.customers });
  assert.equal(parsed.intent, INTENT_TYPES.TRANSACTION);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[0].customerName, 'Ravi');
  assert.equal(parsed.transactions[0].type, 'credit');
  assert.equal(parsed.transactions[0].amount, 300);
  assert.equal(parsed.transactions[1].customerName, 'Sita');
  assert.equal(parsed.transactions[1].type, 'payment');
  assert.equal(parsed.transactions[1].amount, 200);

  let machine = loadDraftsIntoMachine(
    createInitialConfirmationState(),
    parsed.transactions,
    'acceptance-batch-1'
  );
  machine = enterConfirmationListening(machine);

  // Step 3: Correct one amount through voice ("300 kadu, 500")
  const correctionUtterance = parseUtterance('300 kadu, 500', {
    customers: initialLedger.customers,
  });
  assert.equal(correctionUtterance.intent, INTENT_TYPES.CORRECTION);
  machine = applyVoiceCorrectionToMachine(
    machine,
    correctionUtterance.correction,
    'acceptance-batch-2'
  );
  assert.equal(machine.status, CONFIRMATION_STATES.READBACK);
  assert.equal(machine.pendingDrafts[0].amount, 500);
  assert.equal(machine.pendingDrafts[1].amount, 200);

  // Step 4: Read back both corrected transactions
  const readback = formatReadbackScript(machine.pendingDrafts, initialLedger.customers);
  assert.match(readback.speechText, /రవి.*500/);
  assert.match(readback.speechText, /సీత.*200/);
  assert.match(readback.displayText, /Ravi credit ₹500/);
  assert.match(readback.displayText, /Sita payment ₹200/);

  // Step 5: Confirm using "avunu" in confirmation-listening state
  machine = enterConfirmationListening(machine);
  const confirmSpeech = parseUtterance('avunu', { customers: initialLedger.customers });
  assert.equal(confirmSpeech.intent, INTENT_TYPES.CONFIRMATION);

  const outcome = confirmPendingBatch({
    confirmationState: machine,
    ledgerState: initialLedger,
    storageBackend: mem,
    source: 'voice',
    now: '2026-11-29T16:10:00.000Z',
  });
  assert.equal(outcome.committed, true);
  assert.equal(outcome.confirmationState.status, CONFIRMATION_STATES.CONFIRMED);

  // Step 6: Verify both customer balances update correctly (and survive reload)
  const reloaded = loadLedgerState(mem);
  const balances = calculateCustomerBalances(reloaded.customers, reloaded.transactions);
  assert.equal(balances.find((c) => c.name === 'Ravi').balance, 1100);
  assert.equal(balances.find((c) => c.name === 'Sita').balance, 400);

  // Step 7: Ask "Who owes me the most?" and verify against the ledger
  const queryParsed = parseUtterance('Who owes me the most?', { customers: reloaded.customers });
  assert.equal(queryParsed.intent, INTENT_TYPES.QUERY_TOP_DEBTOR);
  const topDebtor = whoOwesMost(reloaded.customers, reloaded.transactions);
  assert.equal(topDebtor.customer.name, 'Ravi');
  assert.equal(topDebtor.balance, 1100);
});
