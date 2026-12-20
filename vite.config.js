import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { defineConfig } from 'vite';

const FOUNDRY = process.env.FOUNDRY_URL ?? 'http://localhost:30000';
const ENTRY = '/modules/penumbra/scripts/penumbra.js';
const WATCHED = /^(scripts|styles|lang)\/|^module\.json$/;

// `npm run dev` puts this proxy in front of a running Foundry: open http://localhost:30001/game. Penumbra has no
// build step and wraps Foundry's classes once at startup, so a saved file reloads the page instead of swapping the
// module in place. The entry file gains an import of Vite's client, which carries the reload signal.
const reloadOnSave = {
  name: 'penumbra-reload-on-save',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url.split('?')[0] !== ENTRY) return next();
      res.setHeader('Content-Type', 'text/javascript');
      res.setHeader('Cache-Control', 'no-store');
      res.end(`${readFileSync(new URL('./scripts/penumbra.js', import.meta.url), 'utf8')}\nimport "/@vite/client";\n`);
    });
    server.watcher.on('change', file => {
      if (WATCHED.test(relative(server.config.root, file))) server.ws.send({ type: 'full-reload' });
    });
  },
};

export default defineConfig({
  appType: 'custom',
  plugins: [reloadOnSave],
  server: {
    port: Number(process.env.PORT ?? 30001),
    open: process.env.PENUMBRA_DEV_OPEN === '0' ? false : '/game',
    watch: { ignored: ['**/test/**', '**/packs/**', '**/docs/**'] },
    proxy: {
      '/socket.io': { target: FOUNDRY.replace(/^http/, 'ws'), ws: true },
      '^/(?!@vite/|@id/|@fs/|node_modules/)': FOUNDRY,
    },
  },
});
