'use client';

import { ArrowDown } from '@phosphor-icons/react';

/**
 * The way back to the live caption once the reader has scrolled up to
 * re-read: a pill floating at the foot of the transcript, inside
 * `.ls-stage`. Rendered only while they are away from the live line.
 *
 * Chosen 2026-12-15 over a round button in the corner and a control in the
 * player's status line: labelled, under the thumb, and in the one colour
 * the screen uses for the thing to tap.
 */
export default function BackToLive({ onClick, label = 'Back to live' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="ls-back" onClick={onClick}>
      <ArrowDown weight="bold" aria-hidden /> {label}
    </button>
  );
}
