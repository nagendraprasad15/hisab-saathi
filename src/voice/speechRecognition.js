/**
 * Browser Web Speech API wrapper (te-IN).
 * Note: Browser speech recognition is browser- and network/OS-dependent,
 * unlike the offline-capable deterministic parser and localStorage ledger.
 */

export function getSpeechRecognitionConstructor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function mapSpeechError(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'మైక్ అనుమతి నిరాకరించబడింది • Microphone permission denied. Allow mic access in Chrome settings or use text fallback.';
    case 'no-speech':
      return 'మాట వినిపించలేదు • No speech detected. Please speak again or type below.';
    case 'audio-capture':
      return 'మైక్రోఫోన్ కనుగొనబడలేదు • No microphone found on this device.';
    case 'network':
      return 'స్పీచ్ సర్వీస్ నెట్‌వర్క్ లోపం • Speech recognition requires browser service connectivity. Use text fallback.';
    case 'language-not-supported':
      return 'te-IN భాష మద్దతు లేదు • Telugu (te-IN) speech model unavailable in this browser. Use text fallback.';
    case 'aborted':
      return 'రికార్డింగ్ ఆపబడింది • Listening stopped.';
    default:
      return `వాయిస్ లోపం (${errorCode || 'unknown'}) • Speech error. Use text fallback.`;
  }
}

export function createTeluguRecognizer({
  onStart,
  onInterim,
  onFinal,
  onError,
  onEnd,
} = {}) {
  const SpeechRec = getSpeechRecognitionConstructor();
  if (!SpeechRec) {
    return null;
  }

  const recognition = new SpeechRec();
  recognition.lang = 'te-IN';
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  let finalized = false;
  let intentionallyAborted = false;

  recognition.onstart = () => {
    finalized = false;
    intentionallyAborted = false;
    onStart?.();
  };

  recognition.onresult = (event) => {
    let interimText = '';
    let finalText = '';

    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) {
        finalText += text;
      } else {
        interimText += text;
      }
    }

    if (interimText.trim()) {
      onInterim?.(interimText.trim());
    }
    if (finalText.trim()) {
      finalized = true;
      onFinal?.(finalText.trim());
    }
  };

  recognition.onerror = (event) => {
    if (intentionallyAborted && event?.error === 'aborted') {
      return;
    }
    onError?.(mapSpeechError(event?.error), event?.error);
  };

  recognition.onend = () => {
    onEnd?.(finalized, { intentionallyAborted });
  };

  return {
    start() {
      intentionallyAborted = false;
      recognition.start();
    },
    stop() {
      recognition.stop();
    },
    abort() {
      intentionallyAborted = true;
      recognition.abort();
    },
  };
}
