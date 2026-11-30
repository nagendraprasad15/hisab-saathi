import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_CUSTOMERS } from '../src/core/ledger.js';
import {
  INTENT_TYPES,
  applyCorrectionToDrafts,
  parseUtterance,
} from '../src/core/parser.js';
import { createMemoryStorage, loadLedgerState } from '../src/core/storage.js';

const customers = SEED_CUSTOMERS.map((c) => ({ ...c }));

const CODE_MIXED_CASES = [
  {
    sentence: 'Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi',
    expected: [
      { customerName: 'Ravi', type: 'credit', amount: 500 },
      { customerName: 'Sita', type: 'payment', amount: 200 },
    ],
  },
  {
    sentence: 'Lakshmi khata-lo 350 udhar veseyyi mariyu Anil 150 jama chesadu',
    expected: [
      { customerName: 'Lakshmi', type: 'credit', amount: 350 },
      { customerName: 'Anil', type: 'payment', amount: 150 },
    ],
  },
  {
    sentence: 'Venkat 400 teesukunnadu, aaj ka cash sale 1200 ayyindi',
    expected: [
      { customerName: 'Venkat', type: 'credit', amount: 400 },
      { customerName: null, type: 'sale', amount: 1200 },
    ],
  },
  {
    sentence: 'Dukaan kharcha 250 diesel ki, aur Ravi 300 pay chesadu',
    expected: [
      { customerName: null, type: 'expense', amount: 250 },
      { customerName: 'Ravi', type: 'payment', amount: 300 },
    ],
  },
  {
    sentence: 'Eroju total bikri 2,500 rupees',
    expected: [{ customerName: null, type: 'sale', amount: 2500 }],
  },
  {
    sentence: 'Shop rent 1500 kharchu ayyindi',
    expected: [{ customerName: null, type: 'expense', amount: 1500 }],
  },
  {
    sentence: 'Sita ko 450 baki raayi, Venkat 100 wapas diya',
    expected: [
      { customerName: 'Sita', type: 'credit', amount: 450 },
      { customerName: 'Venkat', type: 'payment', amount: 100 },
    ],
  },
  {
    sentence: 'Anil account-lo ₹750 credit add cheyyi',
    expected: [{ customerName: 'Anil', type: 'credit', amount: 750 }],
  },
  {
    sentence: 'రవి ఖాతాలో 500 యాడ్ చెయ్యి, సీత 200 తిరిగి ఇచ్చింది',
    expected: [
      { customerName: 'Ravi', type: 'credit', amount: 500 },
      { customerName: 'Sita', type: 'payment', amount: 200 },
    ],
  },
  {
    sentence: 'Lakshmi 600 paid via UPI and shop expense 180',
    expected: [
      { customerName: 'Lakshmi', type: 'payment', amount: 600 },
      { customerName: null, type: 'expense', amount: 180 },
    ],
  },
  {
    sentence: 'Ravi account-lo 300 add cheyyi Sita 200 tirigi ichchindi',
    expected: [
      { customerName: 'Ravi', type: 'credit', amount: 300 },
      { customerName: 'Sita', type: 'payment', amount: 200 },
    ],
  },
  {
    sentence: 'mahesh account-lo 450 add cheyyi',
    expected: [{ customerName: 'Mahesh', type: 'credit', amount: 450 }],
  },
];

test('parses at least 10 realistic Telugu-Hindi-English code-mixed sentences accurately', () => {
  assert.ok(CODE_MIXED_CASES.length >= 10);

  for (const testCase of CODE_MIXED_CASES) {
    const result = parseUtterance(testCase.sentence, { customers });
    assert.equal(result.intent, INTENT_TYPES.TRANSACTION, testCase.sentence);
    assert.equal(
      result.transactions.length,
      testCase.expected.length,
      `Expected ${testCase.expected.length} tx for "${testCase.sentence}"`
    );

    testCase.expected.forEach((exp, idx) => {
      const actual = result.transactions[idx];
      assert.equal(actual.customerName, exp.customerName, testCase.sentence);
      assert.equal(actual.type, exp.type, testCase.sentence);
      assert.equal(actual.amount, exp.amount, testCase.sentence);
      assert.equal(actual.validation.valid, true, testCase.sentence);
    });
  }
});

test('recognizes query, confirmation, and rejection intents', () => {
  assert.equal(
    parseUtterance('Who owes me the most?', { customers }).intent,
    INTENT_TYPES.QUERY_TOP_DEBTOR
  );
  assert.equal(
    parseUtterance('andarilo ekkuva baaki evadu', { customers }).intent,
    INTENT_TYPES.QUERY_TOP_DEBTOR
  );
  assert.equal(
    parseUtterance('avunu', { customers }).intent,
    INTENT_TYPES.CONFIRMATION
  );
  assert.equal(
    parseUtterance('అవును', { customers }).intent,
    INTENT_TYPES.CONFIRMATION
  );
  assert.equal(
    parseUtterance('vaddu', { customers }).intent,
    INTENT_TYPES.REJECTION
  );
});

test('amount correction updates pending draft in place without creating extra transactions', () => {
  const initial = parseUtterance(
    'Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi',
    { customers }
  );
  const parsedCorrection = parseUtterance('300 kadu, 500', { customers });
  assert.equal(parsedCorrection.intent, INTENT_TYPES.CORRECTION);

  const applied = applyCorrectionToDrafts(
    initial.transactions,
    parsedCorrection.correction
  );

  assert.equal(applied.applied, true);
  assert.equal(applied.ambiguous, false);
  assert.equal(applied.updatedDrafts.length, 2);
  assert.equal(applied.updatedDrafts[0].customerName, 'Ravi');
  assert.equal(applied.updatedDrafts[0].amount, 500);
  assert.equal(applied.updatedDrafts[1].customerName, 'Sita');
  assert.equal(applied.updatedDrafts[1].amount, 200);
});

test('customer-targeted amount correction disambiguates duplicate amounts', () => {
  const initial = parseUtterance(
    'Ravi account-lo 300 add cheyyi, Sita 300 tirigi ichchindi',
    { customers }
  );

  const untargeted = parseUtterance('300 kadu, 500', { customers });
  const ambiguousResult = applyCorrectionToDrafts(
    initial.transactions,
    untargeted.correction
  );
  assert.equal(ambiguousResult.applied, false);
  assert.equal(ambiguousResult.ambiguous, true);
  assert.equal(ambiguousResult.updatedDrafts[0].amount, 300);
  assert.equal(ambiguousResult.updatedDrafts[1].amount, 300);

  const targeted = parseUtterance('Ravi 300 kadu, 500', { customers });
  const resolvedResult = applyCorrectionToDrafts(
    initial.transactions,
    targeted.correction
  );
  assert.equal(resolvedResult.applied, true);
  assert.equal(resolvedResult.updatedDrafts[0].amount, 500);
  assert.equal(resolvedResult.updatedDrafts[1].amount, 300);
});

test('customer correction updates customer name on pending draft without adding transactions', () => {
  const initial = parseUtterance(
    'Ravi account-lo 500 add cheyyi, Sita 200 tirigi ichchindi',
    { customers }
  );
  const parsedCorrection = parseUtterance('Ravi kadu, Anil', { customers });
  assert.equal(parsedCorrection.intent, INTENT_TYPES.CORRECTION);
  assert.equal(parsedCorrection.correction.kind, 'customer');

  const applied = applyCorrectionToDrafts(
    initial.transactions,
    parsedCorrection.correction
  );
  assert.equal(applied.applied, true);
  assert.equal(applied.updatedDrafts.length, 2);
  assert.equal(applied.updatedDrafts[0].customerName, 'Anil');
  assert.equal(applied.updatedDrafts[0].amount, 500);
  assert.equal(applied.updatedDrafts[1].customerName, 'Sita');
});

test('handles ambiguous corrections safely without mutating drafts', () => {
  const initial = parseUtterance('Ravi account-lo 300 add cheyyi', { customers });

  const missingNewAmount = parseUtterance('300 kadu', { customers });
  const res1 = applyCorrectionToDrafts(initial.transactions, missingNewAmount.correction);
  assert.equal(res1.applied, false);
  assert.equal(res1.ambiguous, true);
  assert.equal(res1.updatedDrafts[0].amount, 300);

  const wrongOldAmount = parseUtterance('999 kadu, 500', { customers });
  const res2 = applyCorrectionToDrafts(initial.transactions, wrongOldAmount.correction);
  assert.equal(res2.applied, false);
  assert.equal(res2.ambiguous, true);

  const missingNewCustomer = parseUtterance('Ravi kadu', { customers });
  const res3 = applyCorrectionToDrafts(initial.transactions, missingNewCustomer.correction);
  assert.equal(res3.applied, false);
  assert.equal(res3.ambiguous, true);

  const unknownTargetCustomer = parseUtterance('Venkat kadu, Anil', { customers });
  const res4 = applyCorrectionToDrafts(initial.transactions, unknownTargetCustomer.correction);
  assert.equal(res4.applied, false);
  assert.equal(res4.ambiguous, true);

  const emptyDraftsRes = applyCorrectionToDrafts([], parseUtterance('300 kadu, 500', { customers }).correction);
  assert.equal(emptyDraftsRes.applied, false);
  assert.equal(emptyDraftsRes.ambiguous, true);
});

test('validates missing customer, missing amount, and ambiguous transaction type without saving to ledger', () => {
  const mem = createMemoryStorage();
  const before = loadLedgerState(mem);

  const missingCustomer = parseUtterance('account-lo 500 add cheyyi', { customers });
  assert.equal(missingCustomer.transactions[0].validation.valid, false);

  const missingAmount = parseUtterance('Ravi account-lo add cheyyi', { customers });
  assert.equal(missingAmount.transactions[0].validation.valid, false);

  const unclearType = parseUtterance('Ravi 500', { customers });
  assert.equal(unclearType.transactions[0].validation.valid, false);
  assert.ok(unclearType.ambiguities.length > 0);

  const after = loadLedgerState(mem);
  assert.deepEqual(after, before);
});

test('recognizes Telugu payment phrases vachindi, ochindi, vachayi, and Telugu script వచ్చింది', () => {
  const mixed = parseUtterance('Ravi ki 500 udhaar, Sita nundi 200 vachindi.', { customers });
  assert.equal(mixed.intent, INTENT_TYPES.TRANSACTION);
  assert.equal(mixed.transactions.length, 2);
  assert.deepEqual(
    mixed.transactions.map((t) => ({ c: t.customerName, t: t.type, a: t.amount, v: t.validation.valid })),
    [
      { c: 'Ravi', t: 'credit', a: 500, v: true },
      { c: 'Sita', t: 'payment', a: 200, v: true },
    ]
  );

  const ochindi = parseUtterance('Ramesh nundi 300 ochindi', { customers });
  assert.equal(ochindi.transactions[0].customerName, 'Ramesh');
  assert.equal(ochindi.transactions[0].type, 'payment');
  assert.equal(ochindi.transactions[0].amount, 300);
  assert.equal(ochindi.transactions[0].validation.valid, true);

  const vachayi = parseUtterance('Anil 250 vachayi', { customers });
  assert.equal(vachayi.transactions[0].type, 'payment');
  assert.equal(vachayi.transactions[0].validation.valid, true);

  const teScript = parseUtterance('లక్ష్మి నుండి 400 వచ్చింది', { customers });
  assert.equal(teScript.transactions[0].customerName, 'Lakshmi');
  assert.equal(teScript.transactions[0].type, 'payment');
  assert.equal(teScript.transactions[0].amount, 400);
  assert.equal(teScript.transactions[0].validation.valid, true);
});

test('rejects negative amounts instead of converting them to positive values', () => {
  const negCredit = parseUtterance('Ravi account-lo -500 add cheyyi.', { customers });
  assert.equal(negCredit.intent, INTENT_TYPES.TRANSACTION);
  assert.equal(negCredit.transactions[0].validation.valid, false);
  assert.notEqual(negCredit.transactions[0].amount, 500);
  assert.ok(negCredit.ambiguities.some((a) => /negative|positive/i.test(a)));

  const negPayment = parseUtterance('Sita -200 tirigi ichchindi', { customers });
  assert.equal(negPayment.transactions[0].validation.valid, false);

  const negCorrection = parseUtterance('300 kadu, -500', { customers });
  assert.equal(negCorrection.intent, INTENT_TYPES.CORRECTION);
  assert.equal(negCorrection.correction.ambiguous, true);
});

test('handles inline self-correction as a fresh transaction when no pending drafts exist', () => {
  const freshAmount = parseUtterance('Ravi account-lo 300 kadu 500 add cheyyi', {
    customers,
    hasPendingDrafts: false,
  });
  assert.equal(freshAmount.intent, INTENT_TYPES.TRANSACTION);
  assert.equal(freshAmount.transactions.length, 1);
  assert.equal(freshAmount.transactions[0].customerName, 'Ravi');
  assert.equal(freshAmount.transactions[0].type, 'credit');
  assert.equal(freshAmount.transactions[0].amount, 500);
  assert.equal(freshAmount.transactions[0].validation.valid, true);

  const freshCustomer = parseUtterance('Ravi kadu Anil account-lo 500 add cheyyi', {
    customers,
    hasPendingDrafts: false,
  });
  assert.equal(freshCustomer.intent, INTENT_TYPES.TRANSACTION);
  assert.equal(freshCustomer.transactions[0].customerName, 'Anil');
  assert.equal(freshCustomer.transactions[0].amount, 500);
  assert.equal(freshCustomer.transactions[0].validation.valid, true);

  // When pending drafts exist, the same phrasing remains a draft correction
  const pendingCorrection = parseUtterance('Ravi account-lo 300 kadu 500 add cheyyi', {
    customers,
    hasPendingDrafts: true,
  });
  assert.equal(pendingCorrection.intent, INTENT_TYPES.CORRECTION);
  assert.equal(pendingCorrection.correction.oldAmount, 300);
  assert.equal(pendingCorrection.correction.newAmount, 500);
});
