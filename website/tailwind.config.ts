import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#00B4D8',
          dark: '#0097B2',
        },
        secondary: {
          DEFAULT: '#2D2A6C', // align with --color-navy
          dark: '#1A237E',
          light: '#3F51B5',
        },
        navy: {
          DEFAULT: '#2D2A6C',
          dark: '#1A237E',
          light: '#3E3B8C',
        },
        teal: {
          DEFAULT: '#00B4D8',
          dark: '#0097A7',
          light: '#E0F7FA',
        },
        ocean: {
          DEFAULT: '#0EA5C7',
          dark: '#0B8CA8',
          light: '#E0F7FA',
        },
        purple: {
          DEFAULT: '#3F2A8D',
          light: '#614FB1',
        },
        orange: {
          DEFAULT: '#F97316',
          dark: '#E65100',
        },
        page: '#F5F5F5',
        surface: '#FFFFFF',
        accent: {
          DEFAULT: '#FF6F00',
          dark: '#E65100',
        },
        background: {
          light: '#F8F8F8',
          dark: '#FFFFFF',
        },
        text: {
          DEFAULT: '#333333',
          light: '#666666',
          white: '#FFFFFF',
        }
      },
      fontFamily: {
        sans: ['Poppins', 'sans-serif'], // Using Poppins as a modern sans-serif
        heading: ['Inter', 'sans-serif'], // Alternative for headings if needed
      },
    },
  },
  plugins: [],
};
export default config;
