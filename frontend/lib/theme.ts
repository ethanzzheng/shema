/**
 * The listener's light or dark appearance: chosen with the switch in its
 * Options, remembered on the phone, light until chosen otherwise. (The staff
 * pages still follow the device; the marketing pages are always light.)
 *
 * The choice rides on <html data-theme>, outside React's tree, so the boot
 * script below can apply it before the first paint and a phone that chose dark
 * never flashes light on the way in. home.css reads the attribute.
 */

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'shema-theme';

/** The page grounds, as --bg in home.css. The browser bars take them too. */
export const THEME_BG: Record<Theme, string> = { light: '#F7F7F7', dark: '#0E0E0F' };

export function readTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode */
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_BG[theme]));
}

/** Back to following the device: for a page that leaves the listener. */
export function clearTheme(): void {
  document.documentElement.removeAttribute('data-theme');
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', (m.getAttribute('media') ?? '').includes('dark') ? THEME_BG.dark : THEME_BG.light);
  });
}

/**
 * readTheme + applyTheme as an inline <script> for the listen routes, written
 * out by hand because it runs before any bundle loads. Plain ES5, no deps.
 */
export const THEME_BOOT =
  `(function(){var t='light';try{if(localStorage.getItem('${THEME_KEY}')==='dark')t='dark'}catch(e){}` +
  `document.documentElement.setAttribute('data-theme',t);` +
  `var c=t==='dark'?'${THEME_BG.dark}':'${THEME_BG.light}';` +
  `var m=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<m.length;i++)m[i].setAttribute('content',c)})()`;
