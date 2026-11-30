/**
 * Pure deterministic parser module for Hisab Saathi (offline-capable).
 * Converts Telugu-Hindi-English code-mixed and Telugu-script utterances into
 * validated structured transaction drafts, queries, or draft corrections.
 *
 * This module has zero side effects and never writes to ledger storage.
 */

import {
  findCustomerByName,
  validateTransactionDraft,
} from './ledger.js';

export const INTENT_TYPES = Object.freeze({
  TRANSACTION: 'transaction',
  QUERY_TOP_DEBTOR: 'query_top_debtor',
  CORRECTION: 'correction',
  CONFIRMATION: 'confirmation',
  REJECTION: 'rejection',
  UNKNOWN: 'unknown',
});

const KNOWN_CUSTOMER_ALIASES = Object.freeze([
  { name: 'Ravi', aliases: ['ravi', 'రవి'] },
  { name: 'Sita', aliases: ['sita', 'seetha', 'seeta', 'సీత'] },
  { name: 'Lakshmi', aliases: ['lakshmi', 'laxmi', 'లక్ష్మి'] },
  { name: 'Venkat', aliases: ['venkat', 'venkatesh', 'వెంకట్'] },
  { name: 'Anil', aliases: ['anil', 'అనిల్'] },
]);

const NON_CUSTOMER_WORDS = new Set([
  'account', 'account-lo', 'khata', 'khata-lo', 'khatalo', 'lo', 'ki', 'ko', 'ne', 'nundi',
  'credit', 'payment', 'paid', 'pay', 'sale', 'sales', 'expense', 'expenses',
  'add', 'cheyyi', 'cheyi', 'chesadu', 'chesindi', 'ichchindi', 'ichadu', 'icchindi',
  'tirigi', 'udhar', 'udhaar', 'baaki', 'baki', 'jama', 'diya', 'liya', 'wapas',
  'vachindi', 'vacchindi', 'ochindi', 'occhindi', 'vachayi', 'ochayi',
  'kharcha', 'kharchu', 'kharch', 'bikri', 'ammakam', 'ammanu', 'rupees', 'rs',
  'today', 'eroju', 'aaj', 'total', 'shop', 'dukaan', 'counter', 'cash', 'upi',
  'rent', 'diesel', 'petrol', 'bill', 'via', 'for', 'and', 'mariyu', 'aur',
  'kadu', 'kaadu', 'nahi', 'not', 'avunu', 'yes', 'no', 'who', 'owes', 'most',
  'amount', 'money', 'dabbulu', 'veseyyi', 'veyyi', 'raayi', 'rayi', 'ayyindi',
]);

const QUERY_PATTERNS = [
  /who\s+owes\s+(?:me\s+)?(?:the\s+)?most/i,
  /highest\s+(?:balance|due|pending|debt)/i,
  /top\s+debtor/i,
  /(?:ekkuva|andarilo|sabse\s+zyada).*(?:baaki|baki|udhar|owes|dues)/i,
  /(?:baaki|baki).*(?:ekkuva|evadu|evaru|kiska)/i,
  /ఎవరు\s*ఎక్కువ\s*బాకీ|ఎక్కువ\s*బాకీ\s*ఎవరు|అందరిలో\s*ఎక్కువ/,
];

const CONFIRMATION_PATTERN =
  /^(?:avunu|avnu|haa?n?|yes|confirm|ok|okay|sare|సరే|అవును)[\s.!?,]*$/i;

const REJECTION_PATTERN =
  /^(?:vaddu|vaddhu|cancel|no|nahi|stop|వద్దు|కాదు)[\s.!?,]*$/i;

const CORRECTION_MARKER_PATTERN =
  /(?:\b(?:kadu|kaadu|kadhu|nahi|instead|wrong|tappu|marchu|change)\b|కాదు|మార్చు|తప్పు|\bnot\s+(?:₹?\s*\d[\d,]*|[a-zA-Z\u0C00-\u0C7F]+)\b)/i;

const CREDIT_PATTERN =
  /(?:account[\s-]*lo|khata[\s-]*lo|khatalo|\bkhata\b|\budhaa?r\b|\bbaa?ki\b|\bcredit\b|\badd\s*(?:cheyyi|cheyi)?\b|\bveseyyi\b|\bveyyi\b|\braayi\b|\brayi\b|\brasuko\b|\bteesu?kunna(?:du|di)\b|\bteeskunna(?:du|di)\b|\bliya\b|ఖాతాలో|ఖాతా|బాకీ|అప్పు|యాడ్|తీసుకున్నాడు|తీసుకుంది|వేయి|రాయి)/i;

const PAYMENT_PATTERN =
  /(?:\btirigi\b|\bichchindi\b|\bicchindi\b|\bichindi\b|\bichadu\b|\bichcharu\b|\bvach(?:ch)?indi\b|\boch(?:ch)?indi\b|\bvach(?:ch)?ayi\b|\boch(?:ch)?ayi\b|\bpay\s*(?:chesindi|chesadu|cheyyi)?\b|\bpaid\b|\bpayment\b|\breceived\b|\bjama\b|\bdiya\b|\bdiye\b|\bwapas\b|\bkatindi\b|\bkattadu\b|తిరిగి|ఇచ్చింది|ఇచ్చాడు|చెల్లించింది|జమ|వచ్చింది|వచ్చాయి)/i;

const SALE_PATTERN =
  /(?:\bsales?\b|\bsold\b|\bammakam\b|\bammanu\b|\bammamu\b|\bbikri\b|\bgalla\b|అమ్మకం|అమ్మాను|బిక్రీ)/i;

const EXPENSE_PATTERN =
  /(?:\bexpenses?\b|\bkharchu\b|\bkharcha\b|\bkharch\b|\brent\b|\bdiesel\b|\bpetrol\b|\btransport\b|\bcoolie\b|\bkonnanu\b|\bspent\b|ఖర్చులు?|కొన్నాను|బిల్లు)/i;

function buildCustomerLookup(customers = []) {
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const entries = KNOWN_CUSTOMER_ALIASES.map((entry) => ({
    name: entry.name,
    id: entry.name.toLowerCase(),
    aliases: [...entry.aliases],
  }));

  for (const c of safeCustomers) {
    if (!c?.name) continue;
    const existing = entries.find(
      (e) => e.name.toLowerCase() === c.name.toLowerCase()
    );
    const extraAliases = [c.name.toLowerCase()];
    if (c.telName) extraAliases.push(c.telName.toLowerCase());
    if (existing) {
      for (const alias of extraAliases) {
        if (!existing.aliases.includes(alias)) existing.aliases.push(alias);
      }
      if (c.id) existing.id = c.id;
    } else {
      entries.push({
        name: c.name,
        id: c.id ?? c.name.toLowerCase(),
        aliases: extraAliases,
      });
    }
  }

  return entries;
}

function findCustomersMentioned(text, lookup) {
  const lower = text.toLowerCase();
  const matches = [];

  for (const entry of lookup) {
    for (const alias of entry.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const isAscii = /^[a-z0-9_-]+$/i.test(alias);
      const regex = isAscii
        ? new RegExp(`\\b${escaped}\\b`, 'i')
        : new RegExp(escaped, 'i');
      const m = regex.exec(lower);
      if (m) {
        matches.push({
          name: entry.name,
          id: entry.id,
          index: m.index,
        });
        break;
      }
    }
  }

  return matches.sort((a, b) => a.index - b.index);
}

function extractFallbackCustomerName(clause) {
  const pattern =
    /\b([A-Za-z\u0C00-\u0C7F]{2,20})\s+(?:account[\s-]*lo|khata[\s-]*lo|ki|ko|ne|nundi|paid|gave|took|tirigi|ichchindi|ichadu|vachindi|vacchindi|ochindi|teesukunnadu|teesukundi)\b/i;
  const match = pattern.exec(clause);
  if (match) {
    const raw = match[1];
    if (!NON_CUSTOMER_WORDS.has(raw.toLowerCase())) {
      return /^[a-z]+$/i.test(raw)
        ? raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()
        : raw;
    }
  }
  return null;
}

function extractNumbers(text) {
  const results = [];
  const regex = /(?:(-)\s*)?(?:₹|rs\.?\s*)?(?:(-)\s*)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,2})?)/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const isNegative = Boolean(match[1] || match[2]);
    const magnitude = Number(match[3].replace(/,/g, ''));
    if (Number.isFinite(magnitude) && magnitude > 0) {
      results.push({
        value: isNegative ? -magnitude : magnitude,
        isNegative,
        index: match.index,
        raw: match[0],
      });
    }
  }
  return results;
}

function detectTransactionType(clause) {
  const hasCredit = CREDIT_PATTERN.test(clause);
  const hasPayment = PAYMENT_PATTERN.test(clause);
  const hasSale = SALE_PATTERN.test(clause);
  const hasExpense = EXPENSE_PATTERN.test(clause);

  const hits = [
    hasCredit ? 'credit' : null,
    hasPayment ? 'payment' : null,
    hasSale ? 'sale' : null,
    hasExpense ? 'expense' : null,
  ].filter(Boolean);

  if (hits.length === 1) {
    return { type: hits[0], ambiguous: false };
  }

  if (hits.length === 0) {
    return { type: null, ambiguous: true };
  }

  // "pay" in "paid for diesel/rent" -> expense; "tirigi ichchindi" with "khata" -> payment takes precedence
  if (hasExpense && !hasCredit && !hasSale) {
    return { type: 'expense', ambiguous: false };
  }
  if (hasPayment && !hasSale && !hasExpense) {
    return { type: 'payment', ambiguous: false };
  }

  return { type: null, ambiguous: true };
}

function splitIntoClauses(text, lookup) {
  const explicitParts = text
    .split(/(?:(?:(?<!\d),|,(?!\d)|[;\n])+|\b(?:and|mariyu|tarvata|inka|aur|phir)\b|మరియు|తర్వాత|ఇంకా)/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const finalClauses = [];

  for (const part of explicitParts) {
    const numbers = extractNumbers(part);
    const mentioned = findCustomersMentioned(part, lookup);

    // If one unpunctuated part clearly has two distinct customer+amount clauses, split before the 2nd customer.
    if (numbers.length >= 2 && mentioned.length >= 2 && mentioned[1].index > numbers[0].index) {
      const splitAt = mentioned[1].index;
      const first = part.slice(0, splitAt).trim();
      const second = part.slice(splitAt).trim();
      if (first) finalClauses.push(first);
      if (second) finalClauses.push(second);
    } else {
      finalClauses.push(part);
    }
  }

  return finalClauses;
}

function parseCorrection(text, lookup) {
  const mentionedCustomers = findCustomersMentioned(text, lookup);
  const numbers = extractNumbers(text);

  // Customer correction: e.g. "Ravi kadu, Anil" / "not Ravi, Anil" / "రవి కాదు అనిల్"
  const customerSwapPattern =
    /([A-Za-z\u0C00-\u0C7F]+)\s+(?:kadu|kaadu|kadhu|nahi|badulu|కాదు|బదులు)\s*,?\s*([A-Za-z\u0C00-\u0C7F]+)/i;
  const notCustomerSwapPattern =
    /\bnot\s+([A-Za-z\u0C00-\u0C7F]+)\s*,?\s*(?:it'?s\s+|make\s+it\s+)?([A-Za-z\u0C00-\u0C7F]+)/i;

  if (mentionedCustomers.length >= 2 && numbers.length === 0) {
    return {
      intent: INTENT_TYPES.CORRECTION,
      transcript: text,
      correction: {
        kind: 'customer',
        oldCustomerName: mentionedCustomers[0].name,
        newCustomerName: mentionedCustomers[1].name,
        ambiguous: false,
        reason: null,
      },
      transactions: [],
      ambiguities: [],
    };
  }

  const swapMatch = customerSwapPattern.exec(text) || notCustomerSwapPattern.exec(text);
  if (swapMatch && numbers.length === 0) {
    const leftToken = swapMatch[1].trim();
    const rightToken = swapMatch[2].trim();
    const leftMatch = findCustomersMentioned(leftToken, lookup)[0];
    const rightMatch = findCustomersMentioned(rightToken, lookup)[0];
    const oldCustomerName = leftMatch?.name ?? (NON_CUSTOMER_WORDS.has(leftToken.toLowerCase()) ? null : leftToken);
    const newCustomerName = rightMatch?.name ?? (NON_CUSTOMER_WORDS.has(rightToken.toLowerCase()) ? null : rightToken);

    if (oldCustomerName && newCustomerName) {
      return {
        intent: INTENT_TYPES.CORRECTION,
        transcript: text,
        correction: {
          kind: 'customer',
          oldCustomerName,
          newCustomerName,
          ambiguous: false,
          reason: null,
        },
        transactions: [],
        ambiguities: [],
      };
    }
  }

  // Amount correction: e.g. "300 kadu, 500" / "Ravi 300 kadu 500" / "300 కాదు, 500"
  if (numbers.length >= 2) {
    if (numbers[1].isNegative || numbers[1].value <= 0) {
      return {
        intent: INTENT_TYPES.CORRECTION,
        transcript: text,
        correction: {
          kind: 'amount',
          targetCustomerName: mentionedCustomers[0]?.name ?? null,
          oldAmount: numbers[0].value,
          newAmount: numbers[1].value,
          ambiguous: true,
          reason: 'Replacement amount must be a positive number.',
        },
        transactions: [],
        ambiguities: ['Replacement amount must be a positive number.'],
      };
    }

    return {
      intent: INTENT_TYPES.CORRECTION,
      transcript: text,
      correction: {
        kind: 'amount',
        targetCustomerName: mentionedCustomers[0]?.name ?? null,
        oldAmount: numbers[0].value,
        newAmount: numbers[1].value,
        ambiguous: false,
        reason: null,
      },
      transactions: [],
      ambiguities: [],
    };
  }

  // Single number + correction marker -> e.g., "500 kadu" (missing new amount) or "change to 500"
  if (numbers.length === 1) {
    const isDirectReplace = /\b(?:change\s+(?:amount\s+)?to|make\s+it|marchu)\b|మార్చు/i.test(text);
    if (isDirectReplace) {
      if (numbers[0].isNegative || numbers[0].value <= 0) {
        return {
          intent: INTENT_TYPES.CORRECTION,
          transcript: text,
          correction: {
            kind: 'amount',
            targetCustomerName: mentionedCustomers[0]?.name ?? null,
            oldAmount: null,
            newAmount: numbers[0].value,
            ambiguous: true,
            reason: 'Replacement amount must be a positive number.',
          },
          transactions: [],
          ambiguities: ['Replacement amount must be a positive number.'],
        };
      }
      return {
        intent: INTENT_TYPES.CORRECTION,
        transcript: text,
        correction: {
          kind: 'amount',
          targetCustomerName: mentionedCustomers[0]?.name ?? null,
          oldAmount: null,
          newAmount: numbers[0].value,
          ambiguous: false,
          reason: null,
        },
        transactions: [],
        ambiguities: [],
      };
    }

    return {
      intent: INTENT_TYPES.CORRECTION,
      transcript: text,
      correction: {
        kind: 'amount',
        targetCustomerName: mentionedCustomers[0]?.name ?? null,
        oldAmount: numbers[0].value,
        newAmount: null,
        ambiguous: true,
        reason: 'Replacement amount is missing. Say e.g. "300 kadu, 500".',
      },
      transactions: [],
      ambiguities: ['Replacement amount is missing.'],
    };
  }

  // Correction marker with only 1 or 0 customer names and 0 numbers -> ambiguous
  return {
    intent: INTENT_TYPES.CORRECTION,
    transcript: text,
    correction: {
      kind: 'unknown',
      targetCustomerName: mentionedCustomers[0]?.name ?? null,
      ambiguous: true,
      reason: 'Correction is ambiguous. Specify both old and new amount or customer.',
    },
    transactions: [],
    ambiguities: ['Correction is ambiguous. Specify both old and new amount or customer.'],
  };
}

function stripInlineSelfCorrection(text) {
  let cleaned = text.replace(
    /(?:₹|rs\.?\s*)?-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s*(?:kadu|kaadu|kadhu|nahi|కాదు)\s*,?\s*(?=(?:₹|rs\.?\s*)?-?\d)/gi,
    ''
  );
  cleaned = cleaned.replace(
    /([A-Za-z\u0C00-\u0C7F]+)\s+(?:kadu|kaadu|kadhu|nahi|badulu|కాదు|బదులు)\s*,?\s*(?=[A-Za-z\u0C00-\u0C7F]+)/gi,
    ''
  );
  return cleaned.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Parses a transcript into structured intent, validated transaction drafts,
 * query intent, or draft correction instructions.
 */
export function parseUtterance(transcript, options = {}) {
  const text = String(transcript ?? '').trim();
  const customers = Array.isArray(options.customers) ? options.customers : [];
  const hasPendingDrafts = Boolean(options.hasPendingDrafts);
  const lookup = buildCustomerLookup(customers);

  if (!text) {
    return {
      intent: INTENT_TYPES.UNKNOWN,
      transcript: '',
      transactions: [],
      ambiguities: ['Empty utterance'],
    };
  }

  if (QUERY_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      intent: INTENT_TYPES.QUERY_TOP_DEBTOR,
      transcript: text,
      transactions: [],
      ambiguities: [],
    };
  }

  if (CONFIRMATION_PATTERN.test(text)) {
    return {
      intent: INTENT_TYPES.CONFIRMATION,
      transcript: text,
      transactions: [],
      ambiguities: [],
    };
  }

  if (REJECTION_PATTERN.test(text)) {
    return {
      intent: INTENT_TYPES.REJECTION,
      transcript: text,
      transactions: [],
      ambiguities: [],
    };
  }

  let parseText = text;
  const hasTxKeyword =
    CREDIT_PATTERN.test(text) ||
    PAYMENT_PATTERN.test(text) ||
    SALE_PATTERN.test(text) ||
    EXPENSE_PATTERN.test(text);
  if (CORRECTION_MARKER_PATTERN.test(text)) {
    const inlineCleaned =
      !hasPendingDrafts && hasTxKeyword
        ? stripInlineSelfCorrection(text)
        : text;
    if (inlineCleaned === text) {
      return parseCorrection(text, lookup);
    }
    parseText = inlineCleaned;
  }

  const clauses = splitIntoClauses(parseText, lookup);
  const transactions = [];
  const ambiguities = [];

  for (const clause of clauses) {
    const mentioned = findCustomersMentioned(clause, lookup);
    const fallbackName = mentioned.length === 0 ? extractFallbackCustomerName(clause) : null;
    const customerMatch = mentioned[0] ?? (fallbackName ? { name: fallbackName, id: fallbackName.toLowerCase() } : null);
    const matchedSeed = customerMatch ? findCustomerByName(customers, customerMatch.name) : null;

    const numbers = extractNumbers(clause);
    const hasNegative = numbers.some((n) => n.isNegative);
    const amount = numbers.length === 1 ? numbers[0].value : null;
    if (numbers.length > 1) {
      ambiguities.push(`Multiple numbers found in "${clause}".`);
    }
    if (hasNegative) {
      ambiguities.push(`Negative amount is not allowed in "${clause}".`);
    }

    const { type, ambiguous: typeAmbiguous } = detectTransactionType(clause);
    if (typeAmbiguous) {
      ambiguities.push(`Transaction type unclear in "${clause}".`);
    }

    const draft = {
      customerId: matchedSeed?.id ?? customerMatch?.id ?? null,
      customerName: matchedSeed?.name ?? customerMatch?.name ?? null,
      type,
      amount: numbers.length > 1 ? null : amount,
      note: clause,
    };

    const validation = validateTransactionDraft(draft);
    if (!validation.valid) {
      for (const err of validation.errors) {
        if (!ambiguities.includes(err)) ambiguities.push(err);
      }
    }

    transactions.push({
      ...draft,
      validation,
    });
  }

  if (transactions.length === 0) {
    return {
      intent: INTENT_TYPES.UNKNOWN,
      transcript: text,
      transactions: [],
      ambiguities: ['Could not extract any transaction from speech.'],
    };
  }

  return {
    intent: INTENT_TYPES.TRANSACTION,
    transcript: text,
    transactions,
    ambiguities,
  };
}

/**
 * Applies a parsed correction to pending drafts only.
 * Never creates new transactions and never mutates drafts on ambiguous input.
 */
export function applyCorrectionToDrafts(pendingDrafts = [], correction) {
  if (!Array.isArray(pendingDrafts) || pendingDrafts.length === 0) {
    return {
      applied: false,
      ambiguous: true,
      changedIndex: null,
      updatedDrafts: pendingDrafts,
      message: 'No pending drafts to correct.',
    };
  }

  if (!correction || correction.ambiguous) {
    return {
      applied: false,
      ambiguous: true,
      changedIndex: null,
      updatedDrafts: pendingDrafts,
      message: correction?.reason ?? 'Ambiguous correction; specify what to change.',
    };
  }

  if (correction.kind === 'amount') {
    if (!Number.isFinite(correction.newAmount) || correction.newAmount <= 0) {
      return {
        applied: false,
        ambiguous: true,
        changedIndex: null,
        updatedDrafts: pendingDrafts,
        message: 'Replacement amount must be a positive number.',
      };
    }

    const candidateIndices = [];
    pendingDrafts.forEach((draft, idx) => {
      const matchesCustomer =
        !correction.targetCustomerName ||
        String(draft.customerName ?? '').toLowerCase() ===
          correction.targetCustomerName.toLowerCase();
      const matchesOldAmount =
        correction.oldAmount === null || Number(draft.amount) === Number(correction.oldAmount);

      if (matchesCustomer && matchesOldAmount) {
        candidateIndices.push(idx);
      }
    });

    if (candidateIndices.length === 0) {
      return {
        applied: false,
        ambiguous: true,
        changedIndex: null,
        updatedDrafts: pendingDrafts,
        message: `Could not find matching pending entry for ${
          correction.oldAmount ?? correction.targetCustomerName ?? 'correction'
        }.`,
      };
    }

    if (candidateIndices.length > 1) {
      return {
        applied: false,
        ambiguous: true,
        changedIndex: null,
        updatedDrafts: pendingDrafts,
        message: 'Multiple pending entries match; mention the customer name too.',
      };
    }

    const targetIdx = candidateIndices[0];
    const updatedDrafts = pendingDrafts.map((draft, idx) => {
      if (idx !== targetIdx) return draft;
      const next = { ...draft, amount: correction.newAmount };
      return { ...next, validation: validateTransactionDraft(next) };
    });

    return {
      applied: true,
      ambiguous: false,
      changedIndex: targetIdx,
      updatedDrafts,
      message: `Updated ${updatedDrafts[targetIdx].customerName ?? 'entry'} amount to ₹${correction.newAmount}.`,
    };
  }

  if (correction.kind === 'customer') {
    const candidateIndices = [];
    pendingDrafts.forEach((draft, idx) => {
      if (
        String(draft.customerName ?? '').toLowerCase() ===
        String(correction.oldCustomerName ?? '').toLowerCase()
      ) {
        candidateIndices.push(idx);
      }
    });

    if (candidateIndices.length === 0) {
      return {
        applied: false,
        ambiguous: true,
        changedIndex: null,
        updatedDrafts: pendingDrafts,
        message: `Customer "${correction.oldCustomerName}" not found in pending drafts.`,
      };
    }

    if (candidateIndices.length > 1) {
      return {
        applied: false,
        ambiguous: true,
        changedIndex: null,
        updatedDrafts: pendingDrafts,
        message: `Multiple entries match "${correction.oldCustomerName}".`,
      };
    }

    const targetIdx = candidateIndices[0];
    const updatedDrafts = pendingDrafts.map((draft, idx) => {
      if (idx !== targetIdx) return draft;
      const next = {
        ...draft,
        customerName: correction.newCustomerName,
        customerId: correction.newCustomerName.toLowerCase(),
      };
      return { ...next, validation: validateTransactionDraft(next) };
    });

    return {
      applied: true,
      ambiguous: false,
      changedIndex: targetIdx,
      updatedDrafts,
      message: `Updated customer from ${correction.oldCustomerName} to ${correction.newCustomerName}.`,
    };
  }

  return {
    applied: false,
    ambiguous: true,
    changedIndex: null,
    updatedDrafts: pendingDrafts,
    message: 'Unsupported or ambiguous correction.',
  };
}
