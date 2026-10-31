import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        display: ["Cormorant Garamond", "Georgia", "serif"],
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
          50: "rgba(91, 149, 119, 0.07)",
          100: "rgba(91, 149, 119, 0.12)",
          200: "rgba(91, 149, 119, 0.19)",
          300: "rgba(91, 149, 119, 0.30)",
          400: "#8bbba4",
          500: "#6fa98d",
          600: "#4c896f",
          700: "#8bbba4",
          800: "#b9d9c8",
          900: "#dceee4"
        },
        ink: {
          50: "#101614",
          100: "#17201c",
          200: "rgba(121, 161, 143, 0.18)",
          300: "rgba(121, 161, 143, 0.32)",
          400: "#9bb9ad",
          500: "#7f9d91",
          600: "#a9c8ba",
          700: "#c8eadb",
          800: "#def7eb",
          900: "#e7f7ef",
          950: "#071712"
        },
        panel: "#111916",
        canvas: "#050908"
      },
      boxShadow: {
        soft: "0 12px 40px rgba(0, 0, 0, 0.55)",
        tron: "0 0 0 1px rgba(78, 202, 146, 0.16), 0 8px 32px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(139, 230, 191, 0.1)",
        "tron-glow": "0 0 18px rgba(78, 202, 146, 0.28), 0 0 4px rgba(139, 230, 191, 0.42)"
      }
    }
  },
  plugins: []
} satisfies Config;
