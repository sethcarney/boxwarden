import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/**
 * Relaxes the renderer's <meta> CSP to match the dev-only header policy.
 *
 * Two policies apply to the renderer and a browser enforces the INTERSECTION,
 * so relaxing only one of them changes nothing:
 *
 *   - the response header, set in src/main/index.ts (authoritative)
 *   - the <meta> tag in src/renderer/index.html (the fallback for opening the
 *     renderer outside Electron)
 *
 * The header already branches on dev, but the meta tag is static markup shipped
 * to production, so the branch has to happen here. `apply: 'serve'` is what
 * makes that safe: this never runs during `electron-vite build`, so the built
 * index.html keeps a bare `script-src 'self'`.
 *
 * See the CSP comment in src/main/index.ts for what needs the allowance and why
 * a hash was not used instead.
 */
function devMetaCsp(): Plugin {
  return {
    name: 'boxwarden:dev-meta-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(/script-src 'self'/, "script-src 'self' 'unsafe-inline'");
    },
  };
}

/**
 * Three separate builds, because they run in three different places:
 *
 *   main     -> Node, full OS access, talks to Docker
 *   preload  -> the isolated bridge between the two
 *   renderer -> Chromium, no Node access at all
 *
 * The two halves want OPPOSITE dependency handling, which is the least
 * obvious thing in this file — see each block.
 *
 * Note on versions: Vite 8 and electron-vite 6 travel together. Vite was held
 * on 7.x for a long time because electron-vite 5 peered on `^5 || ^6 || ^7`
 * and, under 8's rolldown backend, `externalizeDeps` below silently stopped
 * applying: the build then tried to bundle dockerode's optional native ssh2
 * bindings into the main process and failed on `cpu-features`. electron-vite 6
 * peers on Vite 8 and the option applies again.
 *
 * The check that it does, worth repeating after any bump of either package:
 * the built `out/main/index.js` must still say `from "dockerode"` and must
 * not contain `ssh2`. A no-op there is not a build failure once something
 * makes the bundle succeed; it is a shipped main process that works until
 * someone points DOCKER_HOST at ssh://.
 *
 * @vitejs/plugin-react 6 peers on `vite: ^8` alone, so it moves with them.
 */
export default defineConfig({
  main: {
    build: {
      // Default true; stated explicitly because it is load-bearing. dockerode
      // pulls in ssh2, which has optional native bindings; bundling it
      // produces either a build failure or a binary that breaks the moment
      // someone points DOCKER_HOST at ssh://. External means it is require()d
      // from node_modules at runtime, which is what it expects.
      externalizeDeps: true,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
      },
    },
  },

  preload: {
    build: {
      // The OPPOSITE of main, and deliberately so. A sandboxed preload cannot
      // require() out of node_modules at runtime, so anything it imports has
      // to be bundled into the file itself.
      //
      // It costs nothing today — the preload imports only `electron` (always
      // provided by the runtime) and a plain const object from src/shared.
      // It is set anyway because the day someone adds a real dependency to the
      // preload, externalizing it would produce a preload that fails to load,
      // and the symptom is an undefined `window.boxwarden` rather than an
      // error naming the cause.
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        // A SANDBOXED preload must also be CommonJS — ESM preloads are only
        // supported with sandbox disabled, which is not a trade this app makes
        // (see the security notes in src/main/index.ts). package.json declares
        // "type": "module", so the extension has to be .cjs for Node to read
        // the file as CommonJS. main/index.ts points its `preload` path at
        // ../preload/index.cjs to match.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },

  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react(), devMetaCsp()],
    build: {
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') },
      },
    },
  },
});
