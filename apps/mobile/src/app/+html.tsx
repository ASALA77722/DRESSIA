import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

/**
 * Gabarit HTML statique pour le Web et la PWA iOS.
 * - `viewport-fit=cover` supprime les marges blanches/grises autour de l'encoche et du Home Indicator.
 * - `theme-color` et le fond `#0A0A0D` unifient la barre Safari et le mode autonome iOS.
 * - Les balises `apple-mobile-web-app-*` et `manifest.json` permettent une installation PWA plein écran.
 */
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="fr" style={{ backgroundColor: '#0A0A0D', colorScheme: 'dark' }}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"
        />
        <title>DRESSIA</title>
        <meta name="description" content="Votre dressing privé, styliste personnel et essayage virtuel." />
        <meta name="theme-color" content="#0A0A0D" />
        <meta name="color-scheme" content="dark light" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="DRESSIA" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <ScrollViewStyleReset />
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body, #root {
                height: 100%;
                width: 100%;
                margin: 0;
                padding: 0;
                background-color: #0A0A0D;
                color: #F6F4F0;
                overscroll-behavior: none;
                -webkit-font-smoothing: antialiased;
                -moz-osx-font-smoothing: grayscale;
                -webkit-tap-highlight-color: transparent;
              }
              body {
                padding-left: env(safe-area-inset-left);
                padding-right: env(safe-area-inset-right);
              }
              input, textarea, select {
                outline: none;
              }
              ::-webkit-scrollbar {
                width: 6px;
                height: 6px;
              }
              ::-webkit-scrollbar-track {
                background: transparent;
              }
              ::-webkit-scrollbar-thumb {
                background: rgba(255, 255, 255, 0.14);
                border-radius: 999px;
              }
            `,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
