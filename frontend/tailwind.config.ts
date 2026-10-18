import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ["Orbitron", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "sans-serif"
        ]
      },
      colors: {
        primary: {
          50: "rgba(0, 212, 255, 0.08)",
          100: "rgba(0, 212, 255, 0.14)",
          200: "rgba(0, 212, 255, 0.22)",
          300: "rgba(0, 212, 255, 0.38)",
          400: "#33ddff",
          500: "#00d4ff",
          600: "#00b8e0",
          700: "#00d4ff",
          800: "#66e5ff",
          900: "#b3f2ff"
        },
        ink: {
          50: "#141c28",
          100: "#1a2233",
          200: "rgba(0, 212, 255, 0.16)",
          300: "rgba(0, 212, 255, 0.28)",
          400: "#9eb4cc",
          500: "#7a9bb5",
          600: "#9eb4cc",
          700: "#b8cce0",
          800: "#d4e8ff",
          900: "#e8f4ff",
          950: "#080b10"
        },
        panel: "#161d2a",
        canvas: "#0a0e14"
      },
      boxShadow: {
        soft: "0 12px 40px rgba(0, 0, 0, 0.55)",
        tron: "0 0 0 1px rgba(0, 212, 255, 0.12), 0 8px 32px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(0, 212, 255, 0.06)",
        "tron-glow": "0 0 18px rgba(0, 212, 255, 0.35), 0 0 4px rgba(0, 212, 255, 0.5)"
      }
    }
  },
  plugins: []
} satisfies Config;
