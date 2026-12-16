'use client';

import { ArrowDown } from '@phosphor-icons/react';

export type BackToLivePlacement = 'pill' | 'corner' | 'player';

/**
 * The way back to the live caption once the reader has scrolled up to
 * re-read. Rendered only while they are away from the live line.
 *
 * Three placements, a design study until one is chosen (styles in
 * listener.css): `pill`, floating at the foot of the transcript; `corner`,
 * a round button at its bottom right; `player`, the status line of the
 * player turned into the control, so nothing floats over the words.
 * The first two sit inside `.ls-stage`; the last goes where the status
 * line is.
 */
export default function BackToLive({
  placement,
  onClick,
  label = 'Back to live',
}: {
  placement: BackToLivePlacement;
  onClick: () => void;
  label?: string;
}) {
  if (placement === 'corner') {
    return (
      <button type="button" className="ls-back ls-back-corner" onClick={onClick} aria-label={label} title={label}>
        <ArrowDown weight="bold" aria-hidden />
      </button>
    );
  }
  return (
    <button type="button" className={`ls-back ls-back-${placement}`} onClick={onClick}>
      <ArrowDown weight="bold" aria-hidden /> {label}
    </button>
  );
}
