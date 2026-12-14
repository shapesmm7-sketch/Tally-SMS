import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';

const UNUSED_JSPDF_EXTRAS = new Set(['html2canvas', 'canvg', 'dompurify']);

function stubUnusedPdfExtras(): Plugin {
  return {
    name: 'stub-unused-pdf-extras',
    enforce: 'pre',
    resolveId(id) {
      if (UNUSED_JSPDF_EXTRAS.has(id)) {
        return `\0stub:${id}`;
      }
      return null;
    },
    load(id) {
      if (id.startsWith('\0stub:')) {
        return 'export default {}; export const Canvg = {}; export const DOMPurify = {};';
      }
      return null;
    },
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss(), stubUnusedPdfExtras()],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
