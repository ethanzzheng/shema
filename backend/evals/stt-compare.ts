/**
 * Compare recorded speech-recognition runs (scribe-realtime.ts or pilot runs)
 * with no model in the loop: how much text came back, how it was cut into
 * commits, how long each commit took to arrive after the words ended, and,
 * when human subtitles exist for the slice, the character error rate against
 * them (both sides folded to Simplified, punctuation and spaces ignored).
 *
 *   npx tsx evals/stt-compare.ts --runs yue-hw-v2,yue-hw-v3 \
 *     [--vtt ../recordings/cantonese/audio/youtube/X.zh-Hant.vtt --start 600 --duration 300]
 */
import fs from 'fs';
import path from 'path';
import { findRunDir } from './recordings';
import { foldToSimplified } from '../src/zh-script';

function arg(flag: string, dflt = ''): string {
  const a = process.argv.slice(2);
  const i = a.indexOf(flag);
  return i >= 0 && a[i + 1] ? a[i + 1] : dflt;
}

interface Final { t: number; text: string; firstWordSec?: number; lastWordEndSec?: number; audioStartSec?: number; audioEndSec?: number }

function loadFinals(label: string): Final[] {
  const dir = findRunDir(label);
  const lines = fs.readFileSync(path.join(dir, 'messages.jsonl'), 'utf8').split('\n').filter(Boolean);
  const out: Final[] = [];
  for (const l of lines) {
    const m = JSON.parse(l);
    if (m.type !== 'transcript' || !m.isFinal) continue;
    out.push({ t: m.t, text: m.korean ?? m.text ?? '', firstWordSec: m.firstWordSec, lastWordEndSec: m.lastWordEndSec, audioStartSec: m.audioStartSec, audioEndSec: m.audioEndSec });
  }
  return out;
}

/** Characters that carry meaning for the error rate: no spaces, punctuation or fillers. */
function normalise(s: string): string {
  return foldToSimplified(s)
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .replace(/[呃嗯唔啊呀哦喔嘅咁]/g, (c) => (c === '嘅' || c === '咁' ? c : ''))
    .toLowerCase();
}

function levenshtein(a: string, b: string): number {
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

function vttText(file: string, startSec: number, durationSec: number): string {
  const raw = fs.readFileSync(file, 'utf8').split('\n');
  const parts: string[] = [];
  let take = false;
  for (const line of raw) {
    const m = line.match(/^(\d\d):(\d\d):(\d\d)\.(\d\d\d) --> /);
    if (m) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
      take = s >= startSec && s < startSec + durationSec;
      continue;
    }
    if (take && line.trim() && !/^(WEBVTT|Kind:|Language:|NOTE)/.test(line)) parts.push(line.replace(/<[^>]+>/g, '').trim());
  }
  return parts.join('');
}

const pct = (x: number) => `${Math.round(x)}%`;
const q = (xs: number[], p: number): number => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

const runs = arg('--runs').split(',').map((s) => s.trim()).filter(Boolean);
if (!runs.length) throw new Error('--runs a,b,c');
const vtt = arg('--vtt');
const startSec = Number(arg('--start', '0'));
const durationSec = Number(arg('--duration', '300'));
const ref = vtt ? normalise(vttText(path.resolve(vtt), startSec, durationSec)) : '';
if (vtt) console.log(`reference: ${ref.length} chars of subtitles in [${startSec}, ${startSec + durationSec}) s`);

const rows: Record<string, string | number>[] = [];
for (const label of runs) {
  const finals = loadFinals(label);
  const text = finals.map((f) => f.text).join('');
  const hyp = normalise(text);
  const spans = finals.map((f) => (f.lastWordEndSec ?? 0) - (f.firstWordSec ?? 0)).filter((x) => x > 0);
  const delays = finals.map((f) => f.t - (f.lastWordEndSec ?? f.audioEndSec ?? NaN)).filter((x) => Number.isFinite(x));
  const chars = finals.map((f) => normalise(f.text).length);
  const row: Record<string, string | number> = {
    run: label,
    commits: finals.length,
    chars: hyp.length,
    'chars/commit p50': q(chars, 0.5),
    'span s p50': +q(spans, 0.5).toFixed(1),
    'span s p90': +q(spans, 0.9).toFixed(1),
    'delay s p50': +q(delays, 0.5).toFixed(2),
    'delay s p90': +q(delays, 0.9).toFixed(2),
  };
  if (ref) {
    const d = levenshtein(ref, hyp);
    row['CER'] = pct((d / ref.length) * 100);
    row['coverage'] = pct((hyp.length / ref.length) * 100);
  }
  rows.push(row);
}
console.table(rows);
