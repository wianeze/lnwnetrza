(() => {
  'use strict';

  const MEASUREMENT_ID = 'G-N2LCP9P736';
  const CONSENT_KEY = 'ln_analytics_consent_v1';
  const SUBMISSION_KEY = 'ln_contact_submission_pending';
  const LEAD_KEY = 'ln_generate_lead_pending';
  const CONSENT_GRANTED = 'granted';
  const CONSENT_DENIED = 'denied';
  // Produkcyjny GA4 tylko na domenie produkcyjnej. Lokalnie, na staging/Preview (gdyby analytics.js tam trafił)
  // i w testach gtag.js się nie ładuje — zdarzenia trafiają co najwyżej do lokalnego dataLayer.
  const PRODUCTION_HOSTS = ['lnwnetrza.pl', 'www.lnwnetrza.pl'];
  const isProductionHost = PRODUCTION_HOSTS.includes(window.location.hostname);
  // Parametry adresu przekazywane do GA4: tylko kampanie (UTM). Inne parametry mogą zawierać dane osobowe.
  const ALLOWED_QUERY_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id'];

  let analyticsGranted = false;
  let tagLoadStarted = false;
  let pageViewSent = false;

  const readStorage = (storage, key) => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };

  const writeStorage = (storage, key, value) => {
    try {
      storage.setItem(key, value);
    } catch {
      // Brak storage nie może blokować działania strony ani formularza.
    }
  };

  const removeStorage = (storage, key) => {
    try {
      storage.removeItem(key);
    } catch {
      // Brak storage nie może blokować działania strony ani formularza.
    }
  };

  const removeAnalyticsCookies = () => {
    const cookieNames = document.cookie
      .split(';')
      .map(cookie => cookie.split('=')[0].trim())
      .filter(name => name === '_ga' || name.startsWith('_ga_'));

    if (!cookieNames.length) return;

    const hostname = window.location.hostname;
    const hostParts = hostname.split('.');
    const rootDomain = hostParts.length > 1 ? `.${hostParts.slice(-2).join('.')}` : '';
    const domains = ['', hostname, `.${hostname}`, rootDomain].filter((domain, index, list) => domain !== '' || index === 0).filter((domain, index, list) => list.indexOf(domain) === index);

    cookieNames.forEach(name => {
      domains.forEach(domain => {
        const domainAttribute = domain ? `; domain=${domain}` : '';
        document.cookie = `${name}=; Max-Age=0; path=/${domainAttribute}; SameSite=Lax`;
      });
    });
  };

  const sanitizeUrl = value => {
    try {
      const url = new URL(value, window.location.href);
      const clean = new URLSearchParams();
      url.searchParams.forEach((paramValue, name) => {
        if (ALLOWED_QUERY_PARAMS.includes(name.toLowerCase())) clean.append(name, paramValue);
      });
      const query = clean.toString();
      return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`;
    } catch {
      return '';
    }
  };

  // Bez fragmentu (#) i bez parametrów innych niż UTM.
  const pageLocation = () => sanitizeUrl(window.location.href);

  // Oficjalna blokada wysyłania przez tag Google (sprawdzana przed każdym wysłaniem danych):
  // ustawiana przy braku lub wycofaniu zgody, żeby załadowany już gtag.js nie wysyłał automatycznych zdarzeń.
  const setTagDisabled = disabled => {
    window[`ga-disable-${MEASUREMENT_ID}`] = disabled;
  };

  const eventParameters = extra => ({
    page_location: pageLocation(),
    page_title: document.title,
    ...extra
  });

  const sendEvent = (name, parameters = {}) => {
    if (!analyticsGranted || typeof window.gtag !== 'function') return;
    window.gtag('event', name, eventParameters(parameters));
  };

  const sendPageView = () => {
    if (pageViewSent || !analyticsGranted) return;
    pageViewSent = true;
    sendEvent('page_view');
  };

  const sendPendingLead = () => {
    if (readStorage(sessionStorage, LEAD_KEY) !== '1' || !analyticsGranted) return;
    sendEvent('generate_lead', {
      form_id: 'contactForm',
      lead_source: 'contact_form'
    });
    removeStorage(sessionStorage, LEAD_KEY);
  };

  const updateConsent = granted => {
    analyticsGranted = granted;
    setTagDisabled(!granted);
    window.gtag('consent', 'update', {
      analytics_storage: granted ? 'granted' : 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
  };

  const loadGoogleAnalytics = () => {
    if (tagLoadStarted) {
      updateConsent(true);
      sendPageView();
      sendPendingLead();
      return;
    }

    tagLoadStarted = true;
    updateConsent(true);
    window.gtag('js', new Date());
    window.gtag('config', MEASUREMENT_ID, {
      send_page_view: false,
      page_location: pageLocation(),
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });

    if (!isProductionHost) {
      // Środowisko nieprodukcyjne: bez połączenia z GA4 (zdarzenia zostają w lokalnym dataLayer do testów).
      sendPageView();
      sendPendingLead();
      return;
    }

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`;
    document.head.appendChild(script);

    sendPageView();
    sendPendingLead();
  };

  const cleanFormStatusFromUrl = () => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('form')) return;
    url.searchParams.delete('form');
    const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, document.title, cleanUrl);
  };

  const prepareFormTracking = () => {
    const form = document.querySelector('#contactForm');
    form?.addEventListener('submit', () => {
      writeStorage(sessionStorage, SUBMISSION_KEY, '1');
    });

    const formStatus = new URLSearchParams(window.location.search).get('form');
    const submissionPending = readStorage(sessionStorage, SUBMISSION_KEY) === '1';

    if (formStatus === 'success' && submissionPending) {
      writeStorage(sessionStorage, LEAD_KEY, '1');
    }

    if (formStatus === 'success' || formStatus === 'error' || formStatus === 'fail') {
      removeStorage(sessionStorage, SUBMISSION_KEY);
      cleanFormStatusFromUrl();
    }
  };

  const trackLinkClicks = () => {
    document.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link || !analyticsGranted) return;

      const href = link.getAttribute('href') || '';
      const absoluteUrl = link.href;

      // Przyciski konsultacji: miejsce kliknięcia rozróżnia hero, pasek górny i mobilny przycisk przyklejony.
      const ctaLocation = link.dataset.analyticsCta;
      if (ctaLocation) {
        sendEvent('cta_click', {
          cta_name: link.dataset.analyticsCtaName || 'umow_konsultacje',
          cta_location: ctaLocation,
          link_url: href
        });
        return;
      }

      // Linki zewnętrzne mają nazwane zdarzenia (zamiast automatycznego „click” z pomiaru zaawansowanego GA4),
      // adres bez parametrów (np. identyfikatorów kliknięć) — walidator pilnuje, żeby każdy link zewnętrzny był objęty.
      if (link.classList.contains('press-card')) {
        sendEvent('click_publication', {
          publication_name: (link.getAttribute('aria-label') || link.querySelector('h3')?.textContent || '').split(':')[0].trim(),
          link_domain: link.hostname.replace(/^www\./, ''),
          link_url: sanitizeUrl(absoluteUrl).split('?')[0]
        });
        return;
      }

      if (/^https?:\/\/(?:www\.)?google\.[a-z.]+\/maps\//i.test(absoluteUrl)) {
        sendEvent('click_map', {
          link_location: link.classList.contains('contact__map') ? 'map_image' : 'address'
        });
        return;
      }

      if (href.startsWith('tel:')) {
        sendEvent('click_phone', { link_type: 'phone' });
        return;
      }

      if (href.startsWith('mailto:')) {
        sendEvent('click_email', { link_type: 'email' });
        return;
      }

      if (/^https?:\/\/(?:www\.)?instagram\.com\//i.test(absoluteUrl)) {
        sendEvent('click_instagram', {
          link_url: sanitizeUrl(absoluteUrl),
          link_text: (link.getAttribute('aria-label') || link.textContent || 'Instagram').trim()
        });
        return;
      }

      if (/^https?:\/\/(?:www\.)?facebook\.com\//i.test(absoluteUrl)) {
        sendEvent('click_facebook', {
          link_url: sanitizeUrl(absoluteUrl),
          link_text: (link.getAttribute('aria-label') || link.textContent || 'Facebook').trim()
        });
      }
    });
  };

  // Zdarzenia zgłaszane przez main.js (CustomEvent 'ln:track'). Wysyłane tylko po zgodzie (sendEvent) i tylko z listy:
  // nie wysyłamy form_start/form_submit – formularz mierzy automatyczny pomiar GA4, a konwersję wyłącznie generate_lead.
  // Release 2.0: nowe sekcje/podstrony realizacji dodają nazwy tutaj (np. view_item) z tym samym content_type/content_id.
  const ALLOWED_SITE_EVENTS = new Set(['select_content']);
  const listenSiteEvents = () => {
    document.addEventListener('ln:track', event => {
      const { name, params } = event.detail || {};
      if (!ALLOWED_SITE_EVENTS.has(name) || !params || typeof params !== 'object') return;
      sendEvent(name, params);
    });
  };

  const initConsentBanner = () => {
    const banner = document.querySelector('#cookieConsent');
    const acceptButton = document.querySelector('#cookieAccept');
    const rejectButton = document.querySelector('#cookieReject');
    const settingsButton = document.querySelector('#cookieSettings');
    const storedConsent = readStorage(localStorage, CONSENT_KEY);

    if (!banner || !acceptButton || !rejectButton) return;

    const showBanner = () => {
      banner.hidden = false;
      acceptButton.focus();
    };

    const acceptAnalytics = () => {
      writeStorage(localStorage, CONSENT_KEY, CONSENT_GRANTED);
      banner.hidden = true;
      loadGoogleAnalytics();
    };

    const rejectAnalytics = () => {
      writeStorage(localStorage, CONSENT_KEY, CONSENT_DENIED);
      banner.hidden = true;
      updateConsent(false);
      removeStorage(sessionStorage, LEAD_KEY);
      removeAnalyticsCookies();
    };

    acceptButton.addEventListener('click', acceptAnalytics);
    rejectButton.addEventListener('click', rejectAnalytics);
    settingsButton?.addEventListener('click', showBanner);

    if (storedConsent === CONSENT_GRANTED) {
      loadGoogleAnalytics();
      return;
    }

    if (storedConsent === CONSENT_DENIED) {
      updateConsent(false);
      removeStorage(sessionStorage, LEAD_KEY);
      return;
    }

    showBanner();
  };

  prepareFormTracking();
  trackLinkClicks();
  listenSiteEvents();
  initConsentBanner();
})();
