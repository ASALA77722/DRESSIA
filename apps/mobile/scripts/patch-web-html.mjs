import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Complète le `dist/index.html` généré par `expo export --platform web` (mode `single`)
 * pour la PWA iOS et la suppression des bandes blanches/grises :
 * - `lang="fr"`, `viewport-fit=cover`
 * - Fond sombre `#0A0A0D` dès le premier pixel sur `html, body, #root`
 * - Balises Apple PWA (`apple-mobile-web-app-capable`, `black-translucent`, `apple-touch-icon`, `manifest.json`)
 */
const htmlPath = resolve(import.meta.dirname, '../dist/index.html');
let html = readFileSync(htmlPath, 'utf8');

html = html.replace('<html lang="en">', '<html lang="fr" style="background-color:#08080B;color-scheme:dark;">');
html = html.replace(
  '<meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />'
);

const pwaHead = `
    <meta name="color-scheme" content="dark light" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="DRESSIA" />
    <link rel="manifest" href="/manifest.json" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <style id="dressia-dark-base">
      html, body, #root {
        background-color: #08080B;
        color: #F5F2EC;
        min-height: 100dvh;
        height: 100%;
        overscroll-behavior-y: none;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        -webkit-tap-highlight-color: transparent;
      }
      body {
        margin: 0;
        padding-left: env(safe-area-inset-left);
        padding-right: env(safe-area-inset-right);
      }
      input, textarea, select {
        outline: none;
        font-size: 16px;
      }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }
    </style>
  </head>`;

if (!html.includes('id="dressia-dark-base"')) {
  html = html.replace('</head>', pwaHead);
}

writeFileSync(htmlPath, html, 'utf8');
console.log('[patch-web-html] dist/index.html mis à jour pour PWA iOS et fond sombre.');
