import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respellForSpeech, SPOKEN_SPELLINGS } from '../src/speech-spelling';

test('respellForSpeech: Mokjang is respelt for the voice, the sentence otherwise untouched', () => {
  assert.equal(
    respellForSpeech('Please share this passage at your Mokjang meeting this week.'),
    'Please share this passage at your Moak-jang meeting this week.',
  );
});

test('respellForSpeech: any case, plural and possessive', () => {
  assert.equal(respellForSpeech('the mokjang leaders'), 'the Moak-jang leaders');
  assert.equal(respellForSpeech('all our Mokjangs meet on Friday'), 'all our Moak-jangs meet on Friday');
  assert.equal(respellForSpeech("the Mokjang's shepherd"), "the Moak-jang's shepherd");
  assert.equal(respellForSpeech('MOKJANG!'), 'Moak-jang!');
});

test('respellForSpeech: whole words only, and text without the word is returned as is', () => {
  const plain = 'You are a chosen people, a royal priesthood, a holy nation.';
  assert.equal(respellForSpeech(plain), plain);
  assert.equal(respellForSpeech('Mokjangism is not a word'), 'Mokjangism is not a word');
  assert.equal(respellForSpeech(''), '');
});

test('respellForSpeech: takes a custom list, and the shipped list has the pilot word', () => {
  assert.equal(respellForSpeech('Hanmaum Church', [{ written: 'Hanmaum', spoken: 'Hahn-mah-oom' }]), 'Hahn-mah-oom Church');
  assert.ok(SPOKEN_SPELLINGS.some((s) => s.written === 'Mokjang'));
});
