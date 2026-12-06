import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeForSpeech,
  looksLikeMetaCommentary,
  isTranslatorNote,
  stripMetaPreamble,
  extractJsonObject,
  salvageTranslation,
  unwrapJsonTranslation,
  churchGlossaryFromEnv,
  glossaryEnvKey,
  SYSTEM_PROMPT_KO_EN,
  SYSTEM_PROMPT_EN_KO,
} from '../src/translation';

test('sanitizeForSpeech: em/en dashes become comma pauses', () => {
  assert.equal(
    sanitizeForSpeech('that design of faith—when your faith is big'),
    'that design of faith, when your faith is big',
  );
  assert.equal(sanitizeForSpeech('Andrew – that is faith'), 'Andrew, that is faith');
});

test('sanitizeForSpeech: trailing dash / ellipsis stripped', () => {
  assert.equal(sanitizeForSpeech('Jesus takes hold of that faith and—'), 'Jesus takes hold of that faith');
  assert.equal(sanitizeForSpeech('He said...'), 'He said');
});

test('sanitizeForSpeech: stranded conjunction at end removed', () => {
  assert.equal(sanitizeForSpeech('he took the loaves and'), 'he took the loaves');
  assert.equal(sanitizeForSpeech('we must wait, but'), 'we must wait');
  // a real sentence ending in a content word is untouched
  assert.equal(sanitizeForSpeech('we must wait.'), 'we must wait.');
});

test('sanitizeForSpeech: strips an abandoned false-start subject at the end', () => {
  // The observed live bug: pastor abandons "그 내가" → model emits "That, I".
  assert.equal(sanitizeForSpeech('Right? That, I'), 'Right?');
  assert.equal(sanitizeForSpeech('So we need to align ourselves, and we'), 'So we need to align ourselves');
  assert.equal(sanitizeForSpeech('I need to stop and wait, I'), 'I need to stop and wait');
  // real sentences ending in a content word or object are untouched
  assert.equal(sanitizeForSpeech('I never knew that'), 'I never knew that');
  assert.equal(sanitizeForSpeech('Love your neighbor as yourself.'), 'Love your neighbor as yourself.');
  assert.equal(sanitizeForSpeech('He will meet that need for you.'), 'He will meet that need for you.');
});

test('sanitizeForSpeech: tidies doubled punctuation and spacing', () => {
  assert.equal(sanitizeForSpeech('faith,  , hope'), 'faith, hope');
  assert.equal(sanitizeForSpeech('grace  and   truth .'), 'grace and truth.');
});

test('looksLikeMetaCommentary: catches model describing the input', () => {
  assert.equal(
    looksLikeMetaCommentary("The segment appears incomplete mid-phrase ('our people's...')"),
    true,
  );
  assert.equal(looksLikeMetaCommentary('This appears incomplete and requires the continuation'), true);
  assert.equal(looksLikeMetaCommentary('I cannot translate this segment'), true);
});

test('looksLikeMetaCommentary: catches translator-voice analysis and refusals', () => {
  assert.equal(looksLikeMetaCommentary('The input text ends mid-sentence'), true);
  assert.equal(looksLikeMetaCommentary('The sentence is cut off before the verb'), true);
  assert.equal(looksLikeMetaCommentary('As an interpreter, I would render this as...'), true);
  assert.equal(looksLikeMetaCommentary("I'm unable to translate this fragment"), true);
  assert.equal(looksLikeMetaCommentary('I am unable to provide a translation'), true);
});

test('isTranslatorNote: the notes Korean services heard are dropped', () => {
  // Every one of these was spoken to hanmaum's congregation (Oct 11 - Nov 1).
  for (const t of [
    '(no meaningful content to translate)',
    '(No meaningful content to translate.)',
    '(no translatable content)',
    '(This is left empty, as "여기서 관리." carries no clear meaning on its own.)',
    '[nothing meaningful to translate]',
    'Nothing to translate.',
  ]) assert.equal(isTranslatorNote(t), true, t);
});

test('isTranslatorNote: real lines with brackets are kept', () => {
  // All from the same services' transcripts.
  for (const t of [
    '(laughs) Persimmons?',
    "(It's) finished.",
    '[He] embraced them.',
    "(Also, there's a Thanksgiving event coming up.)",
    'Only when we understand that, does the story become meaningful to us.',
    'The NIV translates this as "night creature."',
    'Nothing is impossible for God.',
  ]) assert.equal(isTranslatorNote(t), false, t);
});

test('looksLikeMetaCommentary: normal translations pass through', () => {
  assert.equal(looksLikeMetaCommentary('God so loved the world.'), false);
  assert.equal(looksLikeMetaCommentary('Take my yoke upon you and learn from me.'), false);
});

test('looksLikeMetaCommentary: sermon word-studies and quoted speech are NOT meta', () => {
  // The exact class of line the old guard wrongly dropped (soak seq 115):
  assert.equal(
    looksLikeMetaCommentary(
      'Here, this word in the passage, if you look at it in the original Greek, means soldiers marching in step.',
    ),
    false,
  );
  assert.equal(looksLikeMetaCommentary('If you look at the text, Jesus says to love your neighbor.'), false);
  assert.equal(looksLikeMetaCommentary('This sentence is the heart of the whole chapter.'), false);
  assert.equal(looksLikeMetaCommentary("I still can't forget what he said to me."), false);
  assert.equal(looksLikeMetaCommentary("I can't do this alone, right?"), false);
  assert.equal(looksLikeMetaCommentary('The passage we will share together today is John chapter three.'), false);
});

test('looksLikeMetaCommentary: Korean translator-voice tells (en-ko output)', () => {
  assert.equal(looksLikeMetaCommentary('이 문장은 불완전합니다'), true);
  assert.equal(looksLikeMetaCommentary('이 세그먼트는 잘려 있어 번역할 수 없습니다'), true);
  assert.equal(looksLikeMetaCommentary('번역이 불가능합니다'), true);
  assert.equal(looksLikeMetaCommentary('통역사로서 이 부분은 생략하겠습니다'), true);
});

test('looksLikeMetaCommentary: normal Korean sermon lines pass through', () => {
  assert.equal(looksLikeMetaCommentary('하나님께서 여러분을 사랑하십니다.'), false);
  assert.equal(looksLikeMetaCommentary('요한복음 3장 16절 말씀을 함께 읽겠습니다.'), false);
  // A pastor SAYING a sentence is incomplete about life, not the input, is fine.
  assert.equal(looksLikeMetaCommentary('우리의 믿음은 아직 완전하지 않습니다.'), false);
});

test('system prompts: ko-en is the original; en-ko carries register/honorific/개역개정 rules', () => {
  // ko-en spot-checks (pinned so the en-ko work can't drift it).
  assert.ok(SYSTEM_PROMPT_KO_EN.startsWith('You are a professional simultaneous interpreter translating a LIVE Korean church sermon into English'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('Mokjang'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('NIV-style'));
  // en-ko linguistic core.
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('하십시오체'));
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('반말'));
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('하나님께서'));
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('예수님께서'));
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('개역개정'));
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('요한복음 3장 16절'));
  // Both directions share the same output contract — plain text, no JSON.
  // The JSON wrapper cost ~8 scaffolding tokens per segment and broke on
  // unescaped quotes in sermon dialogue, dropping whole sentences.
  assert.ok(SYSTEM_PROMPT_EN_KO.includes('as plain text'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('as plain text'));
  assert.ok(!SYSTEM_PROMPT_KO_EN.includes('valid JSON'));
});

test('extractJsonObject: plain JSON passes through', () => {
  assert.equal(extractJsonObject('{"translation": "hi"}'), '{"translation": "hi"}');
});

test('extractJsonObject: strips code fences', () => {
  assert.equal(extractJsonObject('```json\n{"translation": "hi"}\n```'), '{"translation": "hi"}');
  assert.equal(extractJsonObject('```\n{"translation": "hi"}\n```'), '{"translation": "hi"}');
});

test('extractJsonObject: extracts object from surrounding prose', () => {
  assert.equal(
    extractJsonObject('Here is the result: {"translation": "hi"} hope that helps'),
    '{"translation": "hi"}',
  );
});

test('salvageTranslation: recovers unescaped inner quotes', () => {
  // The live-pilot failure mode: quoted sermon speech emitted as raw quotes,
  // making the JSON unparseable ("Unterminated string").
  const raw = '{"translation": "He said "come work for us" and I just went."}';
  assert.throws(() => JSON.parse(extractJsonObject(raw)));
  assert.equal(salvageTranslation(raw), 'He said "come work for us" and I just went.');
});

test('salvageTranslation: recovers a truncated response', () => {
  const raw = '{"translation": "The sentence was cut off mid';
  assert.throws(() => JSON.parse(extractJsonObject(raw)));
  assert.equal(salvageTranslation(raw), 'The sentence was cut off mid');
});

test('salvageTranslation: unescapes standard JSON escapes', () => {
  assert.equal(salvageTranslation('{"translation": "She said \\"hello\\" to me"}'), 'She said "hello" to me');
});

test('salvageTranslation: null when no translation key', () => {
  assert.equal(salvageTranslation('I could not translate this.'), null);
  assert.equal(salvageTranslation('{"error": "nope"}'), null);
});

// The lines that reached a congregation and its transcript on 2026-11-29:
// the model obeyed the Korean prompt's stale "JSON object" rule.
test('unwrapJsonTranslation: takes the wrapper off a JSON-shaped answer', () => {
  assert.equal(
    unwrapJsonTranslation('{"translation":"Welcome also to the brothers sitting up front."}'),
    'Welcome also to the brothers sitting up front.',
  );
  assert.equal(unwrapJsonTranslation('  {"translation": "Blessings to you."}  '), 'Blessings to you.');
  assert.equal(unwrapJsonTranslation('```json\n{"translation": "Blessings to you."}\n```'), 'Blessings to you.');
});

test('unwrapJsonTranslation: falls back to salvage on an unescaped inner quote', () => {
  assert.equal(
    unwrapJsonTranslation('{"translation": "He said "come work for us" and I just went."}'),
    'He said "come work for us" and I just went.',
  );
});

test('unwrapJsonTranslation: an empty translation is an empty response, not the braces', () => {
  assert.equal(unwrapJsonTranslation('{"translation": ""}'), '');
  assert.equal(unwrapJsonTranslation('{"translation":"   "}'), '');
});

test('unwrapJsonTranslation: leaves plain text alone, braces or not', () => {
  assert.equal(unwrapJsonTranslation('Welcome. We\'re so glad you came.'), null);
  assert.equal(unwrapJsonTranslation('{braces} are not JSON here.'), null);
  assert.equal(unwrapJsonTranslation('{"error": "nope"}'), null);
  assert.equal(unwrapJsonTranslation(''), null);
});

test('salvageTranslation: null for empty value', () => {
  assert.equal(salvageTranslation('{"translation": ""}'), null);
});

test('salvageTranslation: does not disturb valid JSON path', () => {
  // Valid JSON still parses first; salvage only ever runs on parse failure —
  // but it should agree with the parsed value for simple cases anyway.
  const raw = '{"translation": "Simple sentence."}';
  assert.equal(JSON.parse(extractJsonObject(raw)).translation, salvageTranslation(raw));
});

test('sanitizeForSpeech: a trailing comma becomes a period, mid-sentence commas survive', () => {
  // The Korean genuinely stops mid-sentence, so the English is faithful — but a
  // trailing comma is spoken as unfinished intonation and the sentence never
  // lands for the listener.
  assert.equal(
    sanitizeForSpeech("God's grace cannot flow into a heart that is so proud and rude,"),
    "God's grace cannot flow into a heart that is so proud and rude.",
  );
  assert.equal(
    sanitizeForSpeech('Father God, through the fragrance of someone who remembers us,'),
    'Father God, through the fragrance of someone who remembers us.',
  );
  // Commas inside a sentence are untouched.
  assert.equal(sanitizeForSpeech('He said, and then he left.'), 'He said, and then he left.');
  // A shard too short to be a clause just loses the comma.
  assert.equal(sanitizeForSpeech('Well, so,'), 'Well');
});

test('churchGlossaryFromEnv: per-church proper nouns', () => {
  // Member names during a welcome are socially high-stakes — a garbled name is
  // heard by exactly the person being welcomed.
  assert.equal(
    churchGlossaryFromEnv({ CHURCH_GLOSSARY: '한마음=Hanmaum,권희=Kwon-hee' } as NodeJS.ProcessEnv),
    '한마음 = "Hanmaum"\n권희 = "Kwon-hee"',
  );
  assert.equal(churchGlossaryFromEnv({} as NodeJS.ProcessEnv), '');
  // Malformed entries are skipped rather than corrupting the prompt.
  assert.equal(
    churchGlossaryFromEnv({ CHURCH_GLOSSARY: 'broken,한마음=Hanmaum,=,x=' } as NodeJS.ProcessEnv),
    '한마음 = "Hanmaum"',
  );
});

test('the church name is pinned so it cannot be re-romanized mid-service', () => {
  // Live: "Han Ma Eum" in one service, "Hanmaeum" in another, for the same church.
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('한마음교회 = "Hanmaum Church"'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('never spaced or hyphenated'));
});

test('a bare verse number survives into the English, but 구절 stays a phrase', () => {
  // Live (round3 seq 154/155): "구 절 같이 읽겠습니다" came back as "Let's read
  // that verse together" — the number dropped. The model had made the same
  // mistake the eval's scanner did, reading 구 절 as the noun 구절 ("phrase").
  // Both halves of the disambiguation have to be stated or fixing one breaks
  // the other.
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('BARE VERSE NUMBERS'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('구 절 = "verse 9"'));
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('never flatten it to "that verse"'));
  // …and the exception that keeps 구절 a noun.
  assert.ok(SYSTEM_PROMPT_KO_EN.includes('한 구절 한 구절'));
});

test('each church gets its own glossary, not everyone else’s', () => {
  // One deployment serves every church: a Session per room, but a single
  // process and therefore a single environment. A flat CHURCH_GLOSSARY would
  // put every congregation's names into every other congregation's prompt.
  const env = {
    CHURCH_GLOSSARY: '목장=Mokjang',
    CHURCH_GLOSSARY_HANMAUM: '한마음교회=Hanmaum Church,권희=Kwon-hee',
    CHURCH_GLOSSARY_GRACE_CHURCH: '은혜교회=Grace Church',
  } as unknown as NodeJS.ProcessEnv;

  const hanmaum = churchGlossaryFromEnv(env, 'hanmaum');
  assert.ok(hanmaum.includes('한마음교회 = "Hanmaum Church"'));
  assert.ok(hanmaum.includes('목장 = "Mokjang"'), 'shared terms still apply');
  // The load-bearing assertion: another church's names must NOT leak in.
  assert.ok(!hanmaum.includes('Grace Church'));

  const grace = churchGlossaryFromEnv(env, 'grace-church');
  assert.ok(grace.includes('은혜교회 = "Grace Church"'));
  assert.ok(grace.includes('목장 = "Mokjang"'));
  assert.ok(!grace.includes('Kwon-hee'), 'member names must not cross churches');

  // An unconfigured room still gets the shared terms and nothing private.
  const unknown = churchGlossaryFromEnv(env, 'some-new-church');
  assert.equal(unknown, '목장 = "Mokjang"');
});

test('a church can override a shared rendering', () => {
  // The case that makes a flat list actively wrong rather than merely noisy:
  // two churches legitimately disagreeing about the same Korean word.
  const env = {
    CHURCH_GLOSSARY: '목자=shepherd',
    CHURCH_GLOSSARY_HANMAUM: '목자=Mokja',
  } as unknown as NodeJS.ProcessEnv;
  assert.equal(churchGlossaryFromEnv(env, 'hanmaum'), '목자 = "Mokja"');
  assert.equal(churchGlossaryFromEnv(env, 'other'), '목자 = "shepherd"');
});

test('glossaryEnvKey maps a slug to a legal env var name', () => {
  assert.equal(glossaryEnvKey('hanmaum'), 'CHURCH_GLOSSARY_HANMAUM');
  // Slugs are [a-z0-9-]; hyphens are not legal in env var names.
  assert.equal(glossaryEnvKey('grace-church'), 'CHURCH_GLOSSARY_GRACE_CHURCH');
  assert.equal(glossaryEnvKey('default'), 'CHURCH_GLOSSARY_DEFAULT');
});

test('stripMetaPreamble: a mid-output self-correction keeps only the corrected text', () => {
  // Spoken to a Cantonese replay's judge as one line, "Wait, I should only
  // translate what was said" included.
  assert.equal(
    stripMetaPreamble(
      'He was very happy, because he was against Christianity. This Christian, this church leader, was one more of them gone. ' +
        'Wait, I should only translate what was said. He was very happy, because he was anti-Christian. This Christian, this church leader.',
    ),
    'He was very happy, because he was anti-Christian. This Christian, this church leader.',
  );
  // An ordinary sentence with "translate" in it is left alone.
  assert.equal(stripMetaPreamble('He said we should translate the Bible into every language.'), 'He said we should translate the Bible into every language.');
});

test('stripMetaPreamble: cuts a leaked translator preamble and keeps the translation', () => {
  // Observed live (cbcgl-1011-v3 #123): this would have been spoken aloud.
  assert.equal(
    stripMetaPreamble('thinking Translate this segment, stopping where it ends - " " seems cut off mid-sentence.recalling a very similar scene from the past.'),
    'recalling a very similar scene from the past.',
  );
  assert.equal(stripMetaPreamble('Translate only this new segment: he went fishing'), '');
  // Sermon text without translator vocabulary is untouched.
  const sermon = 'He was thinking about the boat. Peter said, "I am going fishing."';
  assert.equal(stripMetaPreamble(sermon), sermon);
  assert.equal(stripMetaPreamble('Thinking of you, Lord, we pray.'), 'Thinking of you, Lord, we pray.');
});
