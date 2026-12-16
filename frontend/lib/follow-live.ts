'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Follows the live caption inside a scrolling transcript, and knows when the
 * reader has scrolled away from it.
 *
 * "Following" is the reader's intent: on until they scroll the live line out
 * of view, on again when they bring it back or tap Back to live. Nothing the
 * browser does on its own may flip it. Two things used to:
 *
 *  - our own scrolls fire scroll events like anyone else's, so they are
 *    flagged for the moment they take;
 *  - a rotation (also the address bar, the keyboard, a caption size, a late
 *    font) reflows every line while scrollTop stays put, or is clamped and
 *    fires a scroll event. Either way the view lands minutes up the sermon,
 *    and the clamp's scroll event read as the reader leaving, so the live
 *    line never came back. Now a change in the size of the box or of its
 *    content is recognised and the live line re-anchored before the paint.
 *
 * `liveSeq` names the line to keep in view (`data-seq` on the element); 0 or
 * a seq not in the DOM means the end of the transcript. `contentKey` is any
 * value that changes when lines are added.
 */
export function useFollowLive(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  liveSeq: number,
  contentKey: unknown,
): { following: boolean; onScroll: () => void; backToLive: () => void } {
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const liveSeqRef = useRef(liveSeq);
  liveSeqRef.current = liveSeq;
  // Scroll events before this time are ours, not the reader's.
  const ownScrollUntil = useRef(0);
  // The box's size and its content's height at the last layout we saw, to
  // tell a browser's scroll (a clamp, scroll anchoring) from the reader's.
  const sizeRef = useRef({ w: 0, h: 0, sh: 0 });
  const measure = (c: HTMLElement) => ({ w: c.clientWidth, h: c.clientHeight, sh: c.scrollHeight });
  const sameSize = (c: HTMLElement) => {
    const s = sizeRef.current;
    return c.clientWidth === s.w && c.clientHeight === s.h && c.scrollHeight === s.sh;
  };

  const setFollow = useCallback((on: boolean) => {
    if (followingRef.current === on) return;
    followingRef.current = on;
    setFollowing(on);
  }, []);

  const liveEl = (c: HTMLElement): HTMLElement | null =>
    liveSeqRef.current > 0 ? c.querySelector<HTMLElement>(`[data-seq="${liveSeqRef.current}"]`) : null;

  const liveInView = (c: HTMLElement): boolean => {
    const el = liveEl(c);
    if (!el) return c.scrollHeight - c.scrollTop - c.clientHeight < 60;
    const cr = c.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top < cr.bottom && r.bottom > cr.top;
  };

  /** Put the live line in the middle of the box, or the end of the transcript in view. */
  const anchor = useCallback((smooth = false) => {
    const c = scrollRef.current;
    if (!c) return;
    const el = liveEl(c);
    let top = c.scrollHeight;
    if (el) {
      // Scroll the transcript only. scrollIntoView also scrolls the page,
      // which on iOS pushed the church-name bar off the top.
      const cr = c.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      top = c.scrollTop + r.top - cr.top - (cr.height - r.height) / 2;
    }
    // A long way back is a jump; smooth scrolling across a whole sermon
    // takes seconds and reads as the page running away.
    const far = Math.abs(top - c.scrollTop) > c.clientHeight * 2.5;
    const glide = smooth && !far;
    ownScrollUntil.current = performance.now() + (glide ? 1200 : 150);
    if (glide) c.scrollTo({ top, behavior: 'smooth' });
    else c.scrollTop = top;
  }, [scrollRef]);

  const follow = useCallback(() => {
    if (followingRef.current) anchor();
  }, [anchor]);

  // A new line, or the live line moving on: follow.
  useEffect(() => { follow(); }, [follow, liveSeq, contentKey]);

  // The box or its content changed size: re-anchor before the paint.
  useEffect(() => {
    const c = scrollRef.current;
    if (!c) return;
    sizeRef.current = measure(c);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      sizeRef.current = measure(c);
      follow();
    });
    ro.observe(c);
    if (contentRef.current) ro.observe(contentRef.current);
    return () => ro.disconnect();
  }, [scrollRef, contentRef, follow]);

  const onScroll = useCallback(() => {
    const c = scrollRef.current;
    if (!c) return;
    if (!sameSize(c)) {
      // The box or its content changed size since the last layout we saw:
      // this scroll is the browser's (a clamp after a rotation, scroll
      // anchoring after a reflow), not the reader's. Intent stands; the
      // live line is re-anchored.
      sizeRef.current = measure(c);
      follow();
      return;
    }
    if (performance.now() < ownScrollUntil.current) {
      // Our scroll. A smooth one arrives in steps; it has landed once the
      // live line is in view.
      if (liveInView(c)) {
        ownScrollUntil.current = 0;
        setFollow(true);
      }
      return;
    }
    setFollow(liveInView(c));
  }, [scrollRef, follow, setFollow]);

  const backToLive = useCallback(() => {
    setFollow(true);
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    anchor(!reduce);
  }, [anchor, setFollow]);

  return { following, onScroll, backToLive };
}
