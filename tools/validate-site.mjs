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
});

const mainJs = fs.readFileSync(path.join(root, 'scripts/main.js'), 'utf8');
for(const match of mainJs.matchAll(/['"`](assets\/[^'"`$]+)['"`]/g)) addRef(match[1], 'main.js');

for(const [ref, sources] of refs){
  if(!existsExact(ref)) fail(`Brak pliku "${ref}" (odwołanie w: ${[...sources].join(', ')})`);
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
