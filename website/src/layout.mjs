import { OPEN, SITE, UPDATED } from './facts.mjs';

export const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const LINKS = [['/#how', 'How it works'], ['/#one-thing', 'Features'], ['/guides/how-to-film-for-3d', 'Filming guide'], ['/pricing', 'Pricing'], ['/contact', 'Contact'], ...(OPEN.accounts ? [['/account', 'Sign in']] : [])];
const FOOTER = [
  ['Product', [['/drone-video-to-3d-model', 'Drone video to 3D'], ['/phone-video-to-3d-model', 'Phone video to 3D'], ['/photogrammetry-software-windows', 'Photogrammetry on Windows'], ['/pricing', 'Pricing'], ['/changelog', 'What changed']]],
  ['Learn', [['/guides/how-to-film-for-3d', 'How to film for 3D'], ['/guides/rented-gpu', 'Use a rented GPU'], ['/free-for-students', 'Free for students']]],
  ['Company', [...(OPEN.accounts ? [['/account', 'Your account']] : []), ['/contact', 'Contact'], ['/privacy', 'Privacy'], ['/terms', 'Terms'], ['/refunds', 'Refunds'], ['/download', 'Download']]],
];

export const MARK = '<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M16 2 29 9.5 16 17 3 9.5Z" fill="#ff9a6b"/><path d="M3 9.5 16 17v14L3 23.5Z" fill="#b93c06"/><path d="M29 9.5 16 17v14l13-7.5Z" fill="#e8500f"/></svg>';

/** Wraps a page's content in the shared document, header and footer. */
export function layout({ path, title, description, body, schema = [], image = '/media/share.jpg', head = '', noindex = false, dark = false }) {
  const url = SITE + (path === '/' ? '/' : path);
  const crumbs = path === '/' ? [] : [{
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Skyforge', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: title.split(':')[0], item: url }],
  }];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${url}">
${noindex ? '<meta name="robots" content="noindex">' : '<meta name="robots" content="index, follow, max-image-preview:large">'}
<meta name="theme-color" content="#ffffff">
<meta property="og:site_name" content="Skyforge">
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="preload" href="/archivo.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css">
${head}
${[...schema, ...crumbs].map((s) => `<script type="application/ld+json">${JSON.stringify(s).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body${dark ? ' class="dark"' : ''}>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
  <a class="brand" href="/">${MARK}<span>Skyforge</span></a>
  <nav aria-label="Main" id="menu">${LINKS.map(([href, text]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${text}</a>`).join('')}</nav>
  <a class="btn small" href="/download">Download</a>
  <button class="burger" type="button" aria-controls="menu" aria-expanded="false" aria-label="Menu"><i></i><i></i></button>
</div></header>
<main id="main">
${body}
</main>
<footer class="bottom"><div class="wrap">
  <div><a class="brand" href="/">${MARK}<span>Skyforge</span></a><p>Turns drone and phone video into 3D models, on your own Windows PC.</p></div>
  ${FOOTER.map(([name, links]) => `<div><h2>${name}</h2><ul>${links.map(([href, text]) => `<li><a href="${href}">${text}</a></li>`).join('')}</ul></div>`).join('')}
  <p class="fine">Built on COLMAP, OpenMVS and FFmpeg. Page updated <time datetime="${UPDATED}">${new Date(`${UPDATED}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</time>.</p>
</div></footer>
<script type="module" src="/site.js"></script>
</body>
</html>
`;
}

export const faq = (items) => `<div class="faq">${items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`;
export const faqSchema = (items) => ({
  '@context': 'https://schema.org', '@type': 'FAQPage',
  mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })),
});
export const closing = (title = 'Try it on a video you already have', text = 'Install it, drop in a clip and look around the result.') => `
<section class="close"><div class="wrap"><h2>${title}</h2><p>${text}</p><div class="actions"><a class="btn" href="/download">Download for Windows</a><a class="btn ghost" href="/pricing">See pricing</a></div></div></section>`;
