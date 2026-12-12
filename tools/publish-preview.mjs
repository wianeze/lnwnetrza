#!/usr/bin/env node
// Publikacja środowiska Preview: https://wianeze.github.io/lnwnetrza-preview/
// (osobne repozytorium wianeze/lnwnetrza-preview, GitHub Pages z gałęzi main).
//
// Użycie (z katalogu projektu):
//   node tools/publish-preview.mjs [ref]          – zbuduj i przygotuj commit (bez wypychania), domyślnie ref = release/1.2
//   node tools/publish-preview.mjs [ref] --push   – to samo + push do wianeze/lnwnetrza-preview
//
// Zasady:
//   - budowany jest wyłącznie zatwierdzony commit (git archive <ref>) – niezacommitowane zmiany nigdy nie trafiają do Preview;
//   - artefakt powstaje mechanizmem środowiska testowego (tools/build-test-site.mjs z tego commita):
//     noindex, bez GA4, zablokowany formularz, tylko pliki strony z białej listy;
//   - przed commitem: walidator artefaktu + kontrola plików zabronionych;
//   - repozytorium Preview zawiera tylko gotowe pliki strony; zwykłe commity, bez force push.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREVIEW_REPO = 'https://github.com/wianeze/lnwnetrza-preview.git';
const PREVIEW_URL = 'https://wianeze.github.io/lnwnetrza-preview/';
const PAGES_BASE = 'lnwnetrza-preview'; // baza ścieżek 404.html (build-test-site.mjs --base); starsze buildy ignorują argument
const NOREPLY = '22641716+wianeze@users.noreply.github.com';
const args = process.argv.slice(2);
const push = args.includes('--push');
const ref = args.find(a => !a.startsWith('--')) || 'release/1.2';
const project = path.resolve('.');
const publishDir = path.resolve(process.env.LN_PREVIEW_DIR || path.join(project, '..', 'LNwnetrza-preview-publish'));

const run = (cmd, cmdArgs, opts = {}) => (execFileSync(cmd, cmdArgs, { encoding:'utf8', stdio:['ignore', 'pipe', 'inherit'], ...opts }) ?? '').trim();
const git = (cmdArgs, cwd = project) => run('git', cmdArgs, { cwd });
const fail = msg => { console.error(`✗ ${msg}`); process.exit(1); };

if(!fs.existsSync(path.join(project, 'tools', 'build-test-site.mjs'))) fail('Uruchom skrypt z katalogu projektu LN Wnętrza.');
if(publishDir.startsWith(project + path.sep)) fail('Katalog publikacji Preview nie może leżeć w katalogu projektu.');

// 1. Commit źródłowy
let sha;
try { sha = git(['rev-parse', '--verify', `${ref}^{commit}`]); } catch { fail(`Nie znaleziono gałęzi/commita "${ref}".`); }
const short = sha.slice(0, 7);
const subject = git(['log', '-1', '--format=%s', sha]);
console.log(`• Źródło: ${ref} @ ${short} — ${subject}`);

// 2. Czysta kopia commita i artefakt testowy
const work = fs.mkdtempSync(path.join(os.tmpdir(), `ln-preview-${short}-`));
const tarFile = path.join(work, 'src.tar');
const src = path.join(work, 'src');
fs.mkdirSync(src);
git(['archive', '--format=tar', '-o', tarFile, sha]);
// Na Windows systemowy bsdtar (GNU tar z Git Bash traktuje „C:” jak nazwę hosta).
const systemTar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
run(fs.existsSync(systemTar) ? systemTar : 'tar', ['-xf', tarFile, '-C', src]);
run(process.execPath, ['tools/build-test-site.mjs', '--base', PAGES_BASE], { cwd:src, stdio:['ignore', 'inherit', 'inherit'], env:{ ...process.env, PAGES_BASE } });
run(process.execPath, ['tools/validate-site.mjs', '--artifact', '_site'], { cwd:src, stdio:['ignore', 'inherit', 'inherit'] });
const site = path.join(src, '_site');

// 3. Kontrola plików zabronionych (niezależnie od walidatora)
const listAll = dir => fs.readdirSync(dir, { withFileTypes:true }).flatMap(e => e.isDirectory() ? listAll(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const files = listAll(site).map(f => path.relative(site, f).split(path.sep).join('/'));
const forbidden = files.filter(f => /(^|\/)(send\.php|PROJECT_STATUS\.md|CLAUDE\.md|analytics\.js)$/i.test(f) || /^(docs|tools|\.github)\//.test(f) || /\.(php|md|env|zip|rar|7z|psd|heic|cr2|nef|dng|pdf|docx?)$/i.test(f) || /(^|\/)\.(env|git)/.test(f));
if(forbidden.length) fail(`Artefakt zawiera pliki zabronione:\n  ${forbidden.join('\n  ')}`);
const index = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
if(!/<meta name="robots" content="noindex/.test(index)) fail('Brak noindex w index.html artefaktu.');
if(/googletagmanager|scripts\/analytics\.js/.test(index)) fail('Artefakt zawiera GA4.');
if(/action="send\.php"/.test(index)) fail('Formularz artefaktu nadal wysyła do send.php.');
if(files.includes('404.html')){
  const page404 = fs.readFileSync(path.join(site, '404.html'), 'utf8');
  if(/(?:href|src)="\/lnwnetrza\/|url\(\/lnwnetrza\//.test(page404) || !page404.includes(`/${PAGES_BASE}/`)) fail(`404.html nie używa bazy /${PAGES_BASE}/ (sprawdź --base w build-test-site.mjs).`);
}
console.log(`• Artefakt OK: ${files.length} plików (noindex, bez GA4, formularz zablokowany).`);

// 4. Repozytorium Preview (klon poza projektem)
if(!fs.existsSync(path.join(publishDir, '.git'))){
  console.log(`• Klonuję ${PREVIEW_REPO} do ${publishDir}`);
  run('git', ['clone', '--quiet', PREVIEW_REPO, publishDir], { stdio:['ignore', 'inherit', 'inherit'] });
}
const pgit = cmdArgs => git(cmdArgs, publishDir);
// Sonda bez komunikatów błędów git (np. brak HEAD w pustym repozytorium).
const probe = cmdArgs => { try { return run('git', cmdArgs, { cwd:publishDir, stdio:['ignore', 'pipe', 'pipe'] }); } catch { return null; } };
if(pgit(['status', '--porcelain'])) fail(`Katalog Preview ma niezatwierdzone zmiany: ${publishDir}`);
const hasCommits = probe(['rev-parse', '--verify', 'HEAD']) !== null;
if(hasCommits){
  pgit(['fetch', '--quiet', 'origin']);
  if(pgit(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') fail('Klon Preview nie jest na gałęzi main.');
  const remoteMain = probe(['rev-parse', '--verify', 'origin/main']);
  if(remoteMain) pgit(['merge', '--ff-only', '--quiet', 'origin/main']);
} else {
  pgit(['symbolic-ref', 'HEAD', 'refs/heads/main']);
}
pgit(['config', 'user.name', 'wianeze']);
pgit(['config', 'user.email', NOREPLY]);
pgit(['config', 'core.autocrlf', 'false']); // pliki 1:1 jak w artefakcie (BOM, CRLF/LF)

// 5. Podmiana zawartości na nowy artefakt
for(const entry of fs.readdirSync(publishDir)) if(entry !== '.git') fs.rmSync(path.join(publishDir, entry), { recursive:true, force:true });
fs.cpSync(site, publishDir, { recursive:true });
fs.writeFileSync(path.join(publishDir, '.nojekyll'), '');
fs.writeFileSync(path.join(publishDir, 'README.md'), `# LN Wnętrza — Preview\n\nŚrodowisko podglądowe (noindex, bez GA4, formularz zablokowany): ${PREVIEW_URL}\n\nZawiera wyłącznie zbudowane pliki strony. Źródło: commit \`${short}\` (${ref}). Nie edytuj ręcznie — publikacja przez \`tools/publish-preview.mjs\`.\n`);
pgit(['add', '-A']);
if(!pgit(['status', '--porcelain'])){
  console.log('• Brak zmian względem obecnego Preview — nic do opublikowania.');
} else {
  pgit(['commit', '--quiet', '-m', `Preview: ${ref} @ ${short}`, '-m', subject]);
  console.log(`• Commit w repozytorium Preview: ${pgit(['log', '-1', '--format=%h %s'])}`);
  console.log(pgit(['show', '--stat', '--format=', 'HEAD']).split('\n').slice(-1)[0]);
}
fs.rmSync(work, { recursive:true, force:true });

// 6. Push (tylko na wyraźne żądanie)
const ahead = probe(['rev-parse', '--verify', 'origin/main']) ? pgit(['rev-list', '--count', 'origin/main..main']) : (probe(['rev-parse', '--verify', 'HEAD']) ? 'pierwsza publikacja' : '0');
if(!push){
  console.log(`• Bez wypychania (commity do wysłania: ${ahead}). Aby opublikować: node tools/publish-preview.mjs ${ref} --push`);
  process.exit(0);
}
if(ahead === '0'){ console.log('• Preview jest aktualne.'); process.exit(0); }
run('git', ['push', 'origin', 'main'], { cwd:publishDir, stdio:['ignore', 'inherit', 'inherit'] });
console.log(`✓ Opublikowano. GitHub Pages odświeży ${PREVIEW_URL} w ciągu ok. 1–2 minut.`);
