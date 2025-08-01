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
          <meta name="msapplication-TileColor" content="#3B82F6" />
          <meta name="msapplication-tap-highlight" content="no" />
          <meta name="theme-color" content="#3B82F6" />

          <link rel="apple-touch-icon" href="/icons/icon-192x192.svg" />
          <link
            rel="apple-touch-icon"
            sizes="152x152"
            href="/icons/icon-192x192.svg"
          />
          <link
            rel="apple-touch-icon"
            sizes="180x180"
            href="/icons/icon-192x192.svg"
          />
          <link
            rel="apple-touch-icon"
            sizes="167x167"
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
            color="#3B82F6"
          />
          <link rel="shortcut icon" href="/favicon.svg" />

          {/* Google Fonts */}
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link
            rel="preconnect"
            href="https://fonts.gstatic.com"
            crossOrigin=""
          />
          <link
            href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Orbitron:wght@400;500;600;700;800;900&display=swap"
            rel="stylesheet"
          />

          <meta name="twitter:card" content="summary" />
          <meta
            name="twitter:url"
            content="https://voice-assistant.example.com"
          />
          <meta name="twitter:title" content="Voice Assistant" />
          <meta
            name="twitter:description"
            content="Offline-first voice assistant with real-time speech processing"
          />
          <meta
            name="twitter:image"
            content="https://voice-assistant.example.com/icons/icon-192x192.svg"
          />
          <meta name="twitter:creator" content="@yourtwitterhandle" />
          <meta property="og:type" content="website" />
          <meta property="og:title" content="Voice Assistant" />
          <meta
            property="og:description"
            content="Offline-first voice assistant with real-time speech processing"
          />
          <meta property="og:site_name" content="Voice Assistant" />
          <meta
            property="og:url"
            content="https://voice-assistant.example.com"
          />
          <meta
            property="og:image"
            content="https://voice-assistant.example.com/icons/icon-192x192.svg"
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
