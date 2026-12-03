/**
 * Clerk is scoped to the demo route rather than the whole app.
 *
 * The staff pages have their own Phase A auth and do not need Clerk; wrapping
 * the root layout would put a second identity system in front of /speak and
 * /host for no reason, and would load Clerk's bundle on the listener page that
 * congregants open on a phone in a pew.
 */

import type { Viewport } from 'next';
import { ClerkProvider } from '@clerk/nextjs';

// The demo is always light, like the homepage it is reached from, whatever
// the phone's setting (.v2-light in demo/page.tsx).
export const viewport: Viewport = { themeColor: '#F7F7F7' };

export default function DemoLayout({ children }: { children: React.ReactNode }) {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

  // Without a key Clerk's provider throws at render, which would take the
  // anonymous demo down with it — and the anonymous demo is the part that
  // needs no sign-in at all. Degrade to stage one instead.
  if (!publishableKey) return <>{children}</>;

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      // Clerk defaults to "/" after a sign-in that leaves the page — a Google
      // round trip, or its development-instance handoff. Landing a prospect on
      // the marketing homepage abandons the demo they were in the middle of.
      signInFallbackRedirectUrl="/demo"
      signUpFallbackRedirectUrl="/demo"
      afterSignOutUrl="/demo"
      // The site's light tokens (home.css), so the sign-in modal matches the page.
      appearance={{
        variables: {
          colorPrimary: '#1F3FCC',
          colorBackground: '#FFFFFF',
          colorText: '#111111',
          colorInputBackground: '#F7F7F7',
          borderRadius: '12px',
        },
      }}
    >
      {children}
    </ClerkProvider>
  );
}
