import Document, { Html, Head, Main, NextScript } from "next/document";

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
          <meta name="msapplication-TileColor" content="#00d4ff" />
          <meta name="msapplication-tap-highlight" content="no" />
          <meta name="theme-color" content="#0a0a0f" />
          <meta
            httpEquiv="Content-Security-Policy"
            content="default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline' fonts.googleapis.com; font-src 'self' fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https:; worker-src 'self' blob:; media-src 'self'"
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
            color="#00d4ff"
          />
          <link rel="shortcut icon" href="/favicon.svg" />

          {/* Google Fonts */}
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link
            rel="preconnect"
            href="https://fonts.gstatic.com"
            crossOrigin="anonymous"
          />
          <link
            href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Orbitron:wght@400;500;600;700;800;900&family=Space+Grotesk:wght@300;400;500;600;700&display=swap"
            rel="stylesheet"
          />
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
