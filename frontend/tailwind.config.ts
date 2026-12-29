import path from "path";
import type { Config } from "tailwindcss";

const rootDir = __dirname.replace(/\\/g, "/");

const config: Config = {
  content: [
    `${rootDir}/src/pages/**/*.{js,ts,jsx,tsx,mdx}`,
    `${rootDir}/src/components/**/*.{js,ts,jsx,tsx,mdx}`,
    `${rootDir}/src/app/**/*.{js,ts,jsx,tsx,mdx}`,
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eef2ff",
          100: "#e0e7ff",
          500: "#4f46e5",
          600: "#4338ca",
          700: "#3730a3",
          900: "#1e1b4b",
        },
      },
    },
  },
  plugins: [],
};

export default config;
