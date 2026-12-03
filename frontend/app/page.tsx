import type { Viewport } from 'next';
import MarketingPage from '@/components/home/MarketingPage';

/** Marketing homepage. The page itself lives in components/home. */
// Always light (HomeV2 .v2-light), so the browser bars are too.
export const viewport: Viewport = { themeColor: '#F7F7F7' };

export default function Home() {
  return <MarketingPage />;
}
