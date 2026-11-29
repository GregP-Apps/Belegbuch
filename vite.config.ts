/// <reference types="vitest/config" />
/// <reference types="node" />
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, loadEnv } from 'vite';
import { assertDeployEnv, normalizeBase } from './src/basePath';

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'REQUIRE_']);
  // The publishing workflow sets REQUIRE_SUPABASE_ENV=true: it must never publish the demo.
  if (command === 'build' && env.REQUIRE_SUPABASE_ENV === 'true') assertDeployEnv(env);
  const base = normalizeBase(env.VITE_BASE_PATH);

  return {
    base,
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        // The OCR assets are large; they are fetched on demand, not precached.
        workbox: { globIgnores: ['tesseract/**'] },
        manifest: {
          name: 'Belegbuch',
          short_name: 'Belegbuch',
          start_url: base,
          scope: base,
          display: 'standalone',
          background_color: '#ffffff',
          theme_color: '#1f6f5c',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          ],
        },
      }),
    ],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      globals: false,
      // SUPABASE_TEST_* for the integration test: from the shell or an untracked .env.test.local
      env: loadEnv(mode, process.cwd(), 'SUPABASE_TEST_'),
    },
  };
});
