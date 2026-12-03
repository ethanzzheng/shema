/**
 * The congregation's phone on the demo page, drawn with the listener's own
 * classes (components/app/app.css) so it is the real screen and not a picture
 * of one. A bezel at laptop size; on a phone it is a plain card, since the
 * visitor is already holding one (demo.css).
 *
 * Before the demo starts it shows a sample in the chosen direction and is
 * decorative; once it is running it carries the real captions.
 */

import type { RefObject } from 'react';
import { Pause, Play } from '@phosphor-icons/react';

export type PhoneStatus = 'live' | 'paused' | 'ended';

export default function PhoneListener({
  status,
  outputs,
  outLang,
  partial,
  partialLang,
  voice,
  empty,
  capsRef,
  decorative = false,
}: {
  status: PhoneStatus;
  /** Translated lines, oldest first; the last one is the bright one. */
  outputs: string[];
  outLang: string;
  /** A tentative next line in the source language, as the listener shows it. */
  partial?: string;
  partialLang?: string;
  voice: string;
  /** Shown while there are no lines yet. */
  empty?: string;
  capsRef?: RefObject<HTMLDivElement>;
  decorative?: boolean;
}) {
  const label = status === 'live' ? 'Live' : status === 'paused' ? 'Paused' : 'Ended';
  return (
    <div className="dm-phone" aria-hidden={decorative || undefined}>
      <div className="dm-phone-island" aria-hidden />
      <div className="ap-listen ap-cap-s">
        <header className="ap-listen-top">
          <span className="dm-phone-title">Your church</span>
          <span className={`ap-status${status === 'live' ? ' live' : ''}`}><span className="ap-dot" />{label}</span>
        </header>
        <div ref={capsRef} className="ap-captions dm-phone-caps" aria-live={decorative ? undefined : 'polite'}>
          {outputs.length === 0 && empty && <p className="dm-phone-empty">{empty}</p>}
          {outputs.map((t, i) => (
            <p key={`${i}-${t.slice(0, 12)}`} lang={outLang} className={i === outputs.length - 1 ? 'ap-cap-now' : 'ap-cap-heard'}>{t}</p>
          ))}
          {partial && <p className="ap-cap-next" lang={partialLang}>{partial}<span className="ap-caret" aria-hidden /></p>}
        </div>
        <footer className="ap-player">
          <div className="ap-player-row">
            <span className="ap-play" aria-hidden>{status === 'live' ? <Pause weight="fill" /> : <Play weight="fill" />}</span>
            <div className="ap-player-label">
              <strong>{voice} audio</strong>
              <span className={status === 'live' ? 'ap-ok' : 'ap-muted'}>{label}</span>
            </div>
            <div className="dm-phone-sizes" aria-hidden><span>A</span><span className="on">A</span><span>A</span></div>
          </div>
        </footer>
      </div>
    </div>
  );
}
