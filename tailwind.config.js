/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      screens: {
        xs: "475px",
        sm: "640px",
        md: "768px",
        lg: "1024px",
        xl: "1280px",
        "2xl": "1536px",
        "3xl": "1920px",
      },
      colors: {
        // Dark Theme Color Palette
        dark: {
          50: "#fafafa",
          100: "#f4f4f5",
          200: "#e4e4e7",
          300: "#d4d4d8",
          400: "#a1a1aa",
          500: "#71717a",
          600: "#52525b",
          700: "#3f3f46",
          800: "#27272a",
          900: "#18181b",
          950: "#0a0a0a",
        },
        // Neon Accent Colors
        neon: {
          blue: "#00d4ff",
          purple: "#a855f7",
          green: "#10ff94",
          pink: "#ff10f0",
          yellow: "#ffff00",
          orange: "#ff6b35",
          cyan: "#00ffff",
        },
        // Enhanced Voice Assistant Colors
        "voice-primary": "#00d4ff",
        "voice-secondary": "#a855f7",
        "voice-accent": "#10ff94",
        "voice-error": "#ff4757",
        "voice-success": "#10ff94",
        "voice-warning": "#ffff00",
        // Cyber Theme Colors
        cyber: {
          background: "#0a0a0a",
          surface: "#121212",
          card: "#1a1a1a",
          border: "#2a2a2a",
          text: "#ffffff",
          muted: "#888888",
        },
        // Design tokens (styles/tokens.css). These are the values new UI uses.
        canvas: "var(--color-canvas)",
        surface: {
          DEFAULT: "var(--color-surface)",
          raised: "var(--color-surface-raised)",
          sunken: "var(--color-surface-sunken)",
          overlay: "var(--color-surface-overlay)",
        },
        ink: {
          DEFAULT: "var(--color-ink)",
          muted: "var(--color-ink-muted)",
          subtle: "var(--color-ink-subtle)",
        },
        line: {
          DEFAULT: "var(--color-line)",
          strong: "var(--color-line-strong)",
        },
        accent: {
          DEFAULT: "var(--color-accent)",
          strong: "var(--color-accent-strong)",
          solid: "var(--color-accent-solid, var(--color-accent))",
          "solid-hover": "var(--color-accent-solid-hover, var(--color-accent))",
          fg: "var(--color-accent-fg)",
          soft: "var(--color-accent-soft)",
        },
        danger: {
          DEFAULT: "var(--color-danger)",
          solid: "var(--color-danger-solid)",
          fg: "var(--color-danger-fg)",
          soft: "var(--color-danger-soft)",
        },
        success: {
          DEFAULT: "var(--color-success)",
          soft: "var(--color-success-soft)",
        },
        warning: {
          DEFAULT: "var(--color-warning)",
          soft: "var(--color-warning-soft)",
        },
        focus: "var(--color-focus)",
      },
      fontFamily: {
        sans: ["var(--font-sans)"],
        display: ["var(--font-display)"],
        mono: ["var(--font-mono)"],
      },
      fontSize: {
        display: [
          "var(--text-display)",
          { lineHeight: "1.06", letterSpacing: "-0.022em" },
        ],
        h1: ["var(--text-h1)", { lineHeight: "1.12", letterSpacing: "-0.018em" }],
        h2: ["var(--text-h2)", { lineHeight: "1.22", letterSpacing: "-0.012em" }],
        h3: ["var(--text-h3)", { lineHeight: "1.35", letterSpacing: "-0.006em" }],
        "body-lg": ["var(--text-body-lg)", { lineHeight: "1.58" }],
        body: ["var(--text-body)", { lineHeight: "1.6" }],
        small: ["var(--text-small)", { lineHeight: "1.5" }],
        micro: ["var(--text-micro)", { lineHeight: "1.4", letterSpacing: "0.04em" }],
      },
      borderRadius: {
        control: "var(--radius-sm)",
        card: "var(--radius-md)",
        sheet: "var(--radius-lg)",
        chip: "var(--radius-full)",
      },
      boxShadow: {
        e1: "var(--shadow-1)",
        e2: "var(--shadow-2)",
        focus: "var(--shadow-focus)",
      },
      transitionDuration: {
        fast: "var(--dur-fast)",
        base: "var(--dur-base)",
        slow: "var(--dur-slow)",
      },
      transitionTimingFunction: {
        token: "var(--ease-standard)",
        "token-out": "var(--ease-out)",
        "token-in": "var(--ease-in)",
      },
      animation: {
        "pulse-slow": "pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "pulse-neon": "pulseNeon 2s ease-in-out infinite",
        "bounce-gentle": "bounce 1.5s infinite",
        recording: "recording 1s ease-in-out infinite alternate",
        float: "float 3s ease-in-out infinite",
        "float-delayed": "float 3s ease-in-out infinite 1s",
        "float-delayed-2": "float 3s ease-in-out infinite 2s",
        glow: "glow 2s ease-in-out infinite alternate",
        "neon-pulse": "neonPulse 1.5s ease-in-out infinite",
        "slide-up": "slideUp 0.5s ease-out",
        "fade-in": "fadeIn 0.3s ease-out",
        "scale-in": "scaleIn 0.3s ease-out",
        shimmer: "shimmer 2s infinite",
        "gradient-xy": "gradientXY 3s ease infinite",
        "gradient-flow": "gradientFlow 4s ease infinite",
        "border-dance": "borderDance 4s linear infinite",
        "cyber-glow": "cyberGlow 2s ease-in-out infinite alternate",
      },
      keyframes: {
        recording: {
          "0%": { opacity: 0.5, transform: "scale(1)" },
          "100%": { opacity: 1, transform: "scale(1.05)" },
        },
        pulseNeon: {
          "0%, 100%": {
            boxShadow: "0 0 5px #00d4ff, 0 0 10px #00d4ff, 0 0 15px #00d4ff",
            transform: "scale(1)",
          },
          "50%": {
            boxShadow: "0 0 10px #00d4ff, 0 0 20px #00d4ff, 0 0 30px #00d4ff",
            transform: "scale(1.02)",
          },
        },
        float: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-10px)" },
        },
        glow: {
          "0%": { boxShadow: "0 0 5px rgba(0, 212, 255, 0.5)" },
          "100%": {
            boxShadow:
              "0 0 20px rgba(0, 212, 255, 0.8), 0 0 30px rgba(0, 212, 255, 0.6)",
          },
        },
        neonPulse: {
          "0%, 100%": {
            boxShadow: "0 0 5px #a855f7, 0 0 10px #a855f7",
            borderColor: "#a855f7",
          },
          "50%": {
            boxShadow: "0 0 10px #a855f7, 0 0 20px #a855f7, 0 0 30px #a855f7",
            borderColor: "#00d4ff",
          },
        },
        slideUp: {
          "0%": { transform: "translateY(20px)", opacity: 0 },
          "100%": { transform: "translateY(0)", opacity: 1 },
        },
        fadeIn: {
          "0%": { opacity: 0 },
          "100%": { opacity: 1 },
        },
        scaleIn: {
          "0%": { transform: "scale(0.9)", opacity: 0 },
          "100%": { transform: "scale(1)", opacity: 1 },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% center" },
          "100%": { backgroundPosition: "200% center" },
        },
        gradientXY: {
          "0%, 100%": { backgroundPosition: "0% 50%" },
          "50%": { backgroundPosition: "100% 50%" },
        },
        borderDance: {
          "0%": { borderColor: "#00d4ff" },
          "25%": { borderColor: "#a855f7" },
          "50%": { borderColor: "#10ff94" },
          "75%": { borderColor: "#ff10f0" },
          "100%": { borderColor: "#00d4ff" },
        },
        cyberGlow: {
          "0%": {
            boxShadow: "0 0 5px #00d4ff, inset 0 0 5px rgba(0, 212, 255, 0.1)",
            borderColor: "#00d4ff",
          },
          "100%": {
            boxShadow:
              "0 0 20px #00d4ff, 0 0 40px rgba(0, 212, 255, 0.3), inset 0 0 10px rgba(0, 212, 255, 0.2)",
            borderColor: "#10ff94",
          },
        },
        gradientFlow: {
          "0%": { backgroundPosition: "0% 50%", backgroundSize: "200% 200%" },
          "50%": {
            backgroundPosition: "100% 50%",
            backgroundSize: "200% 200%",
          },
          "100%": { backgroundPosition: "0% 50%", backgroundSize: "200% 200%" },
        },
      },
      backgroundImage: {
        "cyber-grid":
          "linear-gradient(rgba(0, 212, 255, 0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(0, 212, 255, 0.03) 1px, transparent 1px)",
        "neon-gradient":
          "linear-gradient(45deg, #00d4ff, #a855f7, #10ff94, #ff10f0)",
        "dark-gradient":
          "linear-gradient(135deg, #0a0a0a 0%, #121212 25%, #1a1a1a 50%, #0f0f23 75%, #0a0a0a 100%)",
      },
      backgroundSize: {
        grid: "20px 20px",
      },
      fontFamily: {
        cyber: ["var(--font-display)"],
      },
      dropShadow: {
        neon: "0 0 10px rgba(0, 212, 255, 0.7)",
        "neon-purple": "0 0 10px rgba(168, 85, 247, 0.7)",
        "neon-green": "0 0 10px rgba(16, 255, 148, 0.7)",
      },
    },
  },
  plugins: [],
};
