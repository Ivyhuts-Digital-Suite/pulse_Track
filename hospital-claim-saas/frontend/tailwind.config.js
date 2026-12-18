/** @type {import('tailwindcss').Config} */

// The "Pulse by IVYHUTS" palette. The values live in src/index.css as CSS variables (RGB channels), so that
// opacity modifiers such as bg-gold/10 work.
const token = (name) => `rgb(var(--pt-${name}) / <alpha-value>)`;

// Status colours keep their names (emerald = done, amber = attention, red/rose = error, sky/indigo/violet = info).
// Their light tints are made faint and translucent and their dark text light, so that badges and alerts read on
// the dark plum without warming the whole page.
const tint = (rgb, alpha) => `rgb(${rgb} / ${alpha})`;
const status = {
  emerald: { rgb: "16 185 129", text: "#6EE7B7" },
  green: { rgb: "34 197 94", text: "#86EFAC" },
  amber: { rgb: "245 158 11", text: "#FCD34D" },
  yellow: { rgb: "234 179 8", text: "#FDE047" },
  red: { rgb: "239 68 68", text: "#FCA5A5" },
  rose: { rgb: "244 63 94", text: "#FDA4AF" },
  sky: { rgb: "14 165 233", text: "#7DD3FC" },
  indigo: { rgb: "99 102 241", text: "#A5B4FC" },
  violet: { rgb: "139 92 246", text: "#C4B5FD" },
};
const each = (make) => Object.fromEntries(Object.entries(status).map(([name, value]) => [name, make(value)]));

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Page background, the sidebar and header, and the deeper shade behind modals.
        base: token("bg"),
        chrome: token("chrome"),
        backdrop: token("backdrop"),
        glow: token("glow"),
        // Cards and panels; then inputs, secondary buttons and hover; then selected and track shades.
        surface: { DEFAULT: token("surface"), 2: token("surface-2"), 3: token("surface-3"), 4: token("surface-4") },
        // Hairline borders: default, the header divider, the sidebar edge, secondary buttons, and focused inputs.
        line: {
          DEFAULT: "rgb(var(--pt-line) / 0.08)",
          faint: "rgb(var(--pt-line) / 0.10)",
          edge: "rgb(var(--pt-line) / 0.12)",
          strong: "rgb(var(--pt-line) / 0.14)",
          focus: "rgb(var(--pt-line) / 0.28)",
        },
        // Gold, used sparingly: the primary CTA, the active nav item, the unread dot and key metric icons.
        gold: { DEFAULT: token("gold"), hover: token("gold-hover") },
        "on-gold": token("on-gold"),
        // Headings and numbers; labels and body text; timestamps, IDs and placeholders.
        ink: token("text"),
        muted: { DEFAULT: token("muted"), dim: token("dim") },
      },
      backgroundColor: each(({ rgb }) => ({ 50: tint(rgb, 0.1), 100: tint(rgb, 0.16) })),
      textColor: each(({ text }) => ({ 600: text, 700: text, 800: text, 900: text })),
      borderColor: each(({ rgb }) => ({ 100: tint(rgb, 0.2), 200: tint(rgb, 0.26), 300: tint(rgb, 0.38) })),
    },
  },
  plugins: [],
};
