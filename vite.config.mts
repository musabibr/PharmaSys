import { createHash } from 'crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/**
 * What the built app may load and run: only its own files. Connections are
 * open because the server of the shop can have any address on the network.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
          .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
        const policy = [
          "default-src 'none'",
          `script-src 'self' ${inline.join(' ')}`,
          "style-src 'self' 'unsafe-inline'", // the component library and printing add styles
          "font-src 'self' data:",
          "img-src 'self' data: blob:",
          "connect-src 'self' http:",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        const place = /<!-- vite\.config\.mts .*?-->/;
        if (!place.test(html)) throw new Error('index.html has no place for the content security policy');
        return html.replace(place, `<meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer-react'),
  base: './',
  plugins: [react(), contentSecurityPolicy()],
  build: {
    outDir: path.resolve(__dirname, 'dist-renderer'),
    emptyOutDir: true,
    sourcemap: false,
    minify: 'esbuild',
    target: 'chrome120',
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        experimentalMinChunkSize: 20_000, // no separate file for every icon that two pages share
        // Only what the app needs at once. Anything named here is loaded at the
        // start as soon as it shares a single helper with the rest of the app.
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-ui': ['@radix-ui/react-dialog', '@radix-ui/react-select', '@radix-ui/react-tabs', '@radix-ui/react-popover', '@radix-ui/react-dropdown-menu', '@radix-ui/react-tooltip', '@radix-ui/react-switch', '@radix-ui/react-scroll-area'],
          'vendor-i18n': ['i18next', 'react-i18next'],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer-react'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
