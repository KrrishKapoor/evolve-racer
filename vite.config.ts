import { defineConfig, type Plugin } from 'vitest/config';

const pkg = (p: string) => decodeURIComponent(new URL(`./packages/neuroevolve/src/${p}`, import.meta.url).pathname);

/**
 * Vite emits the entry <script type="module"> before the bundled <link rel="stylesheet">.
 * Put the stylesheet first so browsers (WebKit in particular) have it in flight before the
 * module that reads CSS tokens. The canvas code does not rely on this; see src/styles/theme.ts.
 */
function stylesheetFirst(): Plugin {
  return {
    name: 'stylesheet-first',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const links = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g);
        const script = html.search(/[ \t]*<script type="module"/);
        if (!links || script < 0) return html;
        let out = html;
        for (const l of links) out = out.replace(l, '');
        const at = out.search(/[ \t]*<script type="module"/);
        return out.slice(0, at) + links.join('') + out.slice(at);
      },
    },
  };
}

export default defineConfig({
  plugins: [stylesheetFirst()],
  // The app builds the neuroevolve package from source, so it always runs the code in this repo.
  resolve: {
    alias: [
      { find: /^neuroevolve\/inspector$/, replacement: pkg('inspector/index.ts') },
      { find: /^neuroevolve$/, replacement: pkg('index.ts') },
    ],
  },
  build: { target: 'es2022' },
  worker: { format: 'es' },
  test: { include: ['src/**/*.test.ts', 'packages/*/test/**/*.test.ts'], environment: 'node' },
});
