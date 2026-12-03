import ThemeBoot from '@/components/app/ThemeBoot';
import { THEME_BOOT } from '@/lib/theme';

/**
 * The listener routes (/listen, /listen/[church]) remember a light or dark
 * choice per phone (lib/theme.ts). The inline script runs that choice before
 * the page paints, so a phone set to dark never opens light first; it has to
 * be inline because it must run before any bundle loads. ThemeBoot keeps it
 * applied after hydration.
 */
export default function ListenLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      <ThemeBoot />
      {children}
    </>
  );
}
