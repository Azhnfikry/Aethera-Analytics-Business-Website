import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv, Plugin} from 'vite';
import {BLOG_POSTS} from './src/data';

const SITE_URL = 'https://www.aetheraanalytics.com';

// Generates sitemap.xml at build time so new blog posts are listed automatically
// Runs the Vercel functions in api/ on the dev server, so uploads are read locally too (needs GEMINI_API_KEY in .env)
function apiRoutes(env: Record<string, string>): Plugin {
  return {
    name: 'api-routes',
    configureServer(server) {
      if (env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
      if (env.GEMINI_MODEL) process.env.GEMINI_MODEL = env.GEMINI_MODEL;
      server.middlewares.use(async (req, res, next) => {
        const name = req.url?.match(/^\/api\/(read|map)(\?|$)/)?.[1];
        if (!name) return next();
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { default: handler } = await server.ssrLoadModule(`/api/${name}.js`);
        const reply = {
          status(code: number) { res.statusCode = code; return reply; },
          json(data: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return reply; },
        };
        try { await handler(Object.assign(req, { body: raw }), reply); }
        catch (e) { reply.status(500).json({ error: (e as Error).message }); }
      });
    },
  };
}

function sitemap(): Plugin {
  return {
    name: 'sitemap',
    generateBundle() {
      const pages = ['/', '/about', '/how-it-works', '/sme-carbon-calculator', '/contact', '/blog', '/privacy', '/terms'].map((path) => ({path}));
      const posts = BLOG_POSTS.map((p) => ({path: `/blog/${p.id}`, lastmod: p.publishedAt}));
      const urls = [...pages, ...posts]
        .map(({path, lastmod}: {path: string; lastmod?: string}) =>
          `  <url><loc>${SITE_URL}${path}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`)
        .join('\n');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`,
      });
    },
  };
}

export default defineConfig(({mode}) => {
  return {
    plugins: [react(), tailwindcss(), sitemap(), apiRoutes(loadEnv(mode, process.cwd(), ''))],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
