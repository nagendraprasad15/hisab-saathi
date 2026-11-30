/**
 * Browser SpeechSynthesis (te-IN) wrapper with visible text fallback.
 */

import { findCustomerByName } from '../core/ledger.js';

export function isSpeechSynthesisSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function formatDraftLineTelugu(draft, customers = []) {
  const matched = draft.customerName
    ? findCustomerByName(customers, draft.customerName)
    : null;
  const displayName = matched?.telName ?? draft.customerName ?? 'దుకాణం';
  const amount = Number(draft.amount || 0);

  switch (draft.type) {
    case 'credit':
      return `${displayName} ఖాతాలో ${amount} రూపాయలు బాకీ యాడ్ చేయాలి`;
    case 'payment':
      return `${displayName} ${amount} రూపాయలు తిరిగి ఇచ్చారు`;
    case 'sale':
      return `${amount} రూపాయలు అమ్మకం నమోదు చేయాలి`;
    case 'expense':
      return `${amount} రూపాయలు ఖర్చు నమోదు చేయాలి`;
    default:
      return `${displayName} ${amount} రూపాయలు`;
  }
}

export function formatDraftLineEnglish(draft) {
  const name = draft.customerName ?? 'Shop Counter';
  const amount = `₹${Number(draft.amount || 0).toLocaleString('en-IN')}`;
  switch (draft.type) {
    case 'credit':
      return `${name} credit ${amount}`;
    case 'payment':
      return `${name} payment ${amount}`;
    case 'sale':
      return `Shop sale ${amount}`;
    case 'expense':
      return `Shop expense ${amount}`;
    default:
      return `${name} ${amount}`;
  }
}

export function formatReadbackScript(drafts = [], customers = []) {
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return {
      speechText: '',
      displayText: '',
    };
  }

  const teParts = drafts.map((d) => formatDraftLineTelugu(d, customers));
  const enParts = drafts.map((d) => formatDraftLineEnglish(d));

  return {
    speechText: `${teParts.join(', ')}. నిర్ధారించడానికి అవును అనండి, వద్దు అంటే రద్దు అవుతుంది.`,
    displayText: `${teParts.join(' • ')} (${enParts.join(' | ')})`,
  };
}

export function formatTopDebtorSpeech(topDebtor) {
  if (!topDebtor?.customer) {
    return 'ఎవరూ బాకీ లేరు.';
  }
  const name = topDebtor.customer.telName ?? topDebtor.customer.name;
  return `${name} అత్యధికంగా ${topDebtor.balance} రూపాయలు బాకీ ఉన్నారు.`;
}

export function speakTelugu(text, { onStart, onEnd, onError } = {}) {
  if (!isSpeechSynthesisSupported() || !text) {
    return {
      supported: false,
      cancel() {},
    };
  }

  const synth = window.speechSynthesis;
  let finished = false;
  let timerId = null;

  const finishOnce = (cb, arg) => {
    if (finished) return;
    finished = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    cb?.(arg);
  };

  try {
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'te-IN';
    utterance.rate = 0.95;

    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    const teluguVoice =
      voices.find((v) => String(v.lang).toLowerCase() === 'te-in') ||
      voices.find((v) => String(v.lang).toLowerCase().startsWith('te'));
    if (teluguVoice) {
      utterance.voice = teluguVoice;
    }

    utterance.onstart = () => {
      onStart?.();
    };
    utterance.onend = () => {
      finishOnce(onEnd);
    };
    utterance.onerror = (event) => {
      finishOnce(onError, event?.error || 'tts-error');
    };

    // Safety fallback in case a mobile browser stalls without firing onend
    const maxWaitMs = Math.min(Math.max(text.length * 90, 3000), 9000);
    timerId = setTimeout(() => {
      finishOnce(onEnd);
    }, maxWaitMs);

    synth.speak(utterance);

    return {
      supported: true,
      cancel() {
        finished = true;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        try {
          synth.cancel();
        } catch {
          // Ignore cancel errors on teardown
        }
      },
    };
  } catch (err) {
    finishOnce(onError, err?.message || 'tts-failed');
    return {
      supported: false,
      cancel() {},
    };
  }
}
