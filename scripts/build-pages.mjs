/**
 * Wraps each fragment in src/pages/ in src/layout.html and writes it out as a
 * clean-URL directory (src/pages/foo.html -> foo/index.html), except 404.html
 * which GitHub Pages only honours at the site root.
 *
 * The point is that the header, footer, icon links and social tags live in ONE
 * file. index.html and support/index.html are hand-written and carry their own
 * copies — they are too bespoke to template — so if you change the nav or the
 * footer, change it in three places: src/layout.html, index.html, support/.
 *
 * Each fragment starts with an HTML comment holding its metadata as JSON:
 *
 *   <!--meta
 *   { "slug": "...", "title": "...", "description": "...", "faq": [...] }
 *   -->
 *
 * Run with `npm run build:pages` (or `npm run build`, which does CSS too).
 */

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SITE = 'https://odometer.pro'

// Store links. Guide pages write {{APP_STORE_URL}}; index.html and support/
// carry pasted copies, so change those too.
export const APP_STORE_URL = 'https://apps.apple.com/us/app/odo-mileage-expense-tracker/id6804341013'
const PLAY_URL = 'https://play.google.com/store/apps/details?id=pro.odometer.android'

// One Organization, identical on every page. index.html and support/ carry
// a pasted copy of this object — keep the three in step.
const ORG = {
  "@type": "Organization",
  "@id": "https://odometer.pro/#organization",
  "name": "Odo",
  "legalName": "NeuEra Apps LLC",
  "parentOrganization": {
    "@type": "Organization",
    "@id": "https://legal.neuera.app/#organization",
    "name": "NeuEra Apps LLC",
    "url": "https://legal.neuera.app/"
  },
  "url": "https://odometer.pro/",
  "logo": {
    "@type": "ImageObject",
    "url": "https://odometer.pro/assets/icon.png",
    "width": 512,
    "height": 512
  },
  "email": "hello@neuera.app",
  "sameAs": [
    "https://play.google.com/store/apps/details?id=pro.odometer.android",
    "https://apps.apple.com/us/app/odo-mileage-expense-tracker/id6804341013"
  ],
  "contactPoint": {
    "@type": "ContactPoint",
    "contactType": "customer service",
    "email": "hello@neuera.app",
    "url": "https://odometer.pro/support/",
    "availableLanguage": [
      "English"
    ]
  }
}

// Pages other than the home page reference the app by @id; a bare @id that
// resolves nowhere on the page conveys nothing, so they carry this stub.
const APP_STUB = {
  "@type": "MobileApplication",
  "@id": "https://odometer.pro/#app",
  "name": "Odo: Mileage & Expense Tracker",
          "alternateName": "Odometer",
  "url": "https://odometer.pro/",
  "applicationCategory": "FinanceApplication",
  "operatingSystem": "iOS, Android"
}

const fmtDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })

const layout = await readFile(join(ROOT, 'src/layout.html'), 'utf8')
const files = (await readdir(join(ROOT, 'src/pages'))).filter((f) => f.endsWith('.html')).sort()

/** Escape text for use inside <title> and attribute values. */
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Pull the leading <!--meta { ... } --> block off a fragment. */
function splitFragment(raw, file) {
  const match = raw.match(/^<!--meta\s*([\s\S]*?)-->\s*/)
  if (!match) throw new Error(`${file}: missing leading <!--meta ... --> block`)
  let meta
  try {
    meta = JSON.parse(match[1])
  } catch (err) {
    throw new Error(`${file}: meta block is not valid JSON — ${err.message}`)
  }
  for (const key of ['slug', 'title', 'description']) {
    if (!meta[key]) throw new Error(`${file}: meta is missing "${key}"`)
  }
  if (!meta.noindex && !['minimal', 'about'].includes(meta.jsonld) && !meta.published) throw new Error(`${file}: indexable pages need "published" (YYYY-MM-DD)`)
  const body = raw.slice(match[0].length).trimEnd()
  // Every FAQ entry must exist verbatim in the visible markup — schema with
  // no visible counterpart is treated as spam. Fail the build on drift.
  if (meta.faq?.length) {
    const norm = (s) => s.replace(/<[^>]+>/g, '').replace(/&mdash;/g, '—').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim()
    const summaries = [...body.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g)].map((m) => norm(m[1]))
    const paras = [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => norm(m[1]))
    for (const f of meta.faq) {
      if (!summaries.includes(norm(f.q))) throw new Error(`${file}: FAQ question not in body: ${f.q}`)
      if (!paras.some((p) => p.includes(norm(f.a)))) throw new Error(`${file}: FAQ answer not in body: ${f.q}`)
    }
  }
  return { meta, body }
}

/**
 * Structured data. Every page gets Article + BreadcrumbList; pages that declare
 * `faq` also get a FAQPage whose questions must match the markup in the body
 * (Google treats schema with no visible counterpart as spam).
 */
function structuredData(meta, canonical) {
  const crumbs = {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Odo', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: meta.breadcrumb || meta.heading || meta.title, item: canonical },
    ],
  }
  // Mirrored legal documents are not Articles of ours — just the entity and
  // a breadcrumb.
  if (meta.jsonld === 'minimal') {
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [ORG, crumbs] }, null, 2)
    return `    <script type="application/ld+json">\n${json}\n    </script>`
  }
  // The about page describes the app and its maker; it is not an Article.
  if (meta.jsonld === 'about') {
    const page = {
      '@type': 'AboutPage',
      '@id': `${canonical}#page`,
      url: canonical,
      name: meta.title,
      description: meta.description,
      inLanguage: 'en',
      about: { '@id': `${SITE}/#app` },
      publisher: { '@id': 'https://legal.neuera.app/#organization' },
    }
    const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': [page, ORG, APP_STUB, crumbs] }, null, 2)
    return `    <script type="application/ld+json">\n${json}\n    </script>`
  }
  const graph = [
    {
      '@type': 'Article',
      '@id': `${canonical}#article`,
      headline: meta.heading || meta.title,
      description: meta.description,
      inLanguage: 'en',
      mainEntityOfPage: canonical,
      image: { '@type': 'ImageObject', url: `${SITE}/assets/og-default.png`, width: 1200, height: 630 },
      datePublished: meta.published,
      dateModified: meta.modified || meta.published,
      author: { '@type': 'Organization', '@id': `${SITE}/#organization`, name: ORG.name },
      publisher: { '@id': `${SITE}/#organization` },
      about: { '@id': `${SITE}/#app` },
    },
    ORG,
    APP_STUB,
    crumbs,
  ]

  if (meta.faq?.length) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canonical}#faq`,
      mainEntity: meta.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    })
  }

  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2)
  return `    <script type="application/ld+json">\n${json}\n    </script>`
}

/** Visible byline under the h1 — the on-page counterpart of datePublished. */
function dateline(meta) {
  const updated = meta.modified && meta.modified !== meta.published
    ? ` &middot; Updated <time datetime="${meta.modified}">${fmtDate(meta.modified)}</time>`
    : ''
  return `<p class="text-sm text-gray-500 mb-8"><time datetime="${meta.published}">Published ${fmtDate(meta.published)}</time>${updated} &middot; by ${ORG.name}</p>`
}

/**
 * The download card at the foot of a guide. A fragment writes {{CTA}} and may
 * set meta.cta = { heading, text } to change the words; the badges and their
 * tokens are filled in by the replacements that follow.
 */
function cta(meta) {
  const heading = meta.cta?.heading || 'Keep the log on your phone'
  const text = meta.cta?.text || 'Odo is a free mileage log: type the reading, and it does the arithmetic. No account needed. On the App Store and Google Play.'
  return `<!-- CTA -->
                <div class="glass-card rounded-[2rem] p-5 sm:p-8 md:p-12 mt-10 text-center">
                    <h2 class="text-2xl md:text-3xl font-bold mb-4">${heading}</h2>
                    <p class="text-gray-400 mb-8 max-w-xl mx-auto">${text}</p>
                    <div class="flex flex-wrap items-center justify-center gap-4">
                    <a href="{{APP_STORE_URL}}" target="_blank" rel="noopener noreferrer" class="inline-block transition-transform duration-300 hover:scale-[1.02]" aria-label="Odo on the App Store">
                    <img src="{{BASE}}assets/app-store-badge.svg" alt="Download on the App Store" width="119.66" height="40" class="h-auto w-[214px]" loading="lazy" decoding="async">
                </a>
                <a href="https://play.google.com/store/apps/details?id=pro.odometer.android&amp;referrer=utm_source%3Dodometer.pro%26utm_medium%3Dweb%26utm_campaign%3D{{PLAY_CAMPAIGN}}" target="_blank" rel="noopener noreferrer" class="inline-block transition-transform duration-300 hover:scale-[1.02]" aria-label="Get Odo on Google Play">
                    <img src="{{BASE}}assets/google-play-badge.png" alt="Get it on Google Play" width="564" height="168" class="h-auto w-[240px]" loading="lazy" decoding="async">
                </a>
                    </div>
                </div>`
}

/** article:* Open Graph properties — Facebook/LinkedIn read these, not JSON-LD. */
function articleMeta(meta) {
  return [
    `    <meta property="article:published_time" content="${meta.published}">`,
    `    <meta property="article:modified_time" content="${meta.modified || meta.published}">`,
    `    <meta property="article:author" content="${SITE}/">`,
  ].join('\n')
}

let written = 0
for (const file of files) {
  const raw = await readFile(join(ROOT, 'src/pages', file), 'utf8')
  const { meta, body } = splitFragment(raw, file)

  // 404 must sit at the root for GitHub Pages to serve it; everything else
  // becomes a directory so the URL has no .html on the end.
  const isRoot = meta.slug === '404'
  const outPath = isRoot ? join(ROOT, '404.html') : join(ROOT, meta.slug, 'index.html')
  // 404.html is served in place of ANY missing path, so its links have to be
  // root-absolute — a relative href from /a/b/typo would resolve into /a/b/.
  const base = isRoot ? '/' : '../'
  const pageUrl = isRoot ? `${SITE}/404.html` : `${SITE}/${meta.slug}/`
  // A page may canonicalize elsewhere (the mirrored legal documents point at
  // legal.neuera.app); og:url and the breadcrumb still name this page.
  const canonical = meta.canonical || pageUrl

  const html = layout
    // Function-form replacements: a "$&" or "$'" inside injected text (legal
    // prose can contain "$") must never be read as a replacement pattern.
    .replaceAll('{{TITLE}}', () => esc(meta.title))
    .replaceAll('{{DESCRIPTION}}', () => esc(meta.description))
    .replaceAll('{{CANONICAL}}', () => canonical)
    .replaceAll('{{PAGE_URL}}', () => pageUrl)
    .replaceAll('{{ROBOTS}}', () => (meta.noindex ? 'noindex, follow' : 'index,follow,max-image-preview:large'))
    .replaceAll('{{JSONLD}}', () => (meta.noindex ? '' : structuredData(meta, pageUrl)))
    .replaceAll('{{OGTYPE}}', () => meta.ogType || 'article')
    .replaceAll('{{ARTICLE_META}}', () => (meta.noindex || !meta.published ? '' : articleMeta(meta)))
    .replaceAll('{{BODY}}', () => body)
    // After BODY — the token lives inside the fragment.
    .replaceAll('{{DATELINE}}', () => (meta.published ? dateline(meta) : ''))
    .replaceAll('{{CTA}}', () => cta(meta))
    .replaceAll('{{APP_STORE_URL}}', () => APP_STORE_URL)
    // Play referrer campaign is per page so Play Console shows which guide
    // produced the install.
    .replaceAll('{{PLAY_CAMPAIGN}}', () => `guide_${meta.slug.replaceAll('-', '_')}`)
    // Last, so a {{BASE}} inside an injected value still resolves.
    .replaceAll('{{BASE}}', () => base)

  // A noindex page must not self-canonicalize or claim an og:url — an error
  // page that does is the textbook soft-404 shape.
  const final = meta.noindex
    ? html
        .replace(`    <link rel="canonical" href="${canonical}">\n`, '')
        .replace(`    <meta property="og:url" content="${pageUrl}">\n`, '')
    : html

  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, final)
  console.log(`  ${file} -> ${outPath.slice(ROOT.length + 1)}`)
  written++
}

console.log(`built ${written} page${written === 1 ? '' : 's'}`)
