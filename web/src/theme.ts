/** Colour of title bar and bottom navigation per scheme; the system bars of the phone take it over (N7). */
const THEME_COLOR = { light: '#fcfcfb', dark: '#292927' } as const;

/** Sets the chosen scheme on the page and in `theme-color`, which follows it and not the system. */
export function applyTheme(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  meta.content = THEME_COLOR[theme];
}
