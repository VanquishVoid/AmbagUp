import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        pixel: ["var(--font-silkscreen)", "monospace"],
        "pixel-body": ["var(--font-pixelify)", "monospace"],
        "pixel-arcade": ["var(--font-press-start)", "monospace"],
      },
      colors: {
        night: {
          950: "#05070e",
          900: "#0a0f1e",
          800: "#121a30",
        },
        amber: {
          glow: "#ff9e44",
        },
      },
    },
  },
  plugins: [],
};

export default config;
