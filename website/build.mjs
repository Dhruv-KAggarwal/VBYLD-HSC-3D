/** Writes the finished site into public/. No dependencies: `node build.mjs`. */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { layout } from './src/layout.mjs';
import { SITE, UPDATED } from './src/facts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'public');
mkdirSync(out, { recursive: true });
// Emptied, not removed: a preview server may be holding the folder open.
for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true });
cpSync(join(here, 'static'), out, { recursive: true });

// The sign-in library is copied from node_modules, so no other site is asked for code.
const auth = join(here, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js');
if (!existsSync(auth)) throw new Error('Run npm install first: supabase-js is missing.');
cpSync(auth, join(out, 'supabase.js'));

const pages = [];
for (const file of readdirSync(join(here, 'src/pages')).filter((f) => f.endsWith('.mjs')).sort()) {
  const { default: found } = await import(pathToFileURL(join(here, 'src/pages', file)).href);
  pages.push(...[found].flat());
}
const paths = new Set(pages.map((p) => p.path));
for (const page of pages) {
  const html = layout(page);
  // A dead internal link fails the build instead of reaching a visitor.
  for (const [, href] of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) {
    if (!paths.has(href) && !existsSync(join(out, href)) && !['/download/latest'].includes(href)) throw new Error(`${page.path} links to ${href}, which does not exist.`);
  }
  if (page.title.length > 65) console.warn(`${page.path}: title is ${page.title.length} characters; search results cut it near 60.`);
  if (page.description.length > 165) console.warn(`${page.path}: description is ${page.description.length} characters.`);
  const file = join(out, page.path === '/' ? 'index.html' : `${page.path}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
const listed = pages.filter((p) => !p.noindex);
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map((p) => `<url><loc>${SITE}${p.path}</loc><lastmod>${UPDATED}</lastmod></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`${pages.length} pages for ${SITE}`, readFileSync(join(out, 'index.html')).length, 'bytes on the home page');
