import { defineConfig, type Plugin } from 'vite';

/** Lets the built page load its own files and nothing else. Pasted pages inherit the same limits. */
const contentPolicy: Plugin = {
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src 'self'; form-action 'none'; base-uri 'none'",
      },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  base: './',
  server: { fs: { allow: ['..'] } },
  build: { outDir: '../site', emptyOutDir: true, modulePreload: { polyfill: false } },
  plugins: [contentPolicy],
});
