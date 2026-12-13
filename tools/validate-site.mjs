#!/usr/bin/env node
// Walidacja strony LN Wnętrza przed publikacją.
//   node tools/validate-site.mjs              -> sprawdza pliki źródłowe (do wdrożenia na LH.pl)
//   node tools/validate-site.mjs --artifact _site -> sprawdza artefakt testowy GitHub Pages
// Sprawdza: składnię JS, istnienie assetów (z rozróżnieniem wielkości liter),
// dane realizacji oraz to, że zmiany testowe nie trafiły do plików produkcyjnych.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const artifactIndex = args.indexOf('--artifact');
const isArtifact = artifactIndex !== -1;
const root = path.resolve(isArtifact ? (args[artifactIndex + 1] || '_site') : '.');
const errors = [];
const warnings = [];
const fail = message => errors.push(message);
const warn = message => warnings.push(message);
const rel = p => path.relative(root, p).split(path.sep).join('/');

// Istnienie pliku z dokładną wielkością liter (Windows/macOS nie rozróżniają, GitHub Pages tak).
function existsExact(relativePath){
  const parts = relativePath.split('/').filter(Boolean);
  let dir = root;
  for(const part of parts){
    if(part === '.') continue;
    if(part === '..'){ dir = path.dirname(dir); continue; }
    let entries;
    try { entries = fs.readdirSync(dir); } catch { return false; }
    const match = entries.find(entry => entry.normalize('NFC') === part.normalize('NFC'));
    if(!match) return false;
    dir = path.join(dir, match);
  }
  return fs.existsSync(dir);
}

// Wymiary obrazu JPEG/PNG/WebP bez zewnętrznych zależności.
function imageSize(file){
  const b = fs.readFileSync(file);
  if(b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return { width:b.readUInt32BE(16), height:b.readUInt32BE(20) };
  if(b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'){
    const chunk = b.toString('ascii', 12, 16);
    if(chunk === 'VP8X') return { width:1 + b.readUIntLE(24, 3), height:1 + b.readUIntLE(27, 3) };
    if(chunk === 'VP8 ') return { width:b.readUInt16LE(26) & 0x3fff, height:b.readUInt16LE(28) & 0x3fff };
    if(chunk === 'VP8L'){ const n = b.readUInt32LE(21); return { width:(n & 0x3fff) + 1, height:((n >> 14) & 0x3fff) + 1 }; }
  }
  if(b[0] === 0xff && b[1] === 0xd8){
    let i = 2;
    while(i < b.length){
      if(b[i] !== 0xff){ i++; continue; }
      const marker = b[i + 1];
      if(marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width:b.readUInt16BE(i + 7), height:b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

function listFiles(dir, filter){
  if(!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes:true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if(entry.isDirectory()) return listFiles(full, filter);
    return filter(full) ? [full] : [];
  });
}

const isLocal = ref => ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref) && !ref.includes('${');
const cleanRef = ref => {
  const withoutHash = ref.split('#')[0].split('?')[0];
  try { return decodeURIComponent(withoutHash); } catch { return withoutHash; }
};

// 1. Wymagane pliki
const required = ['index.html', 'scripts/data.js', 'scripts/main.js', 'styles/main.css'];
if(!isArtifact) required.push('scripts/analytics.js');
required.forEach(file => { if(!existsExact(file)) fail(`Brak wymaganego pliku: ${file}`); });
if(errors.length){ report(); }

// 2. Składnia JavaScript
const jsFiles = listFiles(root, file => /\.m?js$/.test(file) && !/^(node_modules|_site|\.git)\//.test(rel(file)));
jsFiles.forEach(file => {
  const result = spawnSync(process.execPath, ['--check', file], { encoding:'utf8' });
  if(result.status !== 0) fail(`Błąd składni JS w ${rel(file)}:\n${(result.stderr || '').trim()}`);
});

// 3. Odwołania do plików
const refs = new Map();
const addRef = (ref, source) => {
  if(!isLocal(ref)) return;
  const clean = cleanRef(ref);
  if(!clean) return;
  if(!refs.has(clean)) refs.set(clean, new Set());
  refs.get(clean).add(source);
};

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for(const match of html.matchAll(/\s(?:src|href|poster)=["']([^"']+)["']/gi)) addRef(match[1], 'index.html');

listFiles(path.join(root, 'styles'), file => file.endsWith('.css')).forEach(file => {
  const css = fs.readFileSync(file, 'utf8');
  for(const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)){
    if(!isLocal(match[1])) continue;
    const resolved = path.relative(root, path.resolve(path.dirname(file), cleanRef(match[1]))).split(path.sep).join('/');
    addRef(resolved, rel(file));
  }
});

let site = {};
try {
  const sandbox = { window:{} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'scripts/data.js'), 'utf8'), sandbox, { filename:'data.js' });
  site = sandbox.window.LN_SITE || {};
} catch(error){
  fail(`Nie można wczytać scripts/data.js: ${error.message}`);
}
if(site.hero?.poster) addRef(site.hero.poster, 'data.js (hero)');
if(site.hero?.video) addRef(site.hero.video, 'data.js (hero)');
const projects = Array.isArray(site.projects) ? site.projects : [];
if(!projects.length) fail('data.js: brak realizacji (projects)');
const slugs = new Set();
projects.forEach((project, index) => {
  const label = project.slug || `#${index + 1}`;
  ['slug', 'title', 'cover'].forEach(key => { if(!project[key]) fail(`data.js: realizacja ${label} nie ma pola "${key}"`); });
  if(slugs.has(project.slug)) fail(`data.js: zduplikowany slug "${project.slug}"`);
  slugs.add(project.slug);
  if(!Array.isArray(project.images) || !project.images.length) fail(`data.js: realizacja ${label} nie ma zdjęć`);
  addRef(project.cover, `data.js (${label})`);
  (project.images || []).forEach(image => addRef(image, `data.js (${label})`));
  // Miniatury paska galerii (main.js: galleryThumbSrc) — assets/projects/<slug>/thumbs/<plik>
  (project.images || []).forEach(image => addRef(image.replace(/\/([^/]+)$/, '/thumbs/$1'), `miniatura galerii (${label})`));
});

const mainJs = fs.readFileSync(path.join(root, 'scripts/main.js'), 'utf8');
for(const match of mainJs.matchAll(/['"`](assets\/[^'"`$]+)['"`]/g)) addRef(match[1], 'main.js');

for(const [ref, sources] of refs){
  if(!existsExact(ref)) fail(`Brak pliku "${ref}" (odwołanie w: ${[...sources].join(', ')})`);
}

// 3b. SEO: canonical, Open Graph, JSON-LD, teksty alternatywne, robots.txt, sitemap.xml
const PROD_ORIGIN = 'https://lnwnetrza.pl';
const PROD_URL = `${PROD_ORIGIN}/`;
const metaContent = (attr, name) => {
  const match = html.match(new RegExp(`<meta\\s+${attr}=["']${name.replace(/[:.]/g, '\\$&')}["']\\s+content=["']([^"']*)["']`, 'i'));
  return match ? match[1] : null;
};
const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
if(!titleMatch) fail('SEO: brak <title>');
else if(titleMatch[1].length > 65) warn(`SEO: <title> ma ${titleMatch[1].length} znaków (zalecane ≤ 60)`);
const description = metaContent('name', 'description');
if(!description) fail('SEO: brak meta description');
else if(description.length > 160) warn(`SEO: meta description ma ${description.length} znaków (zalecane ≤ 160)`);
const canonical = (html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i) || [])[1];
if(canonical !== PROD_URL) fail(`SEO: canonical powinien wskazywać ${PROD_URL} (jest: ${canonical || 'brak'})`);
// Artefakty Pages: obraz Open Graph zablokowany do czasu potwierdzenia praw (TASK-009) — wymagany brak og:image i pliku.
if(isArtifact){
  if(/og:image|assets\/og\//.test(html)) fail('Artefakt testowy: zawiera obraz Open Graph (og:image / assets/og/) — publikacja zablokowana do potwierdzenia praw');
  if(existsExact('assets/og')) fail('Artefakt testowy: zawiera katalog assets/og/ (obraz Open Graph zablokowany)');
}
// Release 1.1: og:image opcjonalny (zdjęcie OG wycofane do czasu potwierdzenia praw); jeśli wróci, sprawdzane są plik i wymiary.
if(/ln-wnetrza-og\.jpg/.test(html)) fail('Open Graph: odwołanie do wycofanego zdjęcia ln-wnetrza-og.jpg (prawa niepotwierdzone)');
['og:type', 'og:site_name', 'og:locale', 'og:url', 'og:title', 'og:description'].forEach(key => {
  if(!metaContent('property', key)) fail(`Open Graph: brak ${key}`);
});
if(metaContent('property', 'og:url') && metaContent('property', 'og:url') !== PROD_URL) fail('Open Graph: og:url musi być równy adresowi produkcyjnemu');
const ogImage = metaContent('property', 'og:image');
if(ogImage){
  if(!ogImage.startsWith(`${PROD_ORIGIN}/`)) fail('Open Graph: og:image musi być bezwzględnym adresem https://lnwnetrza.pl/…');
  else {
    const local = decodeURIComponent(ogImage.slice(PROD_ORIGIN.length + 1));
    if(!existsExact(local)) fail(`Open Graph: brak pliku obrazu ${local}`);
    else {
      const size = imageSize(path.join(root, local));
      const w = metaContent('property', 'og:image:width'), h = metaContent('property', 'og:image:height');
      if(!size) warn(`Open Graph: nie można odczytać wymiarów ${local}`);
      else if(String(size.width) !== w || String(size.height) !== h) fail(`Open Graph: ${local} ma ${size.width}×${size.height}, a meta podaje ${w}×${h}`);
      if(fs.statSync(path.join(root, local)).size > 300 * 1024) warn(`Open Graph: ${local} jest większy niż 300 KB`);
    }
  }
}
const ldBlocks = [...html.matchAll(/<script\s+type=["']application\/ld\+json["']>([\s\S]*?)<\/script>/gi)];
if(!ldBlocks.length) fail('JSON-LD: brak danych strukturalnych');
ldBlocks.forEach((block, index) => {
  let data;
  try { data = JSON.parse(block[1]); } catch(error){ fail(`JSON-LD #${index + 1}: niepoprawny JSON — ${error.message}`); return; }
  if(data['@context'] !== 'https://schema.org') fail(`JSON-LD #${index + 1}: @context musi być https://schema.org`);
  if(!data['@type']) fail(`JSON-LD #${index + 1}: brak @type`);
  if(data.url && data.url !== PROD_URL) fail(`JSON-LD #${index + 1}: url musi być równy ${PROD_URL}`);
  // Dane, których nie wolno dodawać bez potwierdzenia przez właścicielkę (CLAUDE.md: nie wymyślaj danych).
  ['openingHours', 'openingHoursSpecification', 'geo', 'aggregateRating', 'review', 'priceRange', 'taxID', 'vatID', 'foundingDate'].forEach(key => {
    if(key in data) fail(`JSON-LD #${index + 1}: pole "${key}" wymaga potwierdzonych danych — usuń lub potwierdź`);
  });
  if(data.image && String(data.image).startsWith(`${PROD_ORIGIN}/`) && !existsExact(decodeURIComponent(String(data.image).slice(PROD_ORIGIN.length + 1)))) fail('JSON-LD: brak pliku wskazanego w "image"');
});
for(const match of html.matchAll(/<img\b[^>]*>/gi)){
  if(!/\salt=["'][^"']*["']/i.test(match[0])) fail(`Brak atrybutu alt: ${match[0].slice(0, 90)}`);
}
if(!isArtifact){
  if(!existsExact('robots.txt')) fail('Brak robots.txt');
  else {
    const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
    if(/^\s*Disallow:\s*\/\s*$/mi.test(robots)) fail('robots.txt blokuje całą stronę (Disallow: /)');
    if(!robots.includes(`Sitemap: ${PROD_ORIGIN}/sitemap.xml`)) fail('robots.txt: brak wskazania Sitemap: https://lnwnetrza.pl/sitemap.xml');
  }
  if(!existsExact('sitemap.xml')) fail('Brak sitemap.xml');
  else {
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    if(!/^<\?xml[^>]*\?>\s*<urlset\s+xmlns=["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9["']>[\s\S]*<\/urlset>\s*$/.test(sitemap)) fail('sitemap.xml: niepoprawna struktura');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    if(!locs.includes(PROD_URL)) fail('sitemap.xml: brak strony głównej');
    locs.forEach(loc => {
      if(!loc.startsWith(`${PROD_ORIGIN}/`)) fail(`sitemap.xml: adres spoza produkcji: ${loc}`);
      if(loc.includes('#')) fail(`sitemap.xml: adres z kotwicą (#) nie jest osobną stroną: ${loc}`);
      const local = loc.slice(PROD_ORIGIN.length + 1) || 'index.html';
      if(!existsExact(local.endsWith('/') ? `${local}index.html` : local)) fail(`sitemap.xml: adres bez pliku w projekcie: ${loc}`);
    });
  }
}

// 5. Fonty lokalne i ładowanie zasobów (TASK-007B)
if(/fonts\.(?:googleapis|gstatic)\.com/.test(html)) fail('Fonty: index.html odwołuje się do Google Fonts — fonty są hostowane lokalnie w assets/fonts/');
const FONT_LICENSES = { 'Inter':'assets/fonts/OFL-Inter.txt', 'Manrope':'assets/fonts/OFL-Manrope.txt', 'Playfair Display':'assets/fonts/OFL-PlayfairDisplay.txt' };
const fontFaceFamilies = new Set();
const usedFamilies = new Set();
listFiles(path.join(root, 'styles'), file => file.endsWith('.css')).forEach(file => {
  const css = fs.readFileSync(file, 'utf8');
  for(const face of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)){
    const body = face[1];
    const family = (body.match(/font-family:\s*['"]?([^;'"]+)['"]?/i) || [])[1];
    const src = (body.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i) || [])[1];
    if(!family || !src){ fail(`Fonty: niepełna reguła @font-face w ${rel(file)}`); continue; }
    fontFaceFamilies.add(family);
    if(!/font-display:\s*swap/i.test(body)) fail(`Fonty: @font-face ${family} (${src}) bez font-display:swap`);
    if(!isLocal(src) || !/\.woff2$/i.test(src)) fail(`Fonty: @font-face ${family} musi wskazywać lokalny plik WOFF2 (jest: ${src})`);
    else {
      const local = path.relative(root, path.resolve(path.dirname(file), cleanRef(src))).split(path.sep).join('/');
      if(existsExact(local) && fs.readFileSync(path.join(root, local)).subarray(0, 4).toString('latin1') !== 'wOF2') fail(`Fonty: ${local} nie jest poprawnym plikiem WOFF2`);
    }
  }
  for(const m of css.matchAll(/font-family:\s*['"]([^'"]+)['"]/gi)) usedFamilies.add(m[1]);
  for(const m of css.matchAll(/--font-[a-z-]+:\s*['"]([^'"]+)['"]/gi)) usedFamilies.add(m[1]);
});
for(const family of usedFamilies){
  if(family in FONT_LICENSES && !fontFaceFamilies.has(family)) fail(`Fonty: krój "${family}" jest używany w CSS, ale nie ma lokalnej reguły @font-face`);
}
for(const family of fontFaceFamilies){
  if(!(family in FONT_LICENSES)) fail(`Fonty: brak przypisanego pliku licencji dla kroju "${family}" (uzupełnij FONT_LICENSES)`);
  else if(!existsExact(FONT_LICENSES[family])) fail(`Fonty: brak pliku licencji ${FONT_LICENSES[family]} (OFL wymaga dołączenia licencji)`);
}
if(fontFaceFamilies.size && !existsExact('assets/fonts/README.txt')) warn('Fonty: brak assets/fonts/README.txt (źródło i zakres modyfikacji plików)');
// Zdjęcie sekcji O pracowni jest tłem CSS; ukryty <img> pobierał je przed arkuszem stylów (TASK-007B).
if(/class=["']studio__photo[^"']*["'][^>]*>\s*<img\b/i.test(html)) fail('Wydajność: ukryty <img> w .studio__photo wrócił — zdjęcie jest tłem CSS, a <img> wymusza wczesne pobranie');
// Podglądy usług: duże zdjęcia tylko przez data-src (ładowane przy interakcji w main.js).
if(/service-row__preview[\s\S]{0,400}?<img\s+src=/.test(mainJs)) fail('Wydajność: zdjęcia podglądów usług mają src w szablonie — powinny mieć data-src (ładowanie przy interakcji)');

// 6. Strona 404, wersjonowanie zasobów i szablon konfiguracji serwera (TASK-008)
if(!existsExact('404.html')) fail('Brak 404.html (własna strona błędu: LH.pl ErrorDocument, GitHub Pages 404.html)');
else {
  const page = fs.readFileSync(path.join(root, '404.html'), 'utf8');
  if(!/<html[^>]*\slang=["']pl["']/i.test(page)) fail('404.html: brak lang="pl"');
  if(!/<meta\s+name=["']robots["'][^>]*noindex/i.test(page)) fail('404.html: brak noindex');
  if(/<script\b|<iframe\b|https?:\/\/(?!lnwnetrza\.pl)/i.test(page)) fail('404.html: niedozwolone skrypty lub zasoby zewnętrzne (strona ma być bez zależności)');
  const refs404 = [...page.matchAll(/\s(?:href|src)=["']([^"']+)["']/gi), ...page.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)].map(m => m[1]);
  // LH.pl: ścieżki od "/"; artefakt Pages: od "/<repo>/" (przepisane w build-test-site.mjs).
  const prefix = isArtifact ? (refs404.find(r => /^\/[^/]+\//.test(r)) || '').match(/^\/[^/]+\//)?.[0] : '/';
  if(isArtifact && (!prefix || refs404.some(r => r === '/' || r.startsWith('/#') || r.startsWith('/assets/')))) fail('404.html (artefakt): ścieżki nie zostały przepisane na bazę repozytorium Pages');
  for(const needed of ['', '#realizacje', '#kontakt']){
    if(prefix && !refs404.includes(prefix + needed)) fail(`404.html: brak linku ${prefix + needed}`);
  }
  for(const ref of refs404){
    if(!prefix || !ref.startsWith(prefix) || ref.startsWith('//')) { if(isLocal(ref)) fail(`404.html: ścieżka "${ref}" nie zaczyna się od ${prefix || '/'} — nie zadziała pod wielopoziomowym błędnym adresem`); continue; }
    const local = cleanRef(ref.slice(prefix.length));
    if(local && !existsExact(local)) fail(`404.html: brak pliku "${local}"`);
  }
}
for(const match of html.matchAll(/<(?:link|script)\b[^>]*(?:href|src)=["']((?:styles|scripts)\/[^"']+)["']/gi)){
  if(!/[?&]v=/.test(match[1])) fail(`Cache: ${match[1]} bez parametru ?v= (polityka cache CSS/JS opiera się na wersjonowaniu)`);
}
if(!isArtifact){
  const conf = 'server/lhpl.htaccess';
  if(!existsExact(conf)) fail(`Brak szablonu konfiguracji serwera ${conf}`);
  else {
    const c = fs.readFileSync(path.join(root, conf), 'utf8');
    const active = c.split(/\r?\n/).filter(line => !/^\s*#/.test(line)).join('\n');
    if(/preload|includeSubDomains/i.test(active)) fail(`${conf}: HSTS z preload/includeSubDomains wymaga potwierdzenia konfiguracji całej domeny`);
    if(!/ErrorDocument\s+404\s+\/404\.html/.test(active)) fail(`${conf}: brak ErrorDocument 404 /404.html`);
    if(!/RewriteRule \^ https:\/\/lnwnetrza\.pl%\{REQUEST_URI\} \[R=301,L,NE\]/.test(active)) fail(`${conf}: brak przekierowania 301 na https://lnwnetrza.pl z zachowaniem ścieżki`);
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
    const csp = (active.match(/Content-Security-Policy(?:-Report-Only)?\s+"([^"]+)"/) || [])[1] || '';
    if(!csp) fail(`${conf}: brak nagłówka Content-Security-Policy(-Report-Only)`);
    inline.forEach(hash => { if(csp && !csp.includes(hash)) fail(`${conf}: CSP nie zawiera skrótu ${hash} skryptu inline z index.html (zmieniono skrypt lub końce linii — zaktualizuj skrót)`); });
  }
} else if(existsExact('server')) fail('Artefakt testowy: zawiera katalog server/ (konfiguracja LH.pl nie należy do strony)');

// 6. UX i dostępność (TASK-009)
if(html.includes('\uFFFD')) fail('Dostępność: index.html zawiera uszkodzone znaki (U+FFFD) — sprawdź kodowanie, np. strzałki galerii');
if(!/<noscript><style>[^<]*\.reveal\{opacity:1/.test(html)) fail('Dostępność: brak <noscript> pokazującego treść .reveal bez JavaScriptu');
const mainCss = fs.readFileSync(path.join(root, 'styles/main.css'), 'utf8');
if(!/prefers-reduced-motion:reduce\)\{[\s\S]{0,300}?\.reveal\{opacity:1/.test(mainCss)) fail('Dostępność: brak reguły prefers-reduced-motion pokazującej treść .reveal');
const mobileCta = html.match(/<a class="mobile-cta" href="#([^"]+)"/);
if(mobileCta && !new RegExp(`id="${mobileCta[1]}"`).test(html)) fail(`UX: mobilny skrót do kontaktu wskazuje nieistniejącą kotwicę #${mobileCta[1]}`);
if(!/id="projectModal"[^>]*role="dialog"[^>]*aria-modal="true"/.test(html)) fail('Dostępność: galeria musi być oknem dialogowym (role="dialog", aria-modal="true")');

// 7. Pomiar zdarzeń (TASK-010): przyciski konsultacji rozróżnione miejscem; brak własnych form_* (dublowałyby automatyczny pomiar GA4).
for(const location of ['hero', 'topbar', 'mobile_sticky']){
  if(!new RegExp(`href="#kontakt" data-analytics-cta="${location}"`).test(html)) fail(`Analityka: brak przycisku konsultacji z data-analytics-cta="${location}"`);
}
if(!isArtifact){
  const analyticsJs = fs.readFileSync(path.join(root, 'scripts/analytics.js'), 'utf8');
  if(!/PRODUCTION_HOSTS = \['lnwnetrza\.pl', 'www\.lnwnetrza\.pl'\]/.test(analyticsJs)) fail('Analityka: brak ograniczenia GA4 do domeny produkcyjnej (PRODUCTION_HOSTS)');
  if(!/ga-disable-\$\{MEASUREMENT_ID\}/.test(analyticsJs)) fail('Analityka: brak blokady ga-disable przy braku/wycofaniu zgody');
  if(/sendEvent\(\s*['"]form_/.test(analyticsJs) || /ALLOWED_SITE_EVENTS = new Set\(\[[^\]]*form_/.test(analyticsJs)) fail('Analityka: własne zdarzenia form_* dublowałyby automatyczny pomiar GA4 — konwersja tylko generate_lead');
}
// Każdy link zewnętrzny na stronie ma nazwane zdarzenie (automatyczne „Kliknięcia wychodzące” GA4 mogą być wyłączone bez utraty danych).
for(const match of html.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi)){
  const tag = match[0], url = match[1];
  const covered = /instagram\.com|facebook\.com/i.test(url) || /google\.[a-z.]+\/maps\//i.test(url) || /class="[^"]*press-card/.test(tag);
  if(!covered) fail(`Analityka: link zewnętrzny bez nazwanego zdarzenia: ${url.slice(0, 70)}`);
}

// 4. Rozdzielenie środowisk
const hasNoindex = /<meta\s+name=["']robots["'][^>]*noindex/i.test(html);
const hasAnalytics = /scripts\/analytics\.js/.test(html);
const formToSendPhp = /<form[^>]*id=["']contactForm["'][^>]*action=["']send\.php["']/i.test(html);
const hasTestMode = /test-env\/test-mode\.js/.test(html);

if(isArtifact){
  if(!hasNoindex) fail('Artefakt testowy: brak <meta name="robots" content="noindex...">');
  if(hasAnalytics) fail('Artefakt testowy: index.html nadal ładuje analytics.js (GA4)');
  if(existsExact('scripts/analytics.js')) fail('Artefakt testowy: zawiera scripts/analytics.js');
  if(/googletagmanager\.com|G-[A-Z0-9]{6,}/.test(html)) fail('Artefakt testowy: index.html zawiera odwołanie do Google Tag Manager / ID GA');
  if(formToSendPhp) fail('Artefakt testowy: formularz nadal wysyła do send.php');
  if(/id=["']cookieSettings["']/.test(html)) fail('Artefakt testowy: widoczny przycisk „Ustawienia cookies” (bez GA4 nie działa)');
  if(!hasTestMode) fail('Artefakt testowy: brak skryptu test-env/test-mode.js');
  const forbidden = listFiles(root, file => /\.(php|md)$/i.test(file) || /(^|\/)\.(env|git)/.test(rel(file)) || /\.(zip|rar|7z|psd|heic|cr2|nef|dng)$/i.test(file));
  forbidden.forEach(file => fail(`Artefakt testowy: niedozwolony plik ${rel(file)}`));
  const heavy = listFiles(path.join(root, 'assets'), file => fs.statSync(file).size > 1024 * 1024);
  heavy.forEach(file => warn(`Plik większy niż 1 MB: ${rel(file)} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB) — rozważ optymalizację`));
} else {
  if(hasNoindex) fail('Pliki produkcyjne: index.html zawiera noindex (zmiana testowa nie może trafić na LH.pl)');
  if(!hasAnalytics) fail('Pliki produkcyjne: index.html nie ładuje analytics.js');
  if(!formToSendPhp) fail('Pliki produkcyjne: formularz nie wysyła do send.php');
  if(!/id=["']cookieSettings["']/.test(html)) fail('Pliki produkcyjne: brak przycisku „Ustawienia cookies”');
  if(hasTestMode) fail('Pliki produkcyjne: index.html ładuje test-env/test-mode.js');
  if(existsExact('test-env')) fail('Pliki produkcyjne: katalog test-env/ nie może być w plikach strony');
}

report();

function report(){
  const mode = isArtifact ? `artefakt testowy (${path.basename(root)})` : 'pliki produkcyjne';
  warnings.forEach(warning => console.warn(`! Ostrzeżenie: ${warning}`));
  if(errors.length){
    console.error(`✗ Walidacja nieudana — ${mode}:`);
    errors.forEach(error => console.error(`  - ${error}`));
    process.exit(1);
  }
  console.log(`✓ Walidacja OK — ${mode}: ${jsFiles.length} plików JS, ${refs.size} odwołań do plików, ${projects.length} realizacji.`);
  process.exit(0);
}
