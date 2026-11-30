/**
 * Pure confirmation state machine for Hisab Saathi.
 * States: idle -> pending -> readback -> confirmation_listening -> confirmed | cancelled
 *
 * Guarantees:
 * - Voice confirmation ("avunu") is accepted ONLY in confirmation_listening.
 * - Edits/corrections invalidate prior readback and require fresh readback + confirmation.
 * - Multiple pending drafts commit atomically as one batch (no partial commits).
 * - Duplicate confirmation (voice or button) cannot create duplicate ledger entries.
 */

import {
  commitConfirmedTransactions,
  findCustomerByName,
  validateTransactionDraft,
} from './ledger.js';
import { applyCorrectionToDrafts } from './parser.js';
import { commitBatchToStorage } from './storage.js';

export const CONFIRMATION_STATES = Object.freeze({
  IDLE: 'idle',
  PENDING: 'pending',
  READBACK: 'readback',
  CONFIRMATION_LISTENING: 'confirmation_listening',
  CONFIRMED: 'confirmed',
  CANCELLED: 'cancelled',
});

let requestCounter = 0;
export function createBatchRequestId(prefix = 'batch') {
  requestCounter += 1;
  return `${prefix}-${Date.now()}-${requestCounter}`;
}

export function createInitialConfirmationState() {
  return {
    status: CONFIRMATION_STATES.IDLE,
    pendingDrafts: [],
    batchRequestId: null,
    revision: 0,
    lastSavedBatch: [],
    error: null,
    notice: null,
  };
}

export function validateBatchDrafts(drafts = []) {
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return { valid: false, errors: ['No pending transactions to confirm.'] };
  }

  const normalized = drafts.map((draft) => ({
    ...draft,
    validation: validateTransactionDraft(draft),
  }));
  const invalidEntries = normalized.filter((d) => !d.validation.valid);

  if (invalidEntries.length > 0) {
    return {
      valid: false,
      drafts: normalized,
      errors: invalidEntries.flatMap((d) => d.validation.errors),
    };
  }

  return {
    valid: true,
    drafts: normalized,
    errors: [],
  };
}

export function loadDraftsIntoMachine(_state, drafts = [], batchRequestId = createBatchRequestId()) {
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return {
      ...createInitialConfirmationState(),
      error: 'No transaction drafts found.',
    };
  }

  const checked = validateBatchDrafts(drafts);
  return {
    status: checked.valid ? CONFIRMATION_STATES.READBACK : CONFIRMATION_STATES.PENDING,
    pendingDrafts: checked.drafts,
    batchRequestId,
    revision: 1,
    lastSavedBatch: [],
    error: checked.valid ? null : checked.errors.join(' '),
    notice: checked.valid
      ? 'Drafts ready for readback and confirmation.'
      : 'Fix invalid draft fields before confirming.',
  };
}

export function startReadback(state) {
  const checked = validateBatchDrafts(state.pendingDrafts);
  if (!checked.valid) {
    return {
      ...state,
      status: state.pendingDrafts.length > 0 ? CONFIRMATION_STATES.PENDING : CONFIRMATION_STATES.IDLE,
      error: checked.errors.join(' '),
    };
  }
  return {
    ...state,
    status: CONFIRMATION_STATES.READBACK,
    pendingDrafts: checked.drafts,
    error: null,
  };
}

export function enterConfirmationListening(state) {
  const checked = validateBatchDrafts(state.pendingDrafts);
  if (!checked.valid) {
    return {
      ...state,
      status: state.pendingDrafts.length > 0 ? CONFIRMATION_STATES.PENDING : CONFIRMATION_STATES.IDLE,
      error: checked.errors.join(' '),
    };
  }
  if (
    state.status !== CONFIRMATION_STATES.READBACK &&
    state.status !== CONFIRMATION_STATES.PENDING
  ) {
    return state;
  }
  return {
    ...state,
    status: CONFIRMATION_STATES.CONFIRMATION_LISTENING,
    pendingDrafts: checked.drafts,
    error: null,
    notice: 'Listening for confirmation ("avunu" / "అవును" or "vaddu" / "వద్దు").',
  };
}

export function editPendingDraft(
  state,
  { index, customerName, amount, customers = [] },
  nextBatchRequestId = createBatchRequestId()
) {
  if (!Array.isArray(state.pendingDrafts) || index < 0 || index >= state.pendingDrafts.length) {
    return {
      ...state,
      error: 'Draft index out of range.',
    };
  }

  const updatedDrafts = state.pendingDrafts.map((draft, idx) => {
    if (idx !== index) return draft;

    const next = { ...draft };
    if (customerName !== undefined) {
      const cleanName = String(customerName).trim();
      const matched = findCustomerByName(customers, cleanName);
      next.customerName = matched?.name ?? (cleanName || null);
      next.customerId = matched?.id ?? (cleanName ? cleanName.toLowerCase() : null);
    }
    if (amount !== undefined) {
      const parsedAmount = Number(amount);
      next.amount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : null;
    }
    return {
      ...next,
      validation: validateTransactionDraft(next),
    };
  });

  const checked = validateBatchDrafts(updatedDrafts);
  return {
    ...state,
    status: checked.valid ? CONFIRMATION_STATES.READBACK : CONFIRMATION_STATES.PENDING,
    pendingDrafts: checked.drafts,
    batchRequestId: nextBatchRequestId,
    revision: state.revision + 1,
    error: checked.valid ? null : checked.errors.join(' '),
    notice: checked.valid
      ? 'Draft edited. Reading back updated entries for fresh confirmation.'
      : 'Draft edited, but still needs valid fields before confirmation.',
  };
}

export function applyVoiceCorrectionToMachine(
  state,
  correction,
  nextBatchRequestId = createBatchRequestId()
) {
  if (state.pendingDrafts.length === 0) {
    return {
      ...state,
      error: 'No pending drafts to correct.',
    };
  }

  const result = applyCorrectionToDrafts(state.pendingDrafts, correction);
  if (!result.applied) {
    return {
      ...state,
      status: CONFIRMATION_STATES.PENDING,
      error: result.message,
      notice: null,
    };
  }

  const checked = validateBatchDrafts(result.updatedDrafts);
  return {
    ...state,
    status: checked.valid ? CONFIRMATION_STATES.READBACK : CONFIRMATION_STATES.PENDING,
    pendingDrafts: checked.drafts,
    batchRequestId: nextBatchRequestId,
    revision: state.revision + 1,
    error: checked.valid ? null : checked.errors.join(' '),
    notice: `${result.message} Reading back updated entries for confirmation.`,
  };
}

export function cancelConfirmation(state, reason = 'Cancelled by user.') {
  return {
    status: CONFIRMATION_STATES.CANCELLED,
    pendingDrafts: [],
    batchRequestId: null,
    revision: state.revision + 1,
    lastSavedBatch: state.lastSavedBatch,
    error: null,
    notice: reason,
  };
}

export function handleConfirmationListeningError(state, errorMessage) {
  if (state.pendingDrafts.length === 0) {
    return {
      ...createInitialConfirmationState(),
      error: errorMessage,
    };
  }
  return {
    ...state,
    status: CONFIRMATION_STATES.PENDING,
    error: errorMessage,
    notice: 'Confirmation listening stopped. Use the Confirm button or tap Listen again.',
  };
}

/**
 * Commits pending drafts to ledger atomically.
 * - source: 'voice' | 'button'
 * - 'voice' confirmation is rejected unless state.status === CONFIRMATION_LISTENING.
 */
export function confirmPendingBatch({
  confirmationState,
  ledgerState,
  storageBackend = null,
  source = 'button',
  now = new Date().toISOString(),
}) {
  if (source === 'voice' && confirmationState.status !== CONFIRMATION_STATES.CONFIRMATION_LISTENING) {
    return {
      committed: false,
      duplicate: false,
      ignoredOutsideActiveState: true,
      confirmationState,
      ledgerState,
      message: 'Voice confirmation ignored because confirmation listening is not active.',
    };
  }

  if (
    confirmationState.status === CONFIRMATION_STATES.CONFIRMED ||
    confirmationState.status === CONFIRMATION_STATES.CANCELLED ||
    confirmationState.status === CONFIRMATION_STATES.IDLE
  ) {
    return {
      committed: false,
      duplicate: confirmationState.status === CONFIRMATION_STATES.CONFIRMED,
      ignoredOutsideActiveState: true,
      confirmationState,
      ledgerState,
      message: 'No active pending batch to confirm.',
    };
  }

  const checked = validateBatchDrafts(confirmationState.pendingDrafts);
  if (!checked.valid) {
    return {
      committed: false,
      duplicate: false,
      ignoredOutsideActiveState: false,
      confirmationState: {
        ...confirmationState,
        status: CONFIRMATION_STATES.PENDING,
        error: checked.errors.join(' '),
      },
      ledgerState,
      message: `Cannot commit batch: ${checked.errors.join(' ')}`,
    };
  }

  const commitResult = storageBackend
    ? commitBatchToStorage(
        {
          drafts: checked.drafts,
          requestId: confirmationState.batchRequestId,
          now,
        },
        storageBackend
      )
    : commitConfirmedTransactions({
        existingCustomers: ledgerState.customers,
        existingTransactions: ledgerState.transactions,
        drafts: checked.drafts,
        requestId: confirmationState.batchRequestId,
        now,
      });

  if (commitResult.duplicate) {
    return {
      committed: false,
      duplicate: true,
      ignoredOutsideActiveState: false,
      confirmationState: {
        ...confirmationState,
        status: CONFIRMATION_STATES.CONFIRMED,
        pendingDrafts: [],
        batchRequestId: null,
        error: null,
        notice: 'Duplicate confirmation blocked; transactions already saved.',
      },
      ledgerState: commitResult.ledgerState ?? ledgerState,
      message: 'Duplicate confirmation blocked; transactions already saved.',
    };
  }

  const nextLedgerState = commitResult.ledgerState ?? {
    customers: commitResult.customers,
    transactions: commitResult.transactions,
  };

  const nextConfirmationState = {
    status: CONFIRMATION_STATES.CONFIRMED,
    pendingDrafts: [],
    batchRequestId: null,
    revision: confirmationState.revision + 1,
    lastSavedBatch: commitResult.saved,
    error: null,
    notice: `${commitResult.saved.length} transaction(s) confirmed and saved.`,
  };

  return {
    committed: true,
    duplicate: false,
    ignoredOutsideActiveState: false,
    confirmationState: nextConfirmationState,
    ledgerState: nextLedgerState,
    message: nextConfirmationState.notice,
  };
}
