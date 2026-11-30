import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTeluguRecognizer,
  getSpeechRecognitionConstructor,
  mapSpeechError,
} from '../src/voice/speechRecognition.js';

test('getSpeechRecognitionConstructor returns null outside browser', () => {
  assert.equal(getSpeechRecognitionConstructor(), null);
});

test('mapSpeechError returns clear guidance for common browser speech errors', () => {
  assert.match(mapSpeechError('not-allowed'), /permission denied/i);
  assert.match(mapSpeechError('no-speech'), /No speech detected/i);
  assert.match(mapSpeechError('network'), /connectivity/i);
  assert.match(mapSpeechError('language-not-supported'), /te-IN/i);
  assert.match(mapSpeechError('audio-capture'), /microphone/i);
});

test('createTeluguRecognizer suppresses false error when intentionally aborted and reports un-aborted errors', () => {
  const prevWindow = globalThis.window;
  let lastInstance = null;

  class MockSpeechRecognition {
    constructor() {
      lastInstance = this;
    }
    start() {
      this.onstart?.();
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onerror?.({ error: 'aborted' });
      this.onend?.();
    }
  }

  globalThis.window = { SpeechRecognition: MockSpeechRecognition };

  try {
    const errors = [];
    const endMeta = [];
    const rec = createTeluguRecognizer({
      onError: (msg, code) => errors.push({ msg, code }),
      onEnd: (_hadFinal, meta) => endMeta.push(meta),
    });

    assert.equal(lastInstance.lang, 'te-IN');
    rec.start();
    rec.abort();

    assert.equal(errors.length, 0);
    assert.equal(endMeta[0].intentionallyAborted, true);

    // External un-aborted error should still surface
    rec.start();
    lastInstance.onerror?.({ error: 'aborted' });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'aborted');
  } finally {
    globalThis.window = prevWindow;
  }
});
