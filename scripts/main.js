const site = window.LN_SITE || {};
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
// Zdarzenia dla analityki: main.js nie zależy od GA4 – analytics.js wysyła je tylko po zgodzie i tylko z listy dozwolonych.
const track = (name, params = {}) => document.dispatchEvent(new CustomEvent('ln:track', { detail:{ name, params } }));

function setScrollProgress(){
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const value = max > 0 ? (window.scrollY / max) * 100 : 0;
  document.documentElement.style.setProperty('--scroll', value.toFixed(2));
}
window.addEventListener('scroll', setScrollProgress, { passive:true });
setScrollProgress();

const navToggle = $('#navToggle');
const navToggleMobile = $('#navToggleMobile');
function setNav(open){
  document.body.classList.toggle('nav-open', open);
  navToggle?.setAttribute('aria-expanded', String(open));
  navToggleMobile?.setAttribute('aria-expanded', String(open));
  navToggleMobile?.setAttribute('aria-label', open ? 'Zamknij menu' : 'Otwórz menu');
}
function toggleNav(){ setNav(!document.body.classList.contains('nav-open')); }
navToggle?.addEventListener('click', toggleNav);
navToggleMobile?.addEventListener('click', toggleNav);
$$('a[href^="#"]').forEach(link => link.addEventListener('click', () => setNav(false)));

document.addEventListener('click', e => {
  if(document.body.classList.contains('nav-open') && !e.target.closest('.rail') && !e.target.closest('.topbar__menu')) setNav(false);
});

document.addEventListener('keydown', e => {
  if(e.key === 'Escape') setNav(false);
});

// Bez IntersectionObserver treść pokazuje się od razu (nigdy nie zostaje niewidoczna).
const observer = !('IntersectionObserver' in window) ? { observe: el => el.classList.add('is-visible'), unobserve(){} } : new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if(entry.isIntersecting){
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    }
  });
}, { threshold:.12, rootMargin:'0px 0px -6% 0px' });
$$('.reveal').forEach(el => observer.observe(el));

const poster = $('#heroPoster');
if(site.hero?.poster) poster.src = site.hero.poster;
const video = $('#heroVideo');
if(video && site.hero?.video){
  video.src = site.hero.video;
  video.poster = site.hero.poster || '';
  video.addEventListener('canplay', () => {
    $('.hero__media')?.classList.add('video-ready');
    video.play().catch(() => {});
  }, { once:true });
  video.addEventListener('error', () => $('.hero__media')?.classList.remove('video-ready'));
} else {
  video?.remove();
}

function projectMeta(project){
  return [
    project.area ? `<span style="text-transform:none;">${project.area}</span>` : '',
    project.location,
    project.year
  ].filter(Boolean).join(' · ');
}

function projectImageAlt(project){
  return [`Realizacja ${project.title}`, project.location].filter(Boolean).join(', ');
}

function renderProjects(){
  const grid = $('#projectsGrid');
  if(!grid) return;
  grid.innerHTML = (site.projects || []).map(project => `
    <button class="project-card reveal" data-project="${project.slug}" aria-label="Otwórz realizację ${project.title}">
      <img src="${project.cover}" alt="${projectImageAlt(project)}" loading="lazy">
      <span class="project-card__open">Otwórz galerię</span>
      <span class="project-card__content">
        <h3>${project.title}</h3>
        <p>${projectMeta(project)}</p>
      </span>
    </button>
  `).join('');
  $$('.project-card').forEach(card => {
    observer.observe(card);
    card.addEventListener('click', () => openProject(card.dataset.project));
  });
}

function renderServices(){
  const wrap = $('#servicesGrid');
  if(!wrap) return;
  const previewImages = [
    'assets/NOWE ASSETY/KONSULTACJE.webp',
    'assets/NOWE ASSETY/INWENTARYZACJA k.webp',
    'assets/NOWE ASSETY/PROJEKT.webp',
    'assets/NOWE ASSETY/nadzor.webp',
    'assets/NOWE ASSETY/HOME STAGING.webp'
  ];
  wrap.innerHTML = (site.services || []).map((item, index) => `
    <article class="service-row reveal" tabindex="0" aria-expanded="false">
      <div class="service-row__mark"><span>Usługa</span><b>${item[0]}</b></div>
      <div>
        <h3>${item[1]}</h3>
        <p>${item[2]}</p>
      </div>
      <aside class="service-row__preview" aria-hidden="true">
        <button class="service-row__previewClose" type="button" aria-label="Zamknij podgląd usługi">×</button>
        <img data-src="${previewImages[index % previewImages.length]}" alt="" decoding="async">
        <div class="service-row__previewCopy">
          <span>Usługa ${item[0]}</span>
          <strong>${item[1]}</strong>
          <p>${item[2]}</p>
        </div>
      </aside>
    </article>
  `).join('');
  const rows = $$('.service-row', wrap);
  let activePreview = null;
  let activePreviewParent = null;
  let activePreviewNextSibling = null;
  const root = document.documentElement;
  // Duże zdjęcia podglądów ładują się dopiero przy zamiarze otwarcia (najechanie, dotyk, fokus, klik),
  // a na desktopie z myszką – gdy lista usług zbliża się do ekranu, żeby podgląd na hover był od razu gotowy.
  const previewImgs = rows.map(row => row.querySelector('.service-row__preview img'));
  const loadPreviewImage = row => {
    const img = previewImgs[rows.indexOf(row)];
    if(!img || img.getAttribute('src') || !img.dataset.src) return;
    img.addEventListener('load', () => img.classList.add('is-loaded'), { once:true });
    img.src = img.dataset.src;
  };
  if(window.matchMedia('(min-width:1181px) and (hover:hover)').matches){
    const previewPrefetch = new IntersectionObserver(entries => {
      if(!entries.some(entry => entry.isIntersecting)) return;
      previewPrefetch.disconnect();
      rows.forEach(loadPreviewImage);
    }, { rootMargin:'400px 0px' });
    previewPrefetch.observe(wrap);
  }

  const restoreActivePreview = () => {
    if(activePreview && activePreviewParent){
      activePreviewParent.insertBefore(activePreview, activePreviewNextSibling);
      activePreview.classList.remove('is-floating');
    }
    activePreview = null;
    activePreviewParent = null;
    activePreviewNextSibling = null;
    root.style.removeProperty('--scrollbar-compensation');
  };

  const closePreviews = () => {
    rows.forEach(row => {
      row.classList.remove('is-preview-open');
      row.setAttribute('aria-expanded', 'false');
      row.querySelector('.service-row__preview')?.setAttribute('aria-hidden', 'true');
    });
    activePreview?.setAttribute('aria-hidden', 'true');
    restoreActivePreview();
    document.body.classList.remove('service-preview-open');
  };
  // Świadome zainteresowanie usługą: otwarcie podglądu dotykiem/klawiaturą lub klik na desktopie (samo najechanie się nie liczy); raz na usługę.
  const trackedServices = new Set();
  const trackService = (row, interaction) => {
    const index = rows.indexOf(row);
    const item = (site.services || [])[index];
    if(!item || trackedServices.has(index)) return;
    trackedServices.add(index);
    track('select_content', { content_type:'service', content_id:`service_${index + 1}`, content_name:item[1], interaction });
  };
  const openPreview = (row, interaction = 'click') => {
    if(!window.matchMedia('(max-width:1180px)').matches){ trackService(row, interaction); return; }
    const willOpen = !row.classList.contains('is-preview-open');
    closePreviews();
    if(!willOpen) return;
    trackService(row, interaction);
    loadPreviewImage(row);
    row.classList.add('is-preview-open');
    row.setAttribute('aria-expanded', 'true');
    const preview = row.querySelector('.service-row__preview');
    preview?.setAttribute('aria-hidden', 'false');
    if(preview){
      activePreview = preview;
      activePreviewParent = preview.parentElement;
      activePreviewNextSibling = preview.nextSibling;
      preview.classList.add('is-floating');
      document.body.appendChild(preview);
      const scrollbarCompensation = Math.max(0, window.innerWidth - root.clientWidth);
      root.style.setProperty('--scrollbar-compensation', `${scrollbarCompensation}px`);
    }
    document.body.classList.add('service-preview-open');
  };
  rows.forEach(row => {
    observer.observe(row);
    ['pointerenter', 'pointerdown', 'focus'].forEach(type => row.addEventListener(type, () => loadPreviewImage(row), { passive:true }));
    row.addEventListener('click', event => {
      if(event.target.closest('.service-row__previewClose')) return;
      openPreview(row, event.pointerType === 'touch' ? 'tap' : 'click');
    });
    row.addEventListener('keydown', event => {
      if(event.key === 'Enter' || event.key === ' '){
        event.preventDefault();
        openPreview(row, 'keyboard');
      }
    });
    row.querySelector('.service-row__previewClose')?.addEventListener('click', event => {
      event.stopPropagation();
      closePreviews();
    });
  });
  document.addEventListener('click', event => {
    if(
      document.body.classList.contains('service-preview-open') &&
      !event.target.closest('.service-row') &&
      !event.target.closest('.service-row__preview')
    ) closePreviews();
  });
}

function renderAbout(){
  const about = $('#aboutBody');
  if(!about) return;
  about.innerHTML = (site.about || []).map(p => `<p>${p}</p>`).join('');
}

let currentProject = null;
let galleryReturnFocus = null;
let currentIndex = 0;
function openProject(slug){
  const project = (site.projects || []).find(p => p.slug === slug);
  if(!project) return;
  // Zainteresowanie realizacją = otwarcie galerii (przesunięcia zdjęć nie są mierzone). Konwersja to wyłącznie generate_lead.
  track('select_content', { content_type:'project', content_id:project.slug, content_name:project.title, interaction:'open' });
  currentProject = project;
  currentIndex = 0;
  $('#modalTitle').textContent = project.title;
  $('#modalMeta').innerHTML = projectMeta(project);
  $('#modalDesc').textContent = project.description || '';
  const thumbs = $('#galleryThumbs');
  thumbs.innerHTML = project.images.map((src, i) => `
    <button type="button" data-index="${i}" aria-label="Pokaż zdjęcie ${i + 1}"><img src="${galleryThumbSrc(src)}" data-full="${src}" alt="" loading="lazy" decoding="async"></button>
  `).join('');
  $$('#galleryThumbs img').forEach(thumb => thumb.addEventListener('error', () => { if(thumb.src !== thumb.dataset.full) thumb.src = thumb.dataset.full; }, { once:true }));
  $$('#galleryThumbs button').forEach(btn => btn.addEventListener('click', () => showImage(Number(btn.dataset.index))));
  if(!$('#projectModal').classList.contains('is-open')) galleryReturnFocus = document.activeElement;
  $('#projectModal').classList.add('is-open');
  $('#projectModal').setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  document.body.classList.add('gallery-open');
  showImage(0);
  setTimeout(() => $('.project-modal__close')?.focus({ preventScroll:true }), 40);
}
// Lekkie miniatury paska galerii (assets/projects/<slug>/thumbs/); pełne zdjęcie ładuje się dopiero przy wyświetleniu.
function galleryThumbSrc(src){
  return src.replace(/\/([^/]+)$/, '/thumbs/$1');
}

function preloadGalleryImage(index){
  const images = currentProject?.images || [];
  if(images.length < 2) return;
  const next = new Image();
  next.decoding = 'async';
  next.src = images[(index + images.length) % images.length];
}

function galleryImageAlt(index, total){
  return `${currentProject?.title || 'Realizacja'} – zdjęcie ${index + 1} z ${total}`;
}

function showImage(index){
  if(!currentProject) return;
  const images = currentProject.images || [];
  if(!images.length) return;
  const nextIndex = (index + images.length) % images.length;
  const direction = nextIndex >= currentIndex ? 'next' : 'prev';
  const img = $('#galleryImage');
  if(!img.src || img.src.endsWith('/')){
    currentIndex = nextIndex;
    img.src = images[currentIndex];
    img.alt = galleryImageAlt(currentIndex, images.length);
  } else {
    img.classList.remove('is-animating-next','is-animating-prev');
    void img.offsetWidth;
    img.classList.add(direction === 'next' ? 'is-animating-next' : 'is-animating-prev');
    setTimeout(() => {
      currentIndex = nextIndex;
      img.src = images[currentIndex];
      img.alt = galleryImageAlt(currentIndex, images.length);
    }, 110);
    setTimeout(() => {
      img.classList.remove('is-animating-next','is-animating-prev');
    }, 420);
  }
  $$('#galleryThumbs button').forEach((btn, i) => { btn.classList.toggle('is-active', i === nextIndex); if(i === nextIndex) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current'); });
  preloadGalleryImage(nextIndex + 1);
}
function closeProject(){
  if(!$('#projectModal')?.classList.contains('is-open')) return;
  $('#projectModal').classList.remove('is-open');
  $('#projectModal').setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  document.body.classList.remove('gallery-open');
  if(galleryReturnFocus && document.contains(galleryReturnFocus)) galleryReturnFocus.focus({ preventScroll:true });
  galleryReturnFocus = null;
}
$('#galleryPrev')?.addEventListener('click', () => showImage(currentIndex - 1));
$('#galleryNext')?.addEventListener('click', () => showImage(currentIndex + 1));
$$('[data-close]').forEach(el => el.addEventListener('click', closeProject));
document.addEventListener('keydown', e => {
  if(e.key === 'Escape') closeProject();
  if($('#projectModal')?.classList.contains('is-open') && e.key === 'ArrowRight') showImage(currentIndex + 1);
  if($('#projectModal')?.classList.contains('is-open') && e.key === 'ArrowLeft') showImage(currentIndex - 1);
  if($('#projectModal')?.classList.contains('is-open') && e.key === 'Tab'){
    const panel = $('.project-modal__panel');
    const focusable = $$('button, [href], [tabindex]:not([tabindex="-1"])', panel).filter(el => el.getClientRects().length);
    if(!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if(!panel.contains(document.activeElement)){ e.preventDefault(); first.focus(); }
    else if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
  }
});
// Gest przesunięcia zdjęcia w galerii (ekrany dotykowe).
let galleryTouch = null;
$('.gallery')?.addEventListener('touchstart', e => { galleryTouch = e.touches.length === 1 ? { x:e.touches[0].clientX, y:e.touches[0].clientY } : null; }, { passive:true });
$('.gallery')?.addEventListener('touchend', e => {
  if(!galleryTouch) return;
  const dx = e.changedTouches[0].clientX - galleryTouch.x, dy = e.changedTouches[0].clientY - galleryTouch.y;
  galleryTouch = null;
  if(Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) showImage(currentIndex + (dx < 0 ? 1 : -1));
}, { passive:true });

renderProjects();
renderServices();
renderAbout();

const formNote = $('#formNote');
const formStatus = new URLSearchParams(window.location.search).get('form');

if (formNote && formStatus) {
  const formMessages = {
    success: 'Dziękujemy. Wiadomość została wysłana.',
    error: 'Uzupełnij wymagane pola i spróbuj ponownie.',
    fail: 'Nie udało się wysłać wiadomości. Spróbuj ponownie lub napisz bezpośrednio na adres e-mail.'
  };

  const message = formMessages[formStatus];
  if (message) {
    formNote.textContent = message;
    formNote.classList.add(formStatus === 'success' ? 'form-note--success' : 'form-note--error');
  }
}

// Karuzela realizacji na stronie głównej. Galeria po kliknięciu pozostaje bez zmian.
const projectsGrid = document.querySelector('#projectsGrid');
const projectsNext = document.querySelector('#projectsNext');
const projectsPrev = document.querySelector('#projectsPrev');
const scrollMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
function projectStep(){
  const card = projectsGrid?.querySelector('.project-card');
  return card ? card.getBoundingClientRect().width + 1 : (projectsGrid?.clientWidth || 0) * .9;
}
function updateProjectArrows(){
  if(!projectsGrid || !projectsPrev || !projectsNext) return;
  const atStart = projectsGrid.scrollLeft <= 12;
  const atEnd = projectsGrid.scrollLeft + projectsGrid.clientWidth >= projectsGrid.scrollWidth - 12;
  projectsPrev.classList.toggle('is-visible', !atStart);
  projectsNext.style.opacity = atEnd ? '.42' : '1';
}
projectsNext?.addEventListener('click', () => {
  if(!projectsGrid) return;
  const nearEnd = projectsGrid.scrollLeft + projectsGrid.clientWidth >= projectsGrid.scrollWidth - 12;
  projectsGrid.scrollTo({ left: nearEnd ? projectsGrid.scrollWidth : projectsGrid.scrollLeft + projectStep(), behavior: scrollMotion() });
});
projectsPrev?.addEventListener('click', () => {
  if(!projectsGrid) return;
  projectsGrid.scrollTo({ left: Math.max(0, projectsGrid.scrollLeft - projectStep()), behavior: scrollMotion() });
});
projectsGrid?.addEventListener('scroll', updateProjectArrows, { passive:true });
window.addEventListener('resize', updateProjectArrows);
setTimeout(updateProjectArrows, 120);

// Mobilny skrót „Umów konsultację” (≤760 px): widoczny tylko przy przewijaniu w górę, poza hero i sekcją Kontakt;
// ukryty przy otwartym menu, galerii, podglądzie usługi, banerze cookies i podczas wpisywania w formularzu.
(() => {
  const cta = $('.mobile-cta');
  const hero = $('#start');
  const contact = $('#kontakt');
  if(!cta || !hero || !contact || !('IntersectionObserver' in window)) return;
  const mobile = window.matchMedia('(max-width:760px)');
  let heroVisible = true, contactVisible = false, scrollingDown = false, lastY = window.scrollY;
  const update = () => {
    const banner = $('#cookieConsent');
    const typing = !!document.activeElement?.closest?.('input, select, textarea');
    const blocked = !mobile.matches || heroVisible || contactVisible || scrollingDown || typing ||
      document.body.classList.contains('nav-open') || document.body.classList.contains('service-preview-open') ||
      document.body.classList.contains('gallery-open') || (banner && !banner.hidden);
    cta.classList.toggle('is-visible', !blocked);
  };
  new IntersectionObserver(([entry]) => { heroVisible = entry.isIntersecting; update(); }, { rootMargin:'0px 0px -40% 0px' }).observe(hero);
  new IntersectionObserver(([entry]) => { contactVisible = entry.isIntersecting; update(); }).observe(contact);
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    if(Math.abs(y - lastY) < 8) return;
    scrollingDown = y > lastY; lastY = y; update();
  }, { passive:true });
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => setTimeout(update, 60));
  mobile.addEventListener?.('change', update);
  const watch = new MutationObserver(update);
  watch.observe(document.body, { attributes:true, attributeFilter:['class'] });
  if($('#cookieConsent')) watch.observe($('#cookieConsent'), { attributes:true, attributeFilter:['hidden'] });
  update();
})();
