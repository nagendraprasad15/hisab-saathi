import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateCustomerBalances,
  calculateShopSummary,
  whoOwesMost,
} from './core/ledger.js';
import {
  loadDemoLedgerState,
  loadLedgerState,
  resetLedgerState,
  saveLedgerState,
} from './core/storage.js';
import { INTENT_TYPES, parseUtterance } from './core/parser.js';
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
  startReadback,
} from './core/confirmationMachine.js';
import {
  createTeluguRecognizer,
  getSpeechRecognitionConstructor,
} from './voice/speechRecognition.js';
import {
  formatReadbackScript,
  formatTopDebtorSpeech,
  isSpeechSynthesisSupported,
  speakTelugu,
} from './voice/speechSynthesis.js';

const TYPE_LABELS = {
  credit: 'బాకీ • Credit',
  payment: 'చెల్లింపు • Payment',
  sale: 'అమ్మకం • Sale',
  expense: 'ఖర్చు • Expense',
};

const SCRIPTED_DEMO_PHRASES = [
  'Ravi account-lo 300 add cheyyi, Sita 200 tirigi ichchindi',
  '300 kadu, 500',
  'Who owes me the most?',
];

const STATE_LABELS = {
  [CONFIRMATION_STATES.IDLE]: 'Idle',
  [CONFIRMATION_STATES.PENDING]: 'Pending Review',
  [CONFIRMATION_STATES.READBACK]: 'Reading Back',
  [CONFIRMATION_STATES.CONFIRMATION_LISTENING]: 'Listening for "Avunu"',
  [CONFIRMATION_STATES.CONFIRMED]: 'Confirmed & Saved',
  [CONFIRMATION_STATES.CANCELLED]: 'Cancelled',
};

function formatINR(amount) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return '₹—';
  }
  return `₹${Number(amount).toLocaleString('en-IN')}`;
}

export default function App() {
  const [ledgerState, setLedgerState] = useState(() => loadLedgerState());
  const [confirmState, setConfirmState] = useState(() =>
    createInitialConfirmationState()
  );
  const [inputText, setInputText] = useState('');
  const [isEntryListening, setIsEntryListening] = useState(false);
  const [transcriptInfo, setTranscriptInfo] = useState(null);
  const [statusBanner, setStatusBanner] = useState({
    tone: 'info',
    text: 'సిద్ధంగా ఉంది • Ready. Speak or type a transaction to begin.',
  });
  const [queryAnswer, setQueryAnswer] = useState(null);
  const [editingIndex, setEditingIndex] = useState(null);
  const [editCustomer, setEditCustomer] = useState('');
  const [editAmount, setEditAmount] = useState('');

  const entryRecognizerRef = useRef(null);
  const confirmRecognizerRef = useRef(null);
  const ttsHandleRef = useRef(null);
  const commitLockRef = useRef(false);

  const ledgerRef = useRef(ledgerState);
  ledgerRef.current = ledgerState;
  const confirmRef = useRef(confirmState);
  confirmRef.current = confirmState;

  const speechSupport = useMemo(() => {
    const hasSTT = Boolean(getSpeechRecognitionConstructor());
    const hasTTS = isSpeechSynthesisSupported();
    return { hasSTT, hasTTS };
  }, []);

  function stopAllVoiceActivity() {
    entryRecognizerRef.current?.abort();
    entryRecognizerRef.current = null;
    confirmRecognizerRef.current?.abort();
    confirmRecognizerRef.current = null;
    ttsHandleRef.current?.cancel();
    ttsHandleRef.current = null;
    setIsEntryListening(false);
  }

  useEffect(() => {
    return () => {
      stopAllVoiceActivity();
    };
  }, []);

  const balances = useMemo(
    () => calculateCustomerBalances(ledgerState.customers, ledgerState.transactions),
    [ledgerState]
  );

  const summary = useMemo(
    () => calculateShopSummary(ledgerState.customers, ledgerState.transactions),
    [ledgerState]
  );

  const topDebtor = useMemo(
    () => whoOwesMost(ledgerState.customers, ledgerState.transactions),
    [ledgerState]
  );

  const recentTransactions = useMemo(
    () =>
      [...ledgerState.transactions]
        .sort((a, b) => String(b.confirmedAt).localeCompare(String(a.confirmedAt)))
        .slice(0, 12),
    [ledgerState.transactions]
  );

  const readbackScript = useMemo(
    () => formatReadbackScript(confirmState.pendingDrafts, ledgerState.customers),
    [confirmState.pendingDrafts, ledgerState.customers]
  );

  function executeConfirmBatch(source) {
    if (commitLockRef.current) {
      return;
    }
    commitLockRef.current = true;
    try {
      const outcome = confirmPendingBatch({
        confirmationState: confirmRef.current,
        ledgerState: ledgerRef.current,
        storageBackend: typeof window !== 'undefined' ? window.localStorage : null,
        source,
      });

      if (outcome.committed) {
        stopAllVoiceActivity();
        setEditingIndex(null);
        if (typeof window === 'undefined') {
          saveLedgerState(outcome.ledgerState);
        }
        ledgerRef.current = outcome.ledgerState;
        confirmRef.current = outcome.confirmationState;
        setLedgerState(outcome.ledgerState);
        setConfirmState(outcome.confirmationState);
        setStatusBanner({
          tone: 'success',
          text: `సేవ్ అయింది • ${outcome.message}`,
        });
      } else if (outcome.duplicate) {
        stopAllVoiceActivity();
        confirmRef.current = outcome.confirmationState;
        setConfirmState(outcome.confirmationState);
        setStatusBanner({
          tone: 'info',
          text: outcome.message,
        });
      } else {
        setConfirmState(outcome.confirmationState);
        setStatusBanner({
          tone: 'error',
          text: outcome.message,
        });
      }
    } finally {
      commitLockRef.current = false;
    }
  }

  function startConfirmationListeningSession() {
    confirmRecognizerRef.current?.abort();
    confirmRecognizerRef.current = null;

    if (!speechSupport.hasSTT) {
      setConfirmState((prev) =>
        handleConfirmationListeningError(
          prev,
          'బ్రౌజర్ Speech Recognition లేదు • Tap Confirm below to save.'
        )
      );
      return;
    }

    const entered = enterConfirmationListening(confirmRef.current);
    if (entered.status !== CONFIRMATION_STATES.CONFIRMATION_LISTENING) {
      setConfirmState(entered);
      return;
    }
    confirmRef.current = entered;
    setConfirmState(entered);

    const recognizer = createTeluguRecognizer({
      onStart: () => {
        setStatusBanner({
          tone: 'info',
          text: 'నిర్ధారణ కోసం వింటోంది (te-IN): "అవును" (Confirm) లేదా "వద్దు" (Cancel) అనండి...',
        });
      },
      onInterim: (interim) => {
        setTranscriptInfo({
          text: interim,
          source: 'Confirmation Mic (te-IN)',
          isInterim: true,
        });
      },
      onFinal: (finalText) => {
        setTranscriptInfo({
          text: finalText,
          source: 'Confirmation Mic (te-IN)',
          isInterim: false,
        });

        const parsed = parseUtterance(finalText, {
          customers: ledgerRef.current.customers,
        });

        if (parsed.intent === INTENT_TYPES.CONFIRMATION) {
          executeConfirmBatch('voice');
          return;
        }

        if (parsed.intent === INTENT_TYPES.REJECTION) {
          stopAllVoiceActivity();
          setEditingIndex(null);
          const cancelled = cancelConfirmation(
            confirmRef.current,
            'వద్దు అని చెప్పారు — డ్రాఫ్ట్‌లు రద్దు చేయబడ్డాయి • Cancelled.'
          );
          confirmRef.current = cancelled;
          setConfirmState(cancelled);
          setStatusBanner({ tone: 'info', text: cancelled.notice });
          return;
        }

        if (parsed.intent === INTENT_TYPES.CORRECTION) {
          stopAllVoiceActivity();
          const corrected = applyVoiceCorrectionToMachine(
            confirmRef.current,
            parsed.correction
          );
          confirmRef.current = corrected;
          setConfirmState(corrected);
          setStatusBanner({
            tone: corrected.error ? 'error' : 'info',
            text: corrected.error || corrected.notice,
          });
          return;
        }

        stopAllVoiceActivity();
        const stopped = handleConfirmationListeningError(
          confirmRef.current,
          `అర్థం కాలేదు ("${finalText}"). "అవును", "వద్దు" లేదా సవరణ చెప్పండి, లేదా Confirm బటన్ నొక్కండి.`
        );
        confirmRef.current = stopped;
        setConfirmState(stopped);
        setStatusBanner({ tone: 'error', text: stopped.error });
      },
      onError: (friendlyMessage) => {
        stopAllVoiceActivity();
        const stopped = handleConfirmationListeningError(
          confirmRef.current,
          friendlyMessage
        );
        confirmRef.current = stopped;
        setConfirmState(stopped);
        setStatusBanner({ tone: 'error', text: friendlyMessage });
      },
      onEnd: (hadFinalResult, meta = {}) => {
        confirmRecognizerRef.current = null;
        if (meta.intentionallyAborted) {
          return;
        }
        if (
          !hadFinalResult &&
          confirmRef.current.status === CONFIRMATION_STATES.CONFIRMATION_LISTENING
        ) {
          const stopped = handleConfirmationListeningError(
            confirmRef.current,
            'నిర్ధారణ మాట వినిపించలేదు • Tap "Listen for Avunu" or tap Confirm.'
          );
          confirmRef.current = stopped;
          setConfirmState(stopped);
          setStatusBanner({ tone: 'error', text: stopped.error });
        }
      },
    });

    confirmRecognizerRef.current = recognizer;
    try {
      recognizer?.start();
    } catch (err) {
      confirmRecognizerRef.current = null;
      const stopped = handleConfirmationListeningError(
        confirmRef.current,
        `మైక్ ప్రారంభించలేకపోయింది (${err?.message || 'gesture required'}). Tap "Listen for Avunu" or Confirm.`
      );
      confirmRef.current = stopped;
      setConfirmState(stopped);
      setStatusBanner({ tone: 'error', text: stopped.error });
    }
  }

  // Trigger Telugu TTS readback + transition to separate confirmation-listening session
  useEffect(() => {
    if (confirmState.status !== CONFIRMATION_STATES.READBACK) {
      return undefined;
    }

    const script = formatReadbackScript(
      confirmState.pendingDrafts,
      ledgerRef.current.customers
    );
    if (!script.speechText) return undefined;

    let cancelled = false;
    setStatusBanner({
      tone: 'info',
      text: 'చదువుతోంది... • Reading back transactions for confirmation.',
    });

    const handle = speakTelugu(script.speechText, {
      onEnd: () => {
        if (!cancelled && confirmRef.current.status === CONFIRMATION_STATES.READBACK) {
          startConfirmationListeningSession();
        }
      },
      onError: () => {
        if (!cancelled && confirmRef.current.status === CONFIRMATION_STATES.READBACK) {
          startConfirmationListeningSession();
        }
      },
    });

    ttsHandleRef.current = handle;

    if (!handle.supported) {
      // TTS unavailable: visible readback text is shown; advance to confirmation listening if STT exists
      const timer = setTimeout(() => {
        if (!cancelled && confirmRef.current.status === CONFIRMATION_STATES.READBACK) {
          if (speechSupport.hasSTT) {
            startConfirmationListeningSession();
          } else {
            setConfirmState((prev) => ({
              ...prev,
              status: CONFIRMATION_STATES.PENDING,
              notice: 'Visible readback shown. Tap Confirm & Save when ready.',
            }));
          }
        }
      }, 450);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }

    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [confirmState.status, confirmState.revision, speechSupport.hasSTT]);

  function handleCheckTopDebtor() {
    if (!topDebtor.customer) {
      setQueryAnswer('ఎవరూ బాకీ లేరు • No customer currently owes money.');
      return;
    }
    const answerText = `${topDebtor.customer.telName} (${
      topDebtor.customer.name
    }) అత్యధికంగా ${formatINR(topDebtor.balance)} బాకీ ఉన్నారు • owes the most.`;
    setQueryAnswer(answerText);

    if (speechSupport.hasTTS) {
      ttsHandleRef.current?.cancel();
      ttsHandleRef.current = speakTelugu(formatTopDebtorSpeech(topDebtor));
    }
  }

  function processUtterance(text, sourceLabel) {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) return;

    setTranscriptInfo({ text: trimmed, source: sourceLabel, isInterim: false });

    const parsed = parseUtterance(trimmed, {
      customers: ledgerRef.current.customers,
      hasPendingDrafts: confirmRef.current.pendingDrafts.length > 0,
    });

    if (parsed.intent === INTENT_TYPES.QUERY_TOP_DEBTOR) {
      handleCheckTopDebtor();
      setStatusBanner({
        tone: 'info',
        text: 'ప్రశ్నకు సమాధానం నిర్ధారించిన ఖాతా నుండి చూపించబడింది • Answered from confirmed ledger.',
      });
      return;
    }

    if (parsed.intent === INTENT_TYPES.CONFIRMATION) {
      // Voice/text confirmation only succeeds when confirmation_listening is active
      executeConfirmBatch('voice');
      return;
    }

    if (parsed.intent === INTENT_TYPES.REJECTION) {
      stopAllVoiceActivity();
      setEditingIndex(null);
      const cancelled = cancelConfirmation(
        confirmRef.current,
        'వద్దు అని చెప్పారు — డ్రాఫ్ట్‌లు రద్దు చేయబడ్డాయి • Cancelled.'
      );
      confirmRef.current = cancelled;
      setConfirmState(cancelled);
      setStatusBanner({ tone: 'info', text: cancelled.notice });
      return;
    }

    if (parsed.intent === INTENT_TYPES.CORRECTION) {
      stopAllVoiceActivity();
      setEditingIndex(null);
      const corrected = applyVoiceCorrectionToMachine(
        confirmRef.current,
        parsed.correction
      );
      confirmRef.current = corrected;
      setConfirmState(corrected);
      setStatusBanner({
        tone: corrected.error ? 'error' : 'info',
        text: corrected.error || corrected.notice,
      });
      return;
    }

    if (parsed.intent === INTENT_TYPES.TRANSACTION) {
      stopAllVoiceActivity();
      setEditingIndex(null);
      const loaded = loadDraftsIntoMachine(confirmRef.current, parsed.transactions);
      confirmRef.current = loaded;
      setConfirmState(loaded);
      setStatusBanner({
        tone: loaded.error ? 'error' : 'info',
        text: loaded.error || loaded.notice,
      });
      return;
    }

    setStatusBanner({
      tone: 'error',
      text: `అర్థం కాలేదు • Could not parse "${trimmed}". Try e.g. "Ravi account-lo 500 add cheyyi".`,
    });
  }

  function handleTextSubmit(event) {
    event.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    processUtterance(trimmed, 'Text Input');
  }

  function handleEntryMicToggle() {
    if (isEntryListening) {
      entryRecognizerRef.current?.stop();
      setIsEntryListening(false);
      return;
    }

    if (!speechSupport.hasSTT) {
      setStatusBanner({
        tone: 'error',
        text: 'ఈ బ్రౌజర్‌లో Speech Recognition అందుబాటులో లేదు • Use text fallback below.',
      });
      return;
    }

    stopAllVoiceActivity();

    const recognizer = createTeluguRecognizer({
      onStart: () => {
        setIsEntryListening(true);
        setStatusBanner({
          tone: 'info',
          text: 'వింటోంది (te-IN)... ఇప్పుడు తెలుగులో మాట్లాడండి • Listening...',
        });
      },
      onInterim: (interim) => {
        setTranscriptInfo({
          text: interim,
          source: 'Live Speech (te-IN)',
          isInterim: true,
        });
      },
      onFinal: (finalText) => {
        setIsEntryListening(false);
        processUtterance(finalText, 'Live Speech (te-IN)');
      },
      onError: (friendlyMessage) => {
        stopAllVoiceActivity();
        setStatusBanner({ tone: 'error', text: friendlyMessage });
      },
      onEnd: () => {
        entryRecognizerRef.current = null;
        setIsEntryListening(false);
      },
    });

    entryRecognizerRef.current = recognizer;
    try {
      recognizer?.start();
    } catch (err) {
      setIsEntryListening(false);
      setStatusBanner({
        tone: 'error',
        text: `మైక్ ప్రారంభించలేకపోయింది • ${err?.message || 'Could not start speech recognition.'}`,
      });
    }
  }

  function openTapEdit(index) {
    stopAllVoiceActivity();
    const draft = confirmState.pendingDrafts[index];
    if (!draft) return;
    setEditingIndex(index);
    setEditCustomer(draft.customerName ?? '');
    setEditAmount(draft.amount ? String(draft.amount) : '');
    setConfirmState((prev) => ({
      ...prev,
      status: CONFIRMATION_STATES.PENDING,
    }));
  }

  function saveTapEdit(event, index) {
    event.preventDefault();
    stopAllVoiceActivity();
    const draft = confirmState.pendingDrafts[index];
    const needsCustomer = draft?.type === 'credit' || draft?.type === 'payment';

    const edited = editPendingDraft(confirmRef.current, {
      index,
      customerName: needsCustomer ? editCustomer : undefined,
      amount: editAmount,
      customers: ledgerRef.current.customers,
    });

    confirmRef.current = edited;
    setConfirmState(edited);
    setEditingIndex(null);
    setStatusBanner({
      tone: edited.error ? 'error' : 'info',
      text: edited.error || edited.notice,
    });
  }

  function handleCancelConfirmation() {
    stopAllVoiceActivity();
    setEditingIndex(null);
    const cancelled = cancelConfirmation(
      confirmRef.current,
      'డ్రాఫ్ట్‌లు రద్దు చేయబడ్డాయి • Pending entries cancelled without saving.'
    );
    confirmRef.current = cancelled;
    setConfirmState(cancelled);
    setStatusBanner({ tone: 'info', text: cancelled.notice });
  }

  function handleResetLedger() {
    stopAllVoiceActivity();
    const cleared = resetLedgerState();
    ledgerRef.current = cleared;
    const initialConfirm = createInitialConfirmationState();
    confirmRef.current = initialConfirm;
    setLedgerState(cleared);
    setConfirmState(initialConfirm);
    setEditingIndex(null);
    setTranscriptInfo(null);
    setQueryAnswer(null);
    setStatusBanner({
      tone: 'info',
      text: 'ఖాతా క్లియర్ చేయబడింది • All confirmed transactions cleared; balances are ₹0.',
    });
  }

  function handleLoadDemoData() {
    stopAllVoiceActivity();
    const demoState = loadDemoLedgerState();
    ledgerRef.current = demoState;
    const initialConfirm = createInitialConfirmationState();
    confirmRef.current = initialConfirm;
    setLedgerState(demoState);
    setConfirmState(initialConfirm);
    setEditingIndex(null);
    setTranscriptInfo(null);
    setQueryAnswer(null);
    setStatusBanner({
      tone: 'info',
      text: 'డెమో డేటా లోడ్ చేయబడింది • Loaded 5 customers and 10 sample transactions.',
    });
  }

  const hasPendingBatch = confirmState.pendingDrafts.length > 0;
  const allDraftsValid =
    hasPendingBatch && confirmState.pendingDrafts.every((d) => d.validation?.valid);
  const isConfirmListening =
    confirmState.status === CONFIRMATION_STATES.CONFIRMATION_LISTENING;

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="header-top">
          <div>
            <h1 className="app-title">హిసాబ్ సాథి • Hisab Saathi</h1>
            <p className="app-subtitle">కిరాణా వాయిస్ ఖాతా • Telugu-first Shop Khata</p>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleResetLedger}
            aria-label="Reset ledger"
          >
            రీసెట్ • Reset
          </button>
        </div>
        <div className="status-strip">
          <span className="status-pill ok">ఖాతా &amp; పార్సర్: ఆఫ్‌లైన్ సిద్ధం</span>
          <span className={`status-pill ${speechSupport.hasSTT ? 'ok' : 'warn'}`}>
            వాయిస్ (te-IN):{' '}
            {speechSupport.hasSTT ? 'బ్రౌజర్ ఆధారిత API సిద్ధం' : 'టెక్స్ట్ ఫాల్‌బ్యాక్'}
          </span>
          <span className={`status-pill ${speechSupport.hasTTS ? 'ok' : 'warn'}`}>
            TTS: {speechSupport.hasTTS ? 'తెలుగు చదువుతుంది' : 'టెక్స్ట్ మాత్రమే'}
          </span>
        </div>
      </header>

      <div className="layout-grid">
        <div className="layout-col layout-primary">
          <section className="card" aria-label="Shop summary">
        <h2 className="section-title">దుకాణ సారాంశం • Shop Summary</h2>
        <div className="summary-grid">
          <div className="metric-box">
            <span className="metric-label">మొత్తం బాకీ • Receivable</span>
            <span className="metric-value">{formatINR(summary.totalCreditOutstanding)}</span>
          </div>
          <div className="metric-box">
            <span className="metric-label">అమ్మకాలు • Sales</span>
            <span className="metric-value">{formatINR(summary.totalSales)}</span>
          </div>
          <div className="metric-box">
            <span className="metric-label">ఖర్చులు • Expenses</span>
            <span className="metric-value">{formatINR(summary.totalExpenses)}</span>
          </div>
        </div>

        <div className="top-debtor-banner">
          <div className="top-debtor-text">
            {queryAnswer
              ? queryAnswer
              : 'ఎక్కువ బాకీ ఎవరు? • Ask "Who owes me the most?"'}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={handleCheckTopDebtor}
          >
            చూడు • Ask
          </button>
        </div>
      </section>

      <section className="card" aria-label="Voice and text input">
        <h2 className="section-title">వాయిస్ నమోదు • Speak or Type Entry</h2>
        <button
          type="button"
          className={`btn btn-primary ${isEntryListening ? 'listening' : ''}`}
          onClick={handleEntryMicToggle}
          aria-pressed={isEntryListening}
        >
          {isEntryListening
            ? 'వింటోంది (te-IN)... ఆపడానికి నొక్కండి • Stop Listening'
            : 'మాట్లాడండి (te-IN) • Tap to Speak'}
        </button>

        <form className="fallback-form" onSubmit={handleTextSubmit}>
          <label
            htmlFor="utterance-input"
            style={{ position: 'absolute', left: '-9999px' }}
          >
            Enter Telugu or English transaction text
          </label>
          <input
            id="utterance-input"
            className="text-input"
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="టైప్: Ravi 500"
          />
          <button type="submit" className="btn btn-secondary">
            పంపు • Send
          </button>
        </form>

        {transcriptInfo && (
          <div className="transcript-box" aria-live="polite">
            <div className="transcript-label">
              <span>{transcriptInfo.source}</span>
              <span>{transcriptInfo.isInterim ? 'Interim...' : 'Final'}</span>
            </div>
            <div className="transcript-text">“{transcriptInfo.text}”</div>
          </div>
        )}

        <div
          className={`info-banner ${
            statusBanner.tone === 'error'
              ? 'error'
              : statusBanner.tone === 'success'
              ? 'success'
              : ''
          }`}
          role="status"
          aria-live="polite"
        >
          {statusBanner.text}
        </div>
      </section>

      {hasPendingBatch && (
        <section className="card draft-card" aria-label="Confirmation and drafts">
          <h2 className="section-title">
            <span>నిర్ధారించండి • Review Batch ({confirmState.pendingDrafts.length})</span>
            <span
              className={`state-badge ${
                isConfirmListening
                  ? 'listening'
                  : confirmState.status === CONFIRMATION_STATES.READBACK
                  ? 'readback'
                  : ''
              }`}
            >
              {STATE_LABELS[confirmState.status]}
            </span>
          </h2>

          {readbackScript.displayText && (
            <div className="readback-box" aria-live="polite">
              <strong>చదివే సమాచారం • Readback:</strong> {readbackScript.displayText}
            </div>
          )}

          {confirmState.pendingDrafts.map((draft, idx) => {
            const needsCustomer = draft.type === 'credit' || draft.type === 'payment';
            const isEditing = editingIndex === idx;

            return (
              <div
                key={`${draft.customerId || draft.type}-${idx}`}
                className={`draft-item ${draft.validation?.valid ? '' : 'invalid'}`}
              >
                <div className="draft-row-top">
                  <div>
                    <span className={`tx-type-badge ${draft.type ? `tx-type-${draft.type}` : 'tx-type-unclear'}`}>
                      {TYPE_LABELS[draft.type] ?? 'అస్పష్టం • Unclear'}
                    </span>
                    <strong>{draft.customerName ?? 'Shop Counter'}</strong>
                    <div className="tx-meta">{draft.note}</div>
                    {!draft.validation?.valid && (
                      <div className="draft-errors">
                        {draft.validation?.errors?.join(' ')}
                      </div>
                    )}
                  </div>
                  <div className="draft-right">
                    <strong>{formatINR(draft.amount)}</strong>
                    {!isEditing && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => openTapEdit(idx)}
                      >
                        మార్చు • Edit
                      </button>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <form className="edit-form" onSubmit={(e) => saveTapEdit(e, idx)}>
                    <div className="edit-fields">
                      {needsCustomer ? (
                        <input
                          type="text"
                          className="text-input"
                          value={editCustomer}
                          onChange={(e) => setEditCustomer(e.target.value)}
                          placeholder="Customer name"
                          aria-label="Edit customer name"
                        />
                      ) : (
                        <input
                          type="text"
                          className="text-input"
                          value="Shop Counter"
                          disabled
                          aria-label="Shop Counter"
                        />
                      )}
                      <input
                        type="number"
                        min="1"
                        step="any"
                        className="text-input"
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        placeholder="₹ Amount"
                        aria-label="Edit amount"
                      />
                    </div>
                    <div className="edit-actions">
                      <button type="submit" className="btn btn-primary btn-small">
                        అప్డేట్ &amp; చదువు • Save Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => setEditingIndex(null)}
                      >
                        వద్దు
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })}

          <div className="draft-actions">
            {speechSupport.hasSTT && (
              <button
                type="button"
                className={`btn btn-confirm-listen ${
                  isConfirmListening ? 'listening' : ''
                }`}
                disabled={!allDraftsValid}
                onClick={() => {
                  if (isConfirmListening) {
                    stopAllVoiceActivity();
                    const paused = handleConfirmationListeningError(
                      confirmRef.current,
                      'నిర్ధారణ మైక్ ఆపబడింది • Paused listening.'
                    );
                    confirmRef.current = paused;
                    setConfirmState(paused);
                  } else {
                    stopAllVoiceActivity();
                    startConfirmationListeningSession();
                  }
                }}
              >
                {isConfirmListening
                  ? 'వినడం ఆపు • Stop Confirm Mic'
                  : 'అవును వినండి • Listen "Avunu"'}
              </button>
            )}

            <button
              type="button"
              className="btn btn-confirm"
              disabled={!allDraftsValid}
              onClick={() => executeConfirmBatch('button')}
            >
              నిర్ధారించు • Confirm
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={!allDraftsValid}
              onClick={() => {
                stopAllVoiceActivity();
                const next = startReadback(confirmRef.current);
                confirmRef.current = { ...next, revision: next.revision + 1 };
                setConfirmState(confirmRef.current);
              }}
            >
              మళ్ళీ చదువు • Readback
            </button>

            <button
              type="button"
              className="btn btn-danger-outline btn-small"
              onClick={handleCancelConfirmation}
            >
              రద్దు • Cancel
            </button>
          </div>

          <div className="draft-footer">
            వాయిస్ సవరణ: "300 kadu, 500" లేదా "Ravi kadu, Anil" • అన్ని ఎంట్రీలు ఒకేసారి సేవ్ అవుతాయి (no partial save).
          </div>
        </section>
      )}

      <section className="card" aria-label="Scripted demo">
        <h2 className="section-title">
          <span>నమూనా వాక్యాలు • Sample Prompts</span>
          <span className="demo-badge">Scripted Demo</span>
        </h2>
        <div className="demo-chips">
          {SCRIPTED_DEMO_PHRASES.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className="btn demo-chip-btn"
              onClick={() => {
                setInputText(phrase);
                processUtterance(phrase, 'Scripted Demo');
              }}
            >
              “{phrase}”
            </button>
          ))}
        </div>
        <div className="demo-actions">
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={handleLoadDemoData}
            aria-label="Load demo data"
          >
            డెమో లోడ్ చేయి • Load Demo Data
          </button>
        </div>
      </section>
        </div>

        <div className="layout-col layout-ledger">
      <section className="card" aria-label="Customer balances">
        <h2 className="section-title">కస్టమర్ ఖాతాలు • Customer Balances ({balances.length})</h2>
        <div className="customer-list">
          {balances.map((customer) => (
            <div key={customer.id} className="customer-row">
              <div>
                <span className="customer-name">
                  {customer.telName} ({customer.name})
                </span>
                <span className="customer-sub">
                  {customer.transactionCount} confirmed entries
                </span>
              </div>
              <span
                className={`balance-amt ${customer.balance > 0 ? 'owed' : 'clear'}`}
              >
                {formatINR(customer.balance)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="card" aria-label="Confirmed transaction history">
        <h2 className="section-title">
          నిర్ధారించిన లావాదేవీలు • Confirmed History ({ledgerState.transactions.length})
        </h2>
        {recentTransactions.length === 0 ? (
          <p className="empty-state">
            లావాదేవీలు లేవు • No confirmed transactions yet. Speak or type an entry, or load demo data.
          </p>
        ) : (
          <div className="tx-list">
            {recentTransactions.map((tx) => (
              <div key={tx.id} className="tx-row">
                <div>
                  <span className={`tx-type-badge tx-type-${tx.type}`}>
                    {TYPE_LABELS[tx.type] ?? tx.type}
                  </span>
                  <strong>{tx.customerName ?? 'Shop Counter'}</strong>
                  <div className="tx-meta">{tx.note}</div>
                </div>
                <strong>{formatINR(tx.amount)}</strong>
              </div>
            ))}
          </div>
        )}
      </section>
        </div>
      </div>
    </main>
  );
}
