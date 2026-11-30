import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
