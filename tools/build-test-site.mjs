#!/usr/bin/env node
// Buduje artefakt testowy GitHub Pages w katalogu _site/.
// Pliki źródłowe (wdrażane na LH.pl) NIE są modyfikowane — zmiany testowe istnieją tylko w _site/:
//   - noindex (strona testowa nie trafia do wyszukiwarek),
//   - brak analytics.js (żadnego ruchu w produkcyjnym GA4) i przycisku „Ustawienia cookies”,
//   - formularz nie wysyła danych (komunikat testowy w #formNote),
//   - tylko pliki strony (bez send.php, dokumentacji, narzędzi, konfiguracji serwera server/),
//   - 404.html ze ścieżkami przepisanymi na bazę repozytorium Pages (--base),
//   - bez obrazu Open Graph (assets/og/) i odwołań do niego — prawa do kadru zdjęcia do potwierdzenia (TASK-009).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const out = path.resolve('_site');

if(!out.startsWith(root + path.sep)) throw new Error('Nieprawidłowy katalog wyjściowy');
fs.rmSync(out, { recursive:true, force:true });
fs.mkdirSync(out, { recursive:true });

const copy = (from, to = from, filter = () => true) => {
  fs.cpSync(path.join(root, from), path.join(out, to), {
    recursive:true,
    filter: source => filter(path.relative(root, source).split(path.sep).join('/'))
  });
};

copy('scripts', 'scripts', file => file !== 'scripts/analytics.js');
copy('styles');
// assets/og/ (kadr zdjęcia do Open Graph) nie trafia do publicznych artefaktów do czasu potwierdzenia praw.
copy('assets', 'assets', file => file !== 'assets/og' && !file.startsWith('assets/og/'));
copy('tools/test-env', 'test-env');

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const replaceOnce = (pattern, replacement, label) => {
  const matches = typeof pattern === 'string' ? html.split(pattern).length - 1 : (html.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g')) || []).length;
  if(matches !== 1) throw new Error(`Transformacja "${label}": oczekiwano 1 dopasowania, znaleziono ${matches}`);
  html = html.replace(pattern, replacement);
};

replaceOnce(
  /(<meta name="viewport"[^>]*>)(\r?\n)/,
  '$1$2  <meta name="robots" content="noindex, nofollow, noarchive" />$2',
  'noindex'
);
replaceOnce(
  /[ \t]*<script src="scripts\/analytics\.js[^"]*"[^>]*><\/script>\r?\n/,
  '',
  'usunięcie GA4'
);
replaceOnce(
  /[ \t]*<button class="cookie-settings-link" id="cookieSettings"[^>]*>[^<]*<\/button>\r?\n/,
  '',
  'ukrycie przycisku Ustawienia cookies (bez GA4 nie ma czego ustawiać)'
);
replaceOnce(
  'id="contactForm" action="send.php"',
  'id="contactForm" action="#" data-test-env="form-disabled"',
  'blokada formularza'
);
replaceOnce(
  /(\r?\n)<\/body>/,
  '$1  <script src="test-env/test-mode.js" defer></script>$1</body>',
  'skrypt trybu testowego'
);

// Open Graph bez obrazu: usuń og:image* (5 znaczników), duża karta Twittera → zwykła, JSON-LD bez "image".
const ogImageTags = html.match(/[ \t]*<meta property="og:image(?::[a-z]+)?" content="[^"]*" \/>\r?\n/g) || [];
if(ogImageTags.length !== 5) throw new Error(`Transformacja "Open Graph bez obrazu": oczekiwano 5 znaczników og:image*, znaleziono ${ogImageTags.length}`);
ogImageTags.forEach(tag => { html = html.replace(tag, ''); });
replaceOnce('<meta name="twitter:card" content="summary_large_image" />', '<meta name="twitter:card" content="summary" />', 'karta Twittera bez dużego obrazu');
replaceOnce(/[ \t]*"image": "https:\/\/lnwnetrza\.pl\/assets\/og\/[^"]*",\r?\n/, '', 'JSON-LD bez obrazu Open Graph');

fs.writeFileSync(path.join(out, 'index.html'), html, 'utf8');

// Strona 404: na LH.pl ścieżki od "/" (działa pod dowolnie głębokim błędnym adresem);
// GitHub Pages serwuje projekt pod /<repo>/, więc przepisujemy "/" na bazę repozytorium.
// Baza: --base lnwnetrza-preview (nazwa repo; także /lnwnetrza-preview/) albo zmienna PAGES_BASE;
// domyślnie /lnwnetrza/. Sama nazwa jest odporna na konwersję ścieżek w Git Bash na Windows.
const baseArg = process.argv.indexOf('--base');
const baseRaw = (baseArg !== -1 ? process.argv[baseArg + 1] : process.env.PAGES_BASE) || 'lnwnetrza';
const base = `/${String(baseRaw).replace(/^\/+|\/+$/g, '')}/`;
if(!/^\/[a-z0-9._-]+\/$/i.test(base)) throw new Error(`Nieprawidłowa baza ścieżek: "${base}" (oczekiwano np. /lnwnetrza/)`);
if(fs.existsSync(path.join(root, '404.html'))){
  const page = fs.readFileSync(path.join(root, '404.html'), 'utf8')
    .replace(/(\s(?:href|src)=")\/(?!\/)/g, `$1${base}`)
    .replace(/url\(\/(?!\/)/g, `url(${base}`);
  fs.writeFileSync(path.join(out, '404.html'), page, 'utf8');
}
console.log(`✓ Artefakt testowy zbudowany: ${path.relative(root, out)}/ (baza 404: ${base})`);
