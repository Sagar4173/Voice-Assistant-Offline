import Document, { Html, Head, Main, NextScript } from "next/document";
import { THEME_BOOT_SCRIPT } from "@/utils/theme";

class MyDocument extends Document {
  render() {
    return (
      <Html lang="en">
        <Head>
          <meta name="application-name" content="Voice Assistant" />
          <meta name="apple-mobile-web-app-capable" content="yes" />
          <meta
            name="apple-mobile-web-app-status-bar-style"
            content="default"
          />
          <meta name="apple-mobile-web-app-title" content="Voice Assistant" />
          <meta
            name="description"
            content="Offline-first voice assistant with real-time speech processing"
          />
          <meta name="format-detection" content="telephone=no" />
          <meta name="mobile-web-app-capable" content="yes" />
          <meta
            name="msapplication-config"
            content="/icons/browserconfig.xml"
          />
          <meta name="msapplication-TileColor" content="#d8a45c" />
          <meta name="msapplication-tap-highlight" content="no" />
          <meta name="theme-color" content="#0e0f11" />
          {/* Theme is resolved before first paint so there is no flash. */}
          <script
            dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
          />
          <link
            rel="preload"
            href="/fonts/inter-latin-400-normal.woff2"
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
          <link
            rel="preload"
            href="/fonts/space-grotesk-latin-600-normal.woff2"
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
          <link
            rel="apple-touch-icon"
            sizes="192x192"
            href="/icons/icon-192x192.svg"
          />

          <link
            rel="icon"
            type="image/svg+xml"
            sizes="32x32"
            href="/icons/icon-192x192.svg"
          />
          <link
            rel="icon"
            type="image/svg+xml"
            sizes="16x16"
            href="/icons/icon-192x192.svg"
          />
          <link rel="manifest" href="/manifest.json" />
          <link
            rel="mask-icon"
            href="/icons/icon-192x192.svg"
            color="#d8a45c"
          />
          <link rel="shortcut icon" href="/favicon.svg" />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default MyDocument;
