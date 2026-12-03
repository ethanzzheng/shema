'use client';

/**
 * The request form on the demo page: two fields, on the page, at the moment
 * there is something to want. Posts to /api/contact with the same contract
 * as the homepage's form (useContactSubmit in components/home/HomeV2.tsx):
 * JSON, `_subject` for the mail's subject, `_replyto`, and every other string
 * field as a line of the email. The lead is tagged with the page and what the
 * visitor was doing, so it can be told apart from a homepage request.
 */

import { useCallback, useRef, useState } from 'react';
import { ArrowRight, Check, Church, EnvelopeSimple } from '@phosphor-icons/react';

type SubmitState = 'idle' | 'sending' | 'success' | 'error';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED = ['church', 'email'];

export default function DemoAsk({
  eyebrow,
  title,
  body,
  cta,
  prefix,
  meta,
  onSent,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  body: string;
  cta: string;
  /** Distinct field ids, so the live and end forms can both exist on one page. */
  prefix: string;
  /** Tagged onto the email: direction, sample or microphone. */
  meta: Record<string, string>;
  onSent?: () => void;
  className?: string;
}) {
  const [state, setState] = useState<SubmitState>('idle');
  const [invalid, setInvalid] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const clear = (name: string) => { if (invalid === name) setInvalid(''); };

  const onSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (state === 'sending' || state === 'success') return;
    const form = formRef.current;
    if (!form) return;
    const data = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
    setInvalid('');
    for (const name of REQUIRED) {
      const v = (data[name] ?? '').trim();
      if (!v || (name === 'email' && !EMAIL_RE.test(v))) {
        setInvalid(name);
        (form.elements.namedItem(name) as HTMLElement | null)?.focus();
        return;
      }
    }
    setState('sending');
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...data, ...meta, page: '/demo', _subject: 'New demo request — Shema (from the live demo)', _replyto: data.email }),
      });
      const out = await res.json().catch(() => ({}));
      if (!out.success) throw new Error('send failed');
      setState('success');
      onSent?.();
    } catch {
      setState('error');
    }
  }, [state, meta, onSent]);

  return (
    <section className={`v2-card dm-ask ${className}`}>
      {state === 'success' ? (
        <div className="v2-form-done" role="status">
          <span className="v2-form-done-icon"><Check weight="bold" aria-hidden /></span>
          <h3>Thank you. We&apos;ll be in touch.</h3>
          <p>Expect a reply within two business days. We&apos;ll ask for a recent sermon recording to tune it to your pastor.</p>
        </div>
      ) : (
        <>
          {eyebrow && <div className="v2-eyebrow">{eyebrow}</div>}
          <h3>{title}</h3>
          <p>{body}</p>
          <form ref={formRef} className="v2-form dm-mini-form" onSubmit={onSubmit} noValidate>
            <div className={`v2-float${invalid === 'church' ? ' invalid' : ''}`}>
              <Church weight="duotone" aria-hidden className="v2-float-icon" />
              <input id={`${prefix}-church`} name="church" placeholder=" " autoComplete="organization" onInput={() => clear('church')} />
              <label htmlFor={`${prefix}-church`}>Church name</label>
            </div>
            <div className={`v2-float${invalid === 'email' ? ' invalid' : ''}`}>
              <EnvelopeSimple weight="duotone" aria-hidden className="v2-float-icon" />
              <input id={`${prefix}-email`} name="email" type="email" placeholder=" " autoComplete="email" onInput={() => clear('email')} />
              <label htmlFor={`${prefix}-email`}>Your email</label>
            </div>
            {/* Honeypot: bots fill every field; the Worker drops those quietly. */}
            <input type="text" name="_gotcha" tabIndex={-1} autoComplete="off" className="dm-hp" aria-hidden />
            <button type="submit" className="v2-btn v2-btn-ink v2-form-submit" disabled={state === 'sending'}>
              {state === 'sending' ? <><span className="dm-spin" aria-hidden /> Sending…</> : <>{cta} <ArrowRight weight="bold" aria-hidden className="v2-arrow" /></>}
            </button>
            <p className="v2-form-note" role="status">
              {state === 'error'
                ? <>That didn&apos;t send. Email us at <a href="mailto:shematranslate@gmail.com?subject=Demo%20request">shematranslate@gmail.com</a> instead.</>
                : invalid === 'email'
                  ? 'Please enter a valid email address.'
                  : invalid
                    ? 'Please fill in the highlighted field.'
                    : 'We reply within two business days.'}
            </p>
          </form>
        </>
      )}
    </section>
  );
}
