/**
 * Progressive MP3 playback via MediaSource Extensions.
 *
 * The backend forwards each sentence's MP3 chunks as they synthesise (in order),
 * so we append them to a single `audio/mpeg` SourceBuffer and let the browser
 * play a continuous stream — audio starts before a clip finishes synthesising,
 * and clips run gaplessly into each other.
 *
 * Playback deliberately runs through a real HTMLAudioElement and NEVER
 * through an AudioContext: the OS treats a playing media element like a
 * podcast (keeps it alive with the screen off / app switched, shows
 * lock-screen controls via Media Session), whereas AudioContext output is
 * suspended in the background on iOS.
 *
 * Chrome/Android support `audio/mpeg` in classic MediaSource; iOS 17.1+
 * provides ManagedMediaSource instead — use it when present. Call
 * `isSupported()` and fall back to the per-clip AudioPlaybackQueue if
 * neither works (older iPhones — those will pause in the background).
 */

import { silencePad } from './silence-mp3';

/** ManagedMediaSource (iOS/Safari 17.1+) or classic MediaSource, if usable. */
function mediaSourceClass(): typeof MediaSource | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  for (const MS of [w.ManagedMediaSource, w.MediaSource]) {
    if (MS && typeof MS.isTypeSupported === 'function' && MS.isTypeSupported('audio/mpeg')) return MS;
  }
  return null;
}

export class AudioStreamPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaSource | null = null;
  private sourceBuffer: SourceBuffer | null = null;
  private objectUrl: string | null = null;
  private pending: { bytes: Uint8Array; seq: number | null }[] = [];
  private active = false;
  private volume = 1;
  private muted = false;
  private sinkId = '';

  // ── Continuous silence fill ───────────────────────────────────────────────
  // Translation gaps drain the buffer at nearly every sentence boundary. A
  // drained MediaSource element is not paused, it is *buffering* — so the
  // browser resumes on its own the instant the next clip's first bytes land,
  // and the listener hears the sentence onset immediately.
  //
  // An earlier fix tried to correct a related problem (the first word being
  // clipped on phones) by seeking ~0.3s backwards into the previous clip's
  // silent tail on every resume. That seek necessarily runs AFTER the browser
  // has already resumed, so the onset played, then replayed: "Go- God says…",
  // on nearly every sentence. Reported from the field, reproduced in
  // test/audio-stream.test.ts.
  //
  // Both problems have one cause — letting the buffer run dry — so the buffer
  // is simply never allowed to run dry. When no real audio is queued and the
  // lead is short, silence is appended ahead of the playhead. The device stays
  // awake through the gap, the next clip starts on a warm output, nothing is
  // ever seeked to, and `currentTime` is strictly monotonic.
  //
  // Padding only happens when there is no real audio waiting, so speech is
  // never delayed and a genuine backlog still reads as a backlog to the
  // catch-up logic below.
  private static readonly FILL_AHEAD_SEC = 0.4;
  /** Hidden tabs get throttled timers, so hold a deeper cushion there. */
  private static readonly FILL_AHEAD_HIDDEN_SEC = 0.9;
  /** Only our own code decides when to play; an external pause must stick. */
  private wantPlaying = false;
  /** Disabled for the session if the device rejects a pad append. */
  private padSupported = true;
  private padsAppended = 0;
  /**
   * How many clips have been announced but not yet finished.
   *
   * The fill must NEVER run mid-clip. A sentence arrives as many chunks, so
   * between two chunks of the SAME sentence `pending` is momentarily empty —
   * and if the buffered lead is thin at that instant, the old guard happily
   * spliced ~290ms of silence into the middle of a word. Reported from the
   * second live service as audio cutting out mid-word ("au--io"), 10-15 times
   * across the sermon. Silence is only ever safe BETWEEN sentences.
   */
  private clipsOpen = 0;
  /**
   * When the last real chunk landed. A clip whose chunks have stopped arriving
   * is treated as finished even if its audio_end never came — see topUpSilence.
   */
  private lastChunkAt = 0;
  /**
   * A sentence's chunks arrive milliseconds apart. Five seconds of silence
   * mid-clip means its audio_end is never coming (TTS failed, the socket
   * blipped, the sentence was abandoned on stop), and continuing to suppress
   * the fill on its behalf would drain the buffer before every later sentence.
   * Comfortably longer than the worst mid-sentence jitter seen in a service.
   */
  private static readonly CLIP_STALE_MS = 5000;
  /** Times a stuck clip counter was cleared — a lost audio_end, counted. */
  private fillRecoveries = 0;
  /**
   * Below this buffered lead, a new sentence is considered to be starting on a
   * cold output and gets a silent runway first. Measured from real services:
   * TTS clips carry a median of only ~52ms of lead-in silence of their own, so
   * the first phoneme begins almost at sample 0 and a resume transient removes
   * the word rather than shortening it.
   */
  private static readonly LEAD_IN_MIN_SEC = 0.35;
  /** The seq a lead-in pad has already been laid down for. */
  private leadInSeq: number | null = null;
  private leadIns = 0;
  private starved = true; // diagnostics only now: nothing seeks on it

  // ── Stall watchdog ────────────────────────────────────────────────────────
  // Observed live on iPhone: the page stays connected and text keeps
  // flowing, but the media pipeline dies silently (MediaSource closes after
  // an OS interruption / element error / appends failing) and the sermon
  // goes mute with the UI still saying "live". There is no in-place recovery
  // from a closed MediaSource — detect the death and ask the owner to
  // REBUILD the whole player.
  /** Fired once when the stream is unrecoverably stalled. */
  onStalled: (() => void) | null = null;
  /**
   * The browser refused to play (true) or playback started (false). iOS
   * refuses play() without a tap on an element that was never tapped, so the
   * owner shows a tap button instead of a silent page that still says "live".
   */
  onPlayBlocked: ((blocked: boolean) => void) | null = null;
  /** Listeners this player attached to the element; removed on stop(). */
  private elListeners: [string, () => void][] = [];
  /** Listener opt-out for automatic catch-up speed (rate pins to 1.0). */
  catchUpEnabled = true;
  /**
   * The fastest catch-up rate. Korean output stays at 1.05: the Korean voice
   * already says more syllables a second than the English one, and at 1.15
   * (stacked on any TTS speed) Korean listeners found it too fast to follow.
   */
  maxCatchUpRate = 1.15;
  /** Where the catch-up ramp is heading (rates glide, never jump). */
  private rateTarget = 1.0;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private lastProgressTime = -1;
  private lastTickAt = 0;
  private lastTickHidden = false;
  private stallTicks = 0;
  private appendFailures = 0;
  private hadOpened = false;
  private startedAtMs = 0;

  // ── Stutter instrumentation ──
  // The bug the pilot reported ("Go- God says…") is the playhead moving BACK
  // into audio the listener already heard. It is provable headlessly, and the
  // regression tests do that, but in a real service nothing counted it — so a
  // regression could only be caught by someone noticing it in the pews.
  //
  // Both numbers come from state the player already had; only the counting is
  // new. A tolerance keeps float jitter and ordinary seek noise out: a stutter
  // anyone can hear is far longer than this.
  private static readonly REPLAY_TOLERANCE_SEC = 0.25;
  /** Highest currentTime reached — audio at or below this has been heard. */
  private maxPlayed = 0;
  /** Times the playhead jumped back into already-played audio. */
  private replays = 0;
  /** Times the buffer ran dry under the playhead ('waiting'). */
  private underruns = 0;

  private checkHealth(): void {
    const el = this.audioEl;
    const ms = this.mediaSource;
    if (!this.active || !el || !ms) return;

    // Background tabs get their timers clamped, and a frozen page stops them
    // outright, so two consecutive samples can be a minute apart or straddle a
    // suspension during which the playhead legitimately did not move. Judging
    // health on that produces a false "dead" verdict, and the rebuild it
    // triggers constructs a fresh Audio() with no user gesture — autoplay
    // blocked, permanent silence, UI still saying "live". That is the reported
    // phone-lock symptom, so skip all fatal decisions across such a gap.
    const now = Date.now();
    const gap = now - this.lastTickAt;
    const wasHidden = this.lastTickHidden;
    this.lastTickAt = now;
    this.lastTickHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (gap > 4000 || wasHidden || this.lastTickHidden) {
      this.stallTicks = 0;
      this.lastProgressTime = el.currentTime;
      return;
    }
    if (ms.readyState === 'closed') {
      // 'closed' is the NORMAL state until the element attaches the source —
      // fatal only if it closed after opening, or never opens at all.
      if (this.hadOpened) return this.fatal('MediaSource closed');
      if (Date.now() - this.startedAtMs > 8000) return this.fatal('MediaSource never opened');
      return;
    }
    if (el.error) return this.fatal(`element error: ${el.error.message || el.error.code}`);
    const end = this.bufferedEnd();
    const ahead = end !== null ? end - el.currentTime : 0;

    // ── Drift catch-up ──────────────────────────────────────────────────
    // Dense preaching outpaces the pipeline (Korean renderings often take
    // longer to SAY than the English did), so the queued audio can drift
    // minutes behind live. Nothing is ever dropped — instead, when the
    // backlog runs deep, play slightly fast (browsers pitch-correct by
    // default, so it just sounds brisk) and ease back to 1.0 near live.
    // Tiers tuned against a measured live emission ratio of 1.23x (fast
    // preacher + Korean rendering): the first tier must BEAT that ratio or
    // backlog creeps until the next tier. Steady state ≈ the first threshold.
    // Floor at ~10s: catching up all the way to the live edge sounds CHOPPY —
    // the buffer hits zero between clips (each sentence costs ~2-3s of
    // pipeline latency) and every line starts from a starvation-resume.
    // A deliberate cushion absorbs those inter-clip gaps; only genuine
    // speaker pauses reach the listener's ears.
    // 1.15x max: gentle enough to stack with a TTS-side speed bump without
    // reaching the 1.3-1.5x territory reviewers reject. Deep backlogs rely
    // on the Jump-to-live control, not speed.
    if (!this.catchUpEnabled) this.rateTarget = 1.0;
    else if (ahead > 15) this.rateTarget = this.maxCatchUpRate;
    else if (ahead < 10) this.rateTarget = 1.0; // hysteresis: hold target between 10-15s
    // RAMP toward the target — abrupt rate jumps glitch audibly (a brief
    // stutter at every tier change). ~0.08 per 1.5s tick ≈ a gentle glide.
    const cur = el.playbackRate;
    let next = cur;
    if (Math.abs(this.rateTarget - cur) <= 0.08) next = this.rateTarget;
    else next = Math.round((cur + Math.sign(this.rateTarget - cur) * 0.08) * 100) / 100;
    if (next !== cur) {
      el.playbackRate = next;
      if (next === this.rateTarget) console.log(`[AudioStream] backlog ${ahead.toFixed(1)}s → playbackRate ${next}`);
    }

    // Silence fill keeps the lead near FILL_AHEAD_SEC, so the old `ahead > 1.5`
    // gate would now disable this watchdog entirely. Because data ahead is
    // guaranteed, a much smaller margin is enough — and a frozen playhead with
    // any real lead is unambiguous. Only check while we actually want to be
    // playing, so a deliberate pause is never mistaken for a stall.
    if (ahead > 0.25 && this.wantPlaying && !el.paused) {
      if (el.currentTime === this.lastProgressTime) {
        this.stallTicks++;
        if (this.stallTicks === 2) this.tryPlay();
        if (this.stallTicks >= 4) return this.fatal('playhead frozen with buffered audio');
      } else {
        this.stallTicks = 0;
      }
    } else {
      this.stallTicks = 0;
    }
    this.lastProgressTime = el.currentTime;

    // Backstop driver for the fill, in case append/timeupdate both go quiet.
    this.topUpSilence();
    // Now that nothing ever seeks backwards, played audio can be released on a
    // schedule instead of only under quota pressure — the fill adds data during
    // long silences that would otherwise accumulate for the whole service.
    this.evictPlayed();
  }

  private fatal(reason: string): void {
    console.warn(`[AudioStream] unrecoverable stall (${reason}) — requesting rebuild`);
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    const cb = this.onStalled;
    this.onStalled = null; // fire once
    cb?.();
  }

  // ── Spoken-seq tracking ───────────────────────────────────────────────────
  // Each appended chunk carries its sentence seq, so we can map every seq to
  // its time range in the element's timeline. On 'timeupdate' we report which
  // seq the playhead is inside — that's the sentence actually being HEARD
  // (translations arrive ahead of their audio, so "latest translation" runs
  // ahead of the ear). Accuracy is bounded by append granularity (~±0.3s).
  onSeqPlaying: ((seq: number) => void) | null = null;
  private seqRanges = new Map<number, { start: number; end: number }>();
  private lastAppendedSeq: number | null = null;
  private lastNotifiedSeq: number | null = null;

  static isSupported(): boolean {
    return mediaSourceClass() !== null;
  }

  /** The element playing this stream; pass it to the next player's start(). */
  get element(): HTMLAudioElement | null {
    return this.audioEl;
  }

  /**
   * The first start must run inside a user gesture so autoplay is unlocked.
   *
   * A rebuild should pass the previous player's element. iOS unlocks playback
   * per element, on a tap: a fresh Audio() made later, e.g. when the listener
   * comes back from another app, is refused, and the sermon went silent while
   * the page still said "live". The same element with a new source plays.
   */
  start(reuse?: HTMLAudioElement | null): void {
    if (this.active) return;
    const MS = mediaSourceClass();
    if (!MS) return;
    this.active = true;
    this.wantPlaying = true;

    this.audioEl = reuse ?? new Audio();
    this.audioEl.autoplay = true;
    this.audioEl.volume = this.volume;
    this.audioEl.muted = this.muted;
    // Pitch-corrected rate changes (explicit: Safari needs the webkit name).
    const elp = this.audioEl as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean };
    elp.preservesPitch = true;
    elp.webkitPreservesPitch = true;
    if (this.sinkId) this.setSinkId(this.sinkId);
    // Declare this as long-form playback audio. With the default 'auto',
    // WebKit can classify a MediaSource-fed element in a way that respects the
    // ringer switch and does not survive screen lock — the exact symptom
    // reported from the pew.
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'playback';
      } catch {
        /* not supported on this engine */
      }
    }
    // Podcast-style element: inline (no fullscreen takeover on iOS)...
    (this.audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    this.audioEl.setAttribute('playsinline', '');
    // ...and ManagedMediaSource requires remote playback (AirPlay) disabled.
    const w = window as unknown as { ManagedMediaSource?: typeof MediaSource };
    if (w.ManagedMediaSource && MS === w.ManagedMediaSource) {
      (this.audioEl as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
    }
    // 'waiting' means the buffer ran dry. With the fill running this should be
    // rare; it is kept purely as a signal (nothing seeks on it any more) and
    // as a prompt to top up immediately rather than wait for the next tick.
    this.listen('waiting', () => {
      this.starved = true;
      this.underruns++;
      this.topUpSilence();
    });
    this.listen('playing', () => {
      this.starved = false;
      this.setBlocked(false);
    });
    // Report which sentence the playhead is inside (fires ~4x/second).
    // Also the primary fill driver: a media event, so unlike a timer it keeps
    // firing at full rate while the tab is hidden and audio is playing.
    this.listen('timeupdate', () => {
      this.topUpSilence();
      if (this.audioEl) {
        const now = this.audioEl.currentTime;
        if (now + AudioStreamPlayer.REPLAY_TOLERANCE_SEC < this.maxPlayed) this.replays++;
        else if (now > this.maxPlayed) this.maxPlayed = now;
      }
      if (!this.onSeqPlaying || !this.audioEl) return;
      const t = this.audioEl.currentTime;
      for (const [seq, r] of this.seqRanges) {
        if (t >= r.start && t < r.end) {
          if (seq !== this.lastNotifiedSeq) {
            this.lastNotifiedSeq = seq;
            this.onSeqPlaying(seq);
          }
          return;
        }
      }
    });
    this.mediaSource = new MS();
    this.objectUrl = URL.createObjectURL(this.mediaSource);
    this.audioEl.src = this.objectUrl;
    this.mediaSource.addEventListener('sourceopen', this.onSourceOpen);
    this.mediaSource.addEventListener('sourceclose', () => {
      // Only fatal if it had actually opened; a close during attach is part
      // of normal setup churn.
      if (this.active && this.hadOpened) this.fatal('sourceclose event');
    });
    // Keep the element in the document. A detached HTMLAudioElement is
    // spec-protected from GC while playing, but WebKit has a history of
    // lifecycle and now-playing-attribution bugs with detached media, and the
    // cost of being wrong here is the whole background-playback feature.
    // Inline styles rather than `hidden`/`display:none`, which some engines
    // treat differently for media elements.
    try {
      const el = this.audioEl as unknown as HTMLElement;
      el.setAttribute('style', 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none');
      if (!el.parentNode) document.body.appendChild(el);
    } catch {
      /* SSR or a detached document — playback works either way */
    }
    this.startedAtMs = Date.now();
    this.lastTickAt = Date.now();
    this.healthTimer = setInterval(() => this.checkHealth(), 1500);
    this.tryPlay();
    // Debug handle for live diagnosis (harmless; not part of any API).
    (window as unknown as Record<string, unknown>).__shemaStream = this;
  }

  private listen(type: string, fn: () => void): void {
    this.audioEl?.addEventListener(type, fn);
    this.elListeners.push([type, fn]);
  }

  /** play(), reporting a refusal so the owner can ask for a tap. */
  private tryPlay(): void {
    const el = this.audioEl;
    if (!el) return;
    el.play().catch((e: unknown) => {
      // AbortError is a pause() or new source interrupting a pending play: normal.
      if ((e as DOMException)?.name === 'NotAllowedError' && this.wantPlaying && this.audioEl === el) {
        this.setBlocked(true);
      }
    });
  }

  private blocked = false;
  private setBlocked(b: boolean): void {
    if (b === this.blocked) return;
    this.blocked = b;
    if (b) console.warn('[AudioStream] play() refused without a tap');
    this.onPlayBlocked?.(b);
  }

  /** Start playing again if something paused us, without skipping ahead. */
  nudge(): void {
    if (this.wantPlaying && this.audioEl?.paused) this.tryPlay();
  }

  /** Seconds the playhead has played (media time); for spotting a frozen player. */
  get playheadSeconds(): number {
    return this.audioEl?.currentTime ?? 0;
  }

  private onSourceOpen = (): void => {
    this.hadOpened = true;
    if (!this.mediaSource || this.sourceBuffer) return;
    try {
      const sb = this.mediaSource.addSourceBuffer('audio/mpeg');
      sb.mode = 'sequence'; // concatenate appends back-to-back regardless of timestamps
      sb.addEventListener('updateend', this.flush);
      this.sourceBuffer = sb;
      this.flush();
    } catch (e) {
      console.error('[AudioStream] addSourceBuffer failed:', e);
    }
  };

  /** A sentence's audio has begun streaming — suppress the fill until it ends. */
  noteClipStart(): void {
    // Set, not increment. Sentences are emitted in order and never overlap, so
    // a new clip starting is itself proof the previous one ended — which also
    // makes a missed audio_end self-heal at the next sentence instead of
    // pinning the counter above zero for the rest of the service.
    this.clipsOpen = 1;
    this.lastChunkAt = Date.now();
  }

  /** A sentence's audio is complete; the gap after it is safe to pad. */
  noteClipEnd(): void {
    if (this.clipsOpen > 0) this.clipsOpen--;
  }

  /** Enqueue a decoded MP3 chunk for playback, tagged with its sentence seq. */
  appendChunk(bytes: Uint8Array, seq?: number): void {
    if (!this.active || bytes.length === 0) return;
    this.pending.push({ bytes, seq: seq ?? null });
    this.lastChunkAt = Date.now();
    this.flush();
  }

  private flush = (): void => {
    const sb = this.sourceBuffer;
    if (!sb) return;

    // The previous append has landed — extend its seq's time range to the
    // new buffered end.
    if (!sb.updating && this.lastAppendedSeq !== null) {
      const r = this.seqRanges.get(this.lastAppendedSeq);
      const end = this.bufferedEnd();
      if (r && end !== null && end > r.end) r.end = end;
    }

    if (sb.updating || this.pending.length === 0) {
      // Nothing real to append — top up with silence so the element keeps
      // producing audio instead of underrunning between sentences.
      if (!sb.updating) this.topUpSilence();
      return;
    }

    // ── Lead-in ───────────────────────────────────────────────────────────
    // A sentence must never be the first thing a cold output has to render.
    // The clips themselves carry a median of only ~52ms of leading silence, so
    // if the buffer has gone thin the resume transient eats the opening word
    // outright — reported from the field as "this is" heard as "is".
    //
    // Only when there is nothing else queued: a backlog means audio is already
    // flowing and speech must never be delayed to insert silence.
    const head = this.pending[0];
    if (
      this.padSupported &&
      this.pending.length === 1 &&
      head.seq !== null &&
      head.seq !== this.lastAppendedSeq &&
      head.seq !== this.leadInSeq &&
      this.audioEl
    ) {
      const end = this.bufferedEnd();
      const lead = end === null ? null : (end - this.audioEl.currentTime) / (this.audioEl.playbackRate || 1);
      // end === null is the very first clip of the stream, which anchors the
      // timeline and must be appended as-is.
      if (lead !== null && lead < AudioStreamPlayer.LEAD_IN_MIN_SEC) {
        try {
          sb.appendBuffer(silencePad() as BufferSource);
          this.padsAppended++;
          this.leadIns++;
          this.leadInSeq = head.seq;
          // The sentence itself stays queued; the next updateend appends it
          // directly behind this runway.
          return;
        } catch {
          // Fall through and append the sentence: late speech beats no speech.
        }
      }
    }

    const next = this.pending.shift()!;
    if (next.seq !== null && !this.seqRanges.has(next.seq)) {
      const start = this.bufferedEnd() ?? 0;
      this.seqRanges.set(next.seq, { start, end: start });
      // Bound the map: prune entries far behind the playhead.
      if (this.seqRanges.size > 60) {
        const oldest = this.seqRanges.keys().next().value;
        if (oldest !== undefined) this.seqRanges.delete(oldest);
      }
    }
    try {
      sb.appendBuffer(next.bytes as BufferSource);
      if (next.seq !== null) this.lastAppendedSeq = next.seq;
      this.appendFailures = 0;
    } catch (e) {
      if ((e as DOMException)?.name === 'QuotaExceededError') {
        this.evictPlayed();
        this.pending.unshift(next); // retry on next updateend, after eviction frees space
      } else {
        console.error('[AudioStream] appendBuffer failed:', e);
        // A SourceBuffer that keeps rejecting appends is dead — every later
        // chunk would fail too while the page still looks "live".
        if (++this.appendFailures >= 3) this.fatal('appendBuffer failing repeatedly');
      }
    }

    // Resume only if WE want playback. Resuming on any paused element would
    // undo a lock-screen or OS pause on the very next chunk.
    if (this.wantPlaying && this.audioEl && this.audioEl.paused) this.tryPlay();
  };

  /**
   * Keep real audio buffered ahead of the playhead by appending silence when
   * the pipeline has nothing to send. Deliberately yields to real audio: if
   * any speech is queued it returns immediately, so padding can never delay a
   * sentence, and a genuine backlog still looks like one to the catch-up
   * tiers.
   */
  private topUpSilence(): void {
    const el = this.audioEl;
    const sb = this.sourceBuffer;
    if (!el || !sb || !this.active || !this.padSupported || sb.updating) return;
    if (this.pending.length > 0) return; // real audio wins, always
    // A clip is still streaming: its remaining chunks are in flight, and
    // padding here would land inside a word. But only while they really are in
    // flight — a clip whose chunks stopped arriving long ago is over, whatever
    // its audio_end did, and must not keep the fill switched off.
    if (this.clipsOpen > 0) {
      if (Date.now() - this.lastChunkAt < AudioStreamPlayer.CLIP_STALE_MS) return;
      this.clipsOpen = 0;
      this.fillRecoveries++;
      console.warn('[AudioStream] clip never ended; resuming the silence fill');
    }
    const end = this.bufferedEnd();
    if (end === null) return; // nothing buffered yet; the first clip anchors the timeline

    // Buffered lead is in MEDIA seconds but is consumed at playbackRate, so
    // during catch-up (up to 1.15x) it is worth less wall-clock time.
    const aheadWall = (end - el.currentTime) / (el.playbackRate || 1);
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const target = hidden
      ? AudioStreamPlayer.FILL_AHEAD_HIDDEN_SEC
      : AudioStreamPlayer.FILL_AHEAD_SEC;
    if (aheadWall >= target) return;

    try {
      sb.appendBuffer(silencePad() as BufferSource);
      this.padsAppended++;
    } catch (e) {
      if ((e as DOMException)?.name === 'QuotaExceededError') {
        this.evictPlayed();
        return;
      }
      // A device that will not take the pad still plays fine without it —
      // degrade rather than spam failures into the append-failure watchdog.
      console.warn('[AudioStream] silence pad rejected; disabling fill for this session:', e);
      this.padSupported = false;
    }
  }

  private bufferedEnd(): number | null {
    const sb = this.sourceBuffer;
    if (!sb || sb.buffered.length === 0) return null;
    return sb.buffered.end(sb.buffered.length - 1);
  }

  /** Free SourceBuffer quota by dropping audio that has already played. */
  private evictPlayed(): void {
    const sb = this.sourceBuffer;
    const el = this.audioEl;
    if (!sb || !el || sb.updating || sb.buffered.length === 0) return;
    try {
      const start = sb.buffered.start(0);
      const target = Math.max(start, el.currentTime - 2);
      if (target > start) sb.remove(start, target);
    } catch {
      /* remove can throw if updating; ignore */
    }
  }

  /** New broadcast — clear anything queued; the stream itself continues. */
  reset(): void {
    this.pending = [];
    this.starved = true;
    this.clipsOpen = 0;
    // Seq numbering restarts with the new broadcast; old ranges would
    // mis-attribute the new timeline.
    this.seqRanges.clear();
    this.lastAppendedSeq = null;
    this.lastNotifiedSeq = null;
  }

  stop(): void {
    this.active = false;
    this.wantPlaying = false;
    this.pending = [];
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    try {
      if (this.mediaSource && this.mediaSource.readyState === 'open') {
        this.mediaSource.endOfStream();
      }
    } catch {
      /* ignore */
    }
    if (this.audioEl) {
      for (const [type, fn] of this.elListeners) this.audioEl.removeEventListener(type, fn);
      this.elListeners = [];
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.audioEl.load();
    }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.sourceBuffer = null;
    this.mediaSource = null;
    this.audioEl = null;
    this.objectUrl = null;
  }

  /** Seconds of audio buffered ahead of the playhead (how far behind live). */
  get backlogSeconds(): number {
    const el = this.audioEl;
    const end = this.bufferedEnd();
    if (!el || end === null) return 0;
    return Math.max(0, end - el.currentTime);
  }

  /**
   * Skip to ~1s behind the freshest buffered audio. Nothing is lost — the
   * transcript keeps every line — the listener just stops hearing old
   * content. Used by the "Jump to live" control when drift runs deep.
   */
  jumpToLive(): void {
    const el = this.audioEl;
    const sb = this.sourceBuffer;
    const end = this.bufferedEnd();
    if (!el || !sb || end === null) return;
    const start = sb.buffered.length > 0 ? sb.buffered.start(sb.buffered.length - 1) : 0;
    try {
      el.currentTime = Math.max(start, end - 1.0);
    } catch {
      /* seek can throw mid-update; the catch-up rate keeps working regardless */
    }
    this.rateTarget = 1.0;
    el.playbackRate = 1.0;
    this.tryPlay();
  }

  /** Output volume, 0–1. Applies immediately and to future start() calls. */
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.audioEl) this.audioEl.volume = this.volume;
  }

  /**
   * Mute (the listener's Pause). iOS ignores the `volume` property on media
   * elements, so muting is the only cross-platform silence; the stream keeps
   * flowing so resuming stays near-live. Survives player rebuilds.
   */
  setMuted(m: boolean): void {
    this.muted = m;
    if (this.audioEl) this.audioEl.muted = m;
  }

  /**
   * Really pause, rather than muting a still-running element.
   *
   * Muting was chosen so a resume could stay near live, but every platform
   * treats an inaudible page as a background-suspension candidate — a listener
   * who paused and pocketed their phone was the most reliable way to lose
   * audio permanently. Pausing is also what the lock-screen transport and
   * MediaSession actually read, so the OS state now matches what the user did.
   */
  pause(): void {
    this.wantPlaying = false;
    this.audioEl?.pause();
  }

  /** Resume and skip the accumulated backlog — you cannot hear what you missed. */
  resume(): void {
    this.wantPlaying = true;
    this.jumpToLive();
    this.tryPlay();
  }

  /**
   * Playback health for this listener, for reporting at the end of a service.
   *
   * `replays` is the one that matters: it counts the playhead moving back into
   * audio already heard, which is what the congregation reports as stuttering.
   * Pair it with `secondsPlayed` — two replays across an hour is nothing, two
   * across five minutes is a regression.
   */
  stats(): {
    replays: number;
    underruns: number;
    padsAppended: number;
    secondsPlayed: number;
    leadIns: number;
    fillRecoveries: number;
    padSupported: boolean;
  } {
    return {
      replays: this.replays,
      underruns: this.underruns,
      padsAppended: this.padsAppended,
      secondsPlayed: Math.round(this.maxPlayed),
      // Instrumentation for the clipped-onset report. padSupported false means
      // the device rejected a pad and the fill is off for the session;
      // fillRecoveries counts clips whose audio_end never arrived.
      leadIns: this.leadIns,
      fillRecoveries: this.fillRecoveries,
      padSupported: this.padSupported,
    };
  }

  /**
   * Route playback to a specific audio OUTPUT device (setSinkId — Chrome/
   * Edge; a no-op where unsupported). Survives player rebuilds. Lets /speak
   * capture from a USB interface while sending translated audio to the
   * headphone jack feeding the church system.
   */
  setSinkId(id: string): void {
    this.sinkId = id;
    const el = this.audioEl as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    el?.setSinkId?.(id).catch((e) => console.warn('[AudioStream] setSinkId failed:', e));
  }

  get isActive(): boolean {
    return this.active;
  }
}

/** Decode a base64 string to bytes (for MP3 chunks arriving over JSON WS). */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
