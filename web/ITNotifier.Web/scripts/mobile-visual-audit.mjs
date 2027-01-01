import { chromium, webkit } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const targetUrl = process.env.PWA_URL ?? 'https://degsterin.github.io/IT-Notifier/';
const outputDir = resolve(process.env.AUDIT_OUTPUT_DIR ?? 'artifacts/pwa-mobile-audit');
await mkdir(outputDir, { recursive: true });

const profiles = [
  {
    id: 'iphone-13-webkit',
    engine: webkit,
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  {
    id: 'iphone-se-webkit',
    engine: webkit,
    colorScheme: 'dark',
    viewport: { width: 375, height: 667 },
    screen: { width: 375, height: 667 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  {
    id: 'pixel-7-chromium',
    engine: chromium,
    colorScheme: 'dark',
    viewport: { width: 412, height: 915 },
    screen: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  {
    id: 'compact-320-chromium',
    engine: chromium,
    viewport: { width: 320, height: 640 },
    screen: { width: 320, height: 640 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  {
    id: 'desktop-1440-chromium',
    engine: chromium,
    viewport: { width: 1440, height: 1000 },
    screen: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  },
];

const failures = [];
const cases = [];

async function inspectPage(page) {
  return page.evaluate(async () => {
    const read = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        fontSize: Number.parseFloat(style.fontSize),
        lineHeight: style.lineHeight,
        display: style.display,
        minHeight: Number.parseFloat(style.minHeight) || 0,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };

    const toolbar = document.querySelector('.application-toolbar');
    const toolbarCard = toolbar?.querySelector('.toolbar-inner');
    const toolbarBounds = toolbarCard?.getBoundingClientRect();
    const cardStyle = toolbarCard && getComputedStyle(toolbarCard);
    const controls = toolbarCard?.querySelectorAll('.menu-toggle, .toolbar-icon-button');
    const menuToggle = document.querySelector('.menu-toggle');
    const main = document.querySelector('.main-content');
    const nav = document.querySelector('.navigation');
    const metrics = document.querySelector('.metrics-grid');
    const metricsBounds = metrics?.getBoundingClientRect();
    const environmentCards = [...document.querySelectorAll('.environment-card')].map(card => {
      const ubuntuImage = card.querySelector('.platform-symbol.ubuntu-symbol img');
      const ubuntuSurface = ubuntuImage?.closest('.platform-symbol');
      const imageRect = ubuntuImage?.getBoundingClientRect();
      const surfaceRect = ubuntuSurface?.getBoundingClientRect();
      const detail = ubuntuImage?.closest('.platform-detail');
      const label = ubuntuSurface?.nextElementSibling;
      const labelRect = label?.getBoundingClientRect();
      const detailRect = detail?.getBoundingClientRect();
      const ubuntuImageContained = Boolean(imageRect && surfaceRect &&
        imageRect.left >= surfaceRect.left - 1 &&
        imageRect.top >= surfaceRect.top - 1 &&
        imageRect.right <= surfaceRect.right + 1 &&
        imageRect.bottom <= surfaceRect.bottom + 1);
      const imageStyle = ubuntuImage ? getComputedStyle(ubuntuImage) : null;
      const surfaceStyle = ubuntuSurface ? getComputedStyle(ubuntuSurface) : null;
      const probePoints = imageRect ? [
        [imageRect.left + imageRect.width * 0.15, imageRect.top + imageRect.height * 0.2],
        [imageRect.left + imageRect.width * 0.85, imageRect.top + imageRect.height * 0.2],
        [imageRect.left + imageRect.width * 0.15, imageRect.top + imageRect.height * 0.8],
        [imageRect.left + imageRect.width * 0.85, imageRect.top + imageRect.height * 0.8],
      ].map(([x, y]) => {
        const element = document.elementFromPoint(x, y);
        return element ? {
          tag: element.tagName.toLowerCase(),
          className: typeof element.className === 'string' ? element.className : '',
        } : null;
      }) : [];
      let sourceArtworkBounds = null;
      let sourceArtworkError = null;
      if (ubuntuImage?.complete && ubuntuImage.naturalWidth > 0) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 64;
          canvas.height = 64;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context?.drawImage(ubuntuImage, 0, 0, 64, 64);
          const pixels = context?.getImageData(0, 0, 64, 64).data;
          if (pixels) {
            let minX = 64, minY = 64, maxX = -1, maxY = -1;
            for (let y = 0; y < 64; y += 1) {
              for (let x = 0; x < 64; x += 1) {
                if (pixels[(y * 64 + x) * 4 + 3] > 16) {
                  minX = Math.min(minX, x);
                  minY = Math.min(minY, y);
                  maxX = Math.max(maxX, x);
                  maxY = Math.max(maxY, y);
                }
              }
            }
            sourceArtworkBounds = maxX >= 0 ? { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 } : null;
          }
        } catch (error) {
          sourceArtworkError = error instanceof Error ? error.message : String(error);
        }
      }
      return {
        id: card.getAttribute('data-environment-id'),
        services: [...card.querySelectorAll('.service-status-row')].map(row => ({
          id: row.getAttribute('data-service-id'),
          name: row.querySelector('span:first-child')?.textContent?.trim() ?? '',
          hasObservation: row.dataset.coverage === 'DIRECT' && row.dataset.freshness === 'CURRENT',
          compact: row.children.length === 2 && !row.querySelector('time, small'),
          status: row.querySelector('.status-badge')?.lastChild?.textContent?.trim() ?? '',
        })),
        ubuntuIcon: ubuntuImage?.getAttribute('src') ?? null,
        ubuntuIconLoaded: ubuntuImage ? ubuntuImage.complete && ubuntuImage.naturalWidth > 0 : false,
        ubuntuImageWidth: imageRect ? Math.round(imageRect.width) : 0,
        ubuntuImageHeight: imageRect ? Math.round(imageRect.height) : 0,
        ubuntuSurfaceWidth: surfaceRect ? Math.round(surfaceRect.width) : 0,
        ubuntuSurfaceHeight: surfaceRect ? Math.round(surfaceRect.height) : 0,
        ubuntuImageContained,
        ubuntuImageRect: imageRect ? {
          x: Math.round(imageRect.x * 100) / 100,
          y: Math.round(imageRect.y * 100) / 100,
          width: Math.round(imageRect.width * 100) / 100,
          height: Math.round(imageRect.height * 100) / 100,
        } : null,
        ubuntuSurfaceRect: surfaceRect ? {
          x: Math.round(surfaceRect.x * 100) / 100,
          y: Math.round(surfaceRect.y * 100) / 100,
          width: Math.round(surfaceRect.width * 100) / 100,
          height: Math.round(surfaceRect.height * 100) / 100,
          overflow: surfaceStyle?.overflow ?? null,
          clipPath: surfaceStyle?.clipPath ?? null,
          transform: surfaceStyle?.transform ?? null,
        } : null,
        ubuntuLabelRect: labelRect ? {
          x: Math.round(labelRect.x * 100) / 100,
          y: Math.round(labelRect.y * 100) / 100,
          width: Math.round(labelRect.width * 100) / 100,
          height: Math.round(labelRect.height * 100) / 100,
        } : null,
        ubuntuDetailRect: detailRect ? {
          x: Math.round(detailRect.x * 100) / 100,
          y: Math.round(detailRect.y * 100) / 100,
          width: Math.round(detailRect.width * 100) / 100,
          height: Math.round(detailRect.height * 100) / 100,
        } : null,
        ubuntuImageStyle: imageStyle ? {
          display: imageStyle.display,
          width: imageStyle.width,
          height: imageStyle.height,
          objectFit: imageStyle.objectFit,
          objectPosition: imageStyle.objectPosition,
          clipPath: imageStyle.clipPath,
          transform: imageStyle.transform,
          opacity: imageStyle.opacity,
          position: imageStyle.position,
          zIndex: imageStyle.zIndex,
        } : null,
        ubuntuImageProbePoints: probePoints,
        ubuntuSourceArtworkBounds: sourceArtworkBounds,
        ubuntuSourceArtworkError: sourceArtworkError,
        ubuntuSurfaceBackground: ubuntuSurface ? getComputedStyle(ubuntuSurface).backgroundColor : null,
      };
    });
    const viewportMeta = document.querySelector('meta[name="viewport"]')?.content ?? null;
    const viewportWidth = document.documentElement.clientWidth;
    const stylesheetUrls = [...document.styleSheets].map((sheet) => sheet.href).filter(Boolean);

    const elementSummary = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const classes = typeof element.className === 'string' ? element.className.trim().replace(/\s+/g, '.') : '';
      return {
        element: element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (classes ? '.' + classes : ''),
        left: Math.round(rect.left * 100) / 100,
        right: Math.round(rect.right * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
        minWidth: style.minWidth,
        maxWidth: style.maxWidth,
        widthStyle: style.width,
        display: style.display,
        position: style.position,
        overflowX: style.overflowX,
        whiteSpace: style.whiteSpace,
        gridTemplateColumns: style.gridTemplateColumns,
        flex: style.flex,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      };
    };

    const wideElements = [...document.querySelectorAll('body *')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return style.display !== 'none' && rect.width > 0 &&
          (rect.width > viewportWidth + 2 || rect.right > viewportWidth + 2);
      })
      .map(elementSummary)
      .sort((a, b) => Math.max(b.width, b.right) - Math.max(a.width, a.right))
      .slice(0, 35);

    const keyElements = [
      'html', 'body', '#root', '.application-shell', '.application-toolbar',
      '.toolbar-inner', '.navigation', '.main-content', '.overview-page',
      '.metrics-grid', '.environment-grid', '.activity-grid', '.application-footer',
    ].map((selector) => {
      const element = document.querySelector(selector);
      return element ? { selector, ...elementSummary(element) } : { selector, missing: true };
    });

    const appleTouchIconLink = document.querySelector('link[rel="apple-touch-icon"]');
    const manifestLink = document.querySelector('link[rel="manifest"]');
    const loadImageMetadata = (url) => new Promise((resolve) => {
      if (!url) {
        resolve({ loaded: false, width: 0, height: 0 });
        return;
      }
      const image = new Image();
      image.crossOrigin = 'anonymous';
      const failed = () => resolve({ loaded: false, width: 0, height: 0 });
      const timer = setTimeout(failed, 10000);
      image.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          context?.drawImage(image, 0, 0);
          const pixels = context?.getImageData(0, 0, canvas.width, canvas.height).data;
          let opaque = Boolean(pixels);
          let foregroundRadius = 0;
          if (pixels) {
            for (let index = 3; index < pixels.length; index += 4) {
              // Pulse uses a dark navy field and a white and cyan foreground.
              if (pixels[index - 2] > 48) {
                const x = (index - 3) / 4;
                const dx = x % canvas.width + 0.5 - canvas.width / 2;
                const dy = Math.floor(x / canvas.width) + 0.5 - canvas.height / 2;
                foregroundRadius = Math.max(foregroundRadius, Math.hypot(dx, dy));
              }
              if (pixels[index] !== 255) {
                opaque = false;
                break;
              }
            }
          }
          resolve({
            loaded: true,
            width: image.naturalWidth,
            height: image.naturalHeight,
            opaque,
            foregroundRadius,
          });
        } catch {
          failed();
        }
      };
      image.onerror = () => {
        clearTimeout(timer);
        failed();
      };
      image.src = url;
    });

    const appleTouchIconUrl = appleTouchIconLink?.href ?? null;
    const appleTouchIconMetadata = await loadImageMetadata(appleTouchIconUrl);
    const pwaIconMetadata = {
      appleTouchIconHref: appleTouchIconUrl,
      appleTouchIcon: appleTouchIconMetadata,
      manifestHref: manifestLink?.href ?? null,
      manifestStatus: 0,
      manifestIcons: [],
    };

    if (pwaIconMetadata.manifestHref) {
      try {
        const manifestResponse = await fetch(pwaIconMetadata.manifestHref, { cache: 'no-store' });
        pwaIconMetadata.manifestStatus = manifestResponse.status;
        if (manifestResponse.ok) {
          const manifest = await manifestResponse.json();
          pwaIconMetadata.manifestIcons = await Promise.all(
            (manifest.icons ?? []).filter(icon => icon.type === 'image/png').map(async icon => ({
              ...icon,
              ...await loadImageMetadata(new URL(icon.src, pwaIconMetadata.manifestHref).href),
            })),
          );
        }
      } catch {
        pwaIconMetadata.manifestStatus = 0;
      }
    }

    return {
      layout: document.querySelector('.application-shell')?.dataset.layout,
      pwaIcons: pwaIconMetadata,
      brandIcon: document.querySelector('.toolbar-brand img')?.currentSrc,
      title: document.title,
      apiState: document.querySelector('.api-liveness')?.dataset.state,
      pageHeading: document.querySelector('.page-heading h1')?.textContent?.trim() ?? null,
      viewport: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        clientWidth: viewportWidth,
        visualViewportWidth: window.visualViewport?.width ?? null,
        visualViewportScale: window.visualViewport?.scale ?? null,
        screenWidth: window.screen.width,
        screenHeight: window.screen.height,
        devicePixelRatio: window.devicePixelRatio,
        matches820: window.matchMedia('(max-width: 820px)').matches,
        matches520: window.matchMedia('(max-width: 520px)').matches,
        matches360: window.matchMedia('(max-width: 360px)').matches,
        meta: viewportMeta,
      },
      document: {
        clientWidth: viewportWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        horizontalOverflow: document.documentElement.scrollWidth > viewportWidth + 1,
      },
      keyElements,
      wideElements,
      menuToggle: menuToggle ? {
        ...elementSummary(menuToggle),
        expanded: menuToggle.getAttribute('aria-expanded'),
        label: menuToggle.getAttribute('aria-label'),
      } : null,
      mainPosition: main ? {
        left: Math.round(main.getBoundingClientRect().left),
        top: Math.round(main.getBoundingClientRect().top),
        width: Math.round(main.getBoundingClientRect().width),
      } : null,
      toolbar: toolbar ? {
        cardVisible: cardStyle && cardStyle.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          parseFloat(cardStyle.borderTopWidth) > 0 && parseFloat(cardStyle.borderRadius) > 0,
        aligned: !metricsBounds || (toolbarBounds &&
          Math.abs(toolbarBounds.left - metricsBounds.left) < 1 &&
          Math.abs(toolbarBounds.right - metricsBounds.right) < 1),
        outlinedControls: controls?.length === 3 && [...controls].every(button => {
          const box = button.getBoundingClientRect();
          return !box.width || (box.width >= 44 && box.height >= 44 &&
            box.left > toolbarBounds.left && box.right < toolbarBounds.right &&
            parseFloat(getComputedStyle(button).borderTopWidth) > 0);
        }),
        background: getComputedStyle(toolbar).backgroundColor,
        pageBackground: getComputedStyle(document.documentElement).backgroundColor,
        canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim(),
        themeColour: document.querySelector('meta[name="theme-color"]')?.content,
        display: getComputedStyle(toolbar).display,
        flexDirection: getComputedStyle(toolbar).flexDirection,
        gridTemplateColumns: getComputedStyle(toolbar).gridTemplateColumns,
        width: Math.round(toolbar.getBoundingClientRect().width),
      } : null,
      navigation: nav ? {
        display: nav.offsetHeight ? getComputedStyle(nav).display : 'none',
        overflowX: getComputedStyle(nav).overflowX,
        gridTemplateColumns: getComputedStyle(nav).gridTemplateColumns,
        clientWidth: nav.clientWidth,
        scrollWidth: nav.scrollWidth,
        buttonMinHeight: read('.navigation-button')?.height ?? null,
      } : null,
      footerInfo: {
        belowContent: document.querySelector('.application-footer')?.getBoundingClientRect().top >= main?.getBoundingClientRect().bottom - 1,
        sources: [...document.querySelectorAll('.footer-source')].map(row => ({
          name: row.querySelector('span')?.textContent,
          icon: row.querySelector('img')?.getAttribute('src'),
          status: row.querySelector('.status-badge')?.textContent?.trim(),
        })),
        storeText: document.querySelector('.footer-store')?.innerText ?? null,
        copyright: document.querySelector('.footer-copyright')?.innerText ?? null,
      },
      environmentCards,
      metricsGrid: metrics ? {
        display: getComputedStyle(metrics).display,
        columns: getComputedStyle(metrics).gridTemplateColumns,
      } : null,
      stylesheets: stylesheetUrls,
      fontSizes: {
        brand: read('.toolbar-brand strong'),
        brandIcon: read('.toolbar-brand img'),
        menuToggle: read('.menu-toggle'),
        themeButton: read('.toolbar-icon-button'),
        refreshButton: read('.refresh-button'),
        navigationButton: read('.navigation-button'),
        pageTitle: read('.page-heading h1'),
        pageDescription: read('.page-heading p'),
        lastRefresh: read('.prometheus-status'),
        metricLabel: read('.metric-label'),
        metricValue: read('.metric-value'),
        metricRing: read('.metric-ring'),
        metricCaption: read('.metric-caption'),
        sectionTitle: read('.section-heading h2'),
        environmentTitle: read('.environment-title strong'),
        environmentDescription: read('.environment-title small'),
        footer: read('.application-footer'),
      },
    };
  });
}

function assertCase(profile, metrics) {
  const checks = [];
  const width = profile.viewport.width;
  const add = (condition, description) => {
    checks.push({ description, passed: Boolean(condition) });
    if (!condition) failures.push(`${profile.id}: ${description}`);
  };

  add(metrics.brandIcon === new URL('it-notifier-mark.svg', targetUrl).href &&
    metrics.fontSizes.brandIcon?.height >= 24, 'the original Pulse mark must remain visible at every width');
  add(metrics.pwaIcons?.appleTouchIconHref === new URL('apple-touch-icon.png?icon-version=pulse-1', targetUrl).href,
    'iOS must use the versioned Apple touch icon on the current deployment');
  add(metrics.pwaIcons?.appleTouchIcon?.loaded &&
    metrics.pwaIcons.appleTouchIcon.width === 180 &&
    metrics.pwaIcons.appleTouchIcon.height === 180,
    'iOS apple-touch-icon must load as a 180x180 PNG');
  add(metrics.pwaIcons?.appleTouchIcon?.opaque === true,
    'iOS apple-touch-icon must use a fully opaque background');
  add(metrics.pwaIcons?.manifestStatus === 200,
    'PWA web manifest must load successfully');
  const pngIcons = metrics.pwaIcons?.manifestIcons ?? [];
  add(pngIcons.some(icon => icon.sizes === '192x192' && icon.loaded && icon.width === 192 && icon.height === 192),
    'PWA manifest must provide a valid 192x192 PNG icon');
  for (const purpose of ['any', 'maskable']) {
    add(pngIcons.some(icon => icon.purpose === purpose && icon.sizes === '512x512' &&
      icon.loaded && icon.opaque && icon.width === 512 && icon.height === 512),
      `PWA manifest must provide an opaque 512x512 PNG for ${purpose}`);
  }

  const maskable = pngIcons.find(icon => icon.purpose === 'maskable');
  add(maskable?.foregroundRadius > 0 && maskable.foregroundRadius <= 512 * 0.4,
    'Pulse must fit the central safe circle of the maskable icon');

  add(metrics.viewport.clientWidth === width, `layout viewport width should be ${width}px, got ${metrics.viewport.clientWidth}px`);
  add(metrics.viewport.meta?.includes('width=device-width'), 'viewport meta must include width=device-width');
  add(metrics.viewport.matches820 === (width <= 820), '820px responsive media query must match the requested viewport');
  add(metrics.viewport.matches520 === (width <= 520), '520px responsive media query must match the requested viewport');
  add(metrics.stylesheets.some((url) => /\.css(?:\?|$)/.test(url)), 'a production CSS asset must be loaded');
  add(!metrics.document.horizontalOverflow, `page must not overflow horizontally (scrollWidth=${metrics.document.scrollWidth}, clientWidth=${metrics.document.clientWidth})`);

  add(metrics.toolbar && metrics.toolbar.background === metrics.toolbar.pageBackground,
    'the area around the toolbar card must match the page');
  add(metrics.toolbar?.cardVisible && metrics.toolbar.aligned,
    'the rounded toolbar card must align with the overview indicators');
  add(metrics.toolbar?.outlinedControls,
    'outlined toolbar buttons must fit inside the card with 44px touch targets');
  add(metrics.toolbar && metrics.toolbar.themeColour === metrics.toolbar.canvas,
    'the PWA theme colour must follow the current canvas');
  add(metrics.menuToggle !== null, 'hamburger navigation button must be present');
  add(metrics.menuToggle?.expanded === 'false', 'navigation must start closed');
  add(metrics.layout === profile.layout, 'the selected layout must be active');
  add(metrics.navigation?.display === (profile.collapsible ? 'none' : 'flex'),
    'all wide layouts keep the navigation bar open');
  add(metrics.footerInfo.belowContent, 'the footer must follow the main content');
  add(metrics.fontSizes.footer?.height > 0, 'application footer must be present');
  const expectedApis = [['Prometheus Server', 'prometheus'], ['Grafana Server', 'grafana'], ['Grafana Loki', 'loki']];
  const apis = metrics.footerInfo.sources;
  add(apis.length === expectedApis.length && expectedApis.every(([name, brand]) =>
    apis.some(api => api.name === name && api.icon?.endsWith('/brands/' + brand + '.svg') && api.status)),
    'footer must show Prometheus Server, Grafana Server and Grafana Loki with their icons and statuses');
  add(metrics.footerInfo?.storeText?.includes('Status history until this page reloads.') ||
    (new URL(targetUrl).origin === 'http://127.0.0.1:4175' && metrics.footerInfo?.storeText?.includes('Status history saved in the local preview.')),
    'the footer must explain the lifetime of status history');
  add(metrics.footerInfo?.copyright === 'Copyright (c) 2026 DegsTerin. All rights reserved.', 'footer must show the requested copyright');
  if (metrics.pageHeading === 'Infrastructure overview') {
    add(['Online', 'Unavailable', 'Unconfigured'].includes(metrics.apiState),
      'the API liveness check must settle independently of monitoring');
    add(metrics.environmentCards?.length === 4, 'infrastructure footprint must show all four configured environments');

    const expectedServices = {
      'ubuntu-hyperv': ['node-exporter', 'mysql', 'mysql-exporter'],
      'ubuntu-wsl2': ['grafana-api', 'loki', 'postgresql', 'postgresql-exporter', 'node-exporter', 'prometheus-api'],
      'windows-notebook': ['mssql-server', 'windows-exporter'],
      'docker-desktop': ['docker-engine', 'mongodb-exporter', 'mongodb'],
    };

    for (const [environmentId, serviceIds] of Object.entries(expectedServices)) {
      const environment = metrics.environmentCards?.find(card => card.id === environmentId);
      add(Boolean(environment), `${environmentId} environment card must be present`);
      add(environment?.services.length === serviceIds.length &&
        serviceIds.every(id => environment.services.some(service => service.id === id)),
        `${environmentId} must expose every configured service slot`);
      add(environment?.services.every(service => service.compact),
        `${environmentId} service rows must show only the service name and status`);
      // Both V2 profiles are valid. Use current direct evidence for all services,
      // including databases that were indirect in the earlier profile.
      add(environment?.services.every(service =>
        service.status === 'UNKNOWN' ||
        (service.hasObservation && ['UP', 'DOWN', 'DEGRADED'].includes(service.status))),
        `${environmentId} must show UNKNOWN for placeholders and indirect checks`);
      const serviceNames = environment?.services.map(service => service.name) ?? [];
      const sortedServiceNames = [...serviceNames].sort((left, right) =>
        left.localeCompare(right, 'en-GB', { sensitivity: 'base', numeric: true }),
      );
      add(serviceNames.every((name, index) => name === sortedServiceNames[index]),
        `${environmentId} services must be displayed in alphabetical order`);
    }

    for (const environmentId of ['ubuntu-hyperv', 'ubuntu-wsl2']) {
      const environment = metrics.environmentCards?.find(card => card.id === environmentId);
      add(environment?.ubuntuIcon?.endsWith('/brands/ubuntu.svg') ?? false,
        `${environmentId} must use the Ubuntu brand asset`);
      add(environment?.ubuntuIconLoaded ?? false,
        `${environmentId} Ubuntu logo must load successfully`);
      add((environment?.ubuntuImageWidth ?? 0) >= 30 && (environment?.ubuntuImageHeight ?? 0) >= 30,
        `${environmentId} Ubuntu logo must render at least 30x30px`);
      add((environment?.ubuntuSurfaceWidth ?? 0) >= 34 && (environment?.ubuntuSurfaceHeight ?? 0) >= 34,
        `${environmentId} Ubuntu logo must have a 34x34px layout slot`);
      add(environment?.ubuntuImageContained ?? false,
        `${environmentId} Ubuntu logo must fit completely inside its layout slot`);
      const artworkBounds = environment?.ubuntuSourceArtworkBounds;
      add((artworkBounds?.width ?? 0) >= 35 && (artworkBounds?.height ?? 0) >= 35,
        `${environmentId} Ubuntu SVG must render the complete Circle of Friends artwork, got ${artworkBounds?.width ?? 0}x${artworkBounds?.height ?? 0}px on the 64px diagnostic canvas`);
      add(environment?.ubuntuSurfaceBackground === 'rgba(0, 0, 0, 0)',
        `${environmentId} Ubuntu logo must use a clear background like the WPF icon`);
    }
  }

  if (profile.collapsible) {
    add(metrics.fontSizes.menuToggle?.height >= 44, 'mobile menu button must be at least 44px high');
  } else {
    add(metrics.fontSizes.menuToggle?.height === 0, 'desktop navigation should not need a hamburger menu');
  }
  add(metrics.mainPosition?.left === 0, 'content must use the available viewport at audit widths');
  add(metrics.fontSizes.themeButton?.height >= 44 && metrics.fontSizes.refreshButton?.height >= 44,
    'toolbar controls must have a 44px touch target');

  if (width <= 520) {
    add(metrics.fontSizes.pageTitle?.fontSize >= 24, 'page title must be at least 24px');
    if (metrics.fontSizes.pageDescription) add(metrics.fontSizes.pageDescription.fontSize >= 14, 'page description must be at least 14px');
    if (metrics.metricsGrid) {
      add(metrics.fontSizes.metricLabel?.fontSize >= 12, 'metric labels must be at least 12px');
      const detail = profile.layout === 'classic' ? metrics.fontSizes.metricCaption : metrics.fontSizes.metricRing;
      add(detail?.fontSize >= 12, 'metric captions or percentages must be at least 12px');
      add(metrics.metricsGrid.columns?.trim().split(/\s+/).length === 2, 'overview metrics must display in two columns');
    }
  }

  return checks;
}

const layoutProfiles = profiles.flatMap(profile => ['modern', 'classic', 'focus'].map(layout => ({
  ...profile, layout, id: profile.id + '-' + layout,
  allRoutes: ['iphone-13-webkit', 'desktop-1440-chromium'].includes(profile.id),
  collapsible: profile.viewport.width < 1180,
})));

for (const profile of layoutProfiles) {
  const width = profile.viewport.width;
  let browser;
  let context;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    browser = await profile.engine.launch({ headless: true });
    context = await browser.newContext({
      viewport: profile.viewport,
      colorScheme: profile.colorScheme ?? 'light',
      screen: profile.screen,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
      userAgent: profile.userAgent,
      serviceWorkers: 'block',
    });

    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 60000 });
    if (!response || !response.ok()) {
      throw new Error(`Page request failed: HTTP ${response?.status() ?? 'no response'}`);
    }

    await page.locator('[data-layout="modern"]').waitFor({ timeout: 10000 });
    if (profile.layout !== 'modern') {
      if (width < 1180) await page.locator('.menu-toggle').click();
      await page.getByRole('button', { name: 'Preferences' }).click();
      await page.locator('input[name="dashboard-layout"][value="'+profile.layout+'"]').check();
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('[data-layout="'+profile.layout+'"]').waitFor({ timeout: 10000 });
    }
    await page.locator('.application-toolbar').waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('.page-heading h1').waitFor({ state: 'visible', timeout: 15000 });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForTimeout(300);

    await page.locator('.api-liveness:not([data-state="Checking"])').waitFor({ timeout: 10000 });
    // Measure the system artwork in the expanded details, then restore the default view.
    const details = page.locator('.environment-details');
    await details.evaluateAll(items => items.forEach(item => { item.open = true; }));
    const overview = await inspectPage(page);
    await details.evaluateAll((items, open) => items.forEach(item => { item.open = open; }), profile.layout === "classic");
    const checks = assertCase(profile, overview);
    const navigation = page.locator('.navigation');
    const toggle = page.locator('.menu-toggle');
    if (profile.collapsible) await toggle.click();
    await navigation.waitFor({ state: 'visible' });
    const layout = await navigation.evaluate(nav => {
      const buttons = [...nav.querySelectorAll('button')];
      const main = document.querySelector('.main-content');
      const rect = nav.getBoundingClientRect();
      const content = main.getBoundingClientRect();
      return {
        inFlow: getComputedStyle(nav).position === 'static' && rect.bottom <= content.top + 1,
        visible: buttons.length === 5 && buttons.every(button => {
          const box = button.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
            box.height >= 44 && parseFloat(getComputedStyle(button).fontSize) >= 12;
        }),
      };
    });
    for (const [passed, description] of [
      [layout.inFlow, 'navigation must remain above the main content without overlap'],
      [layout.visible, 'all five navigation controls must be legible and fully visible'],
    ]) {
      checks.push({ description, passed });
      if (!passed) failures.push(`${profile.id}: ${description}`);
    }
    if (profile.collapsible) {
      await page.screenshot({ path: resolve(outputDir, `${profile.id}-menu-open.png`), animations: 'disabled' });
      await toggle.click();
      await navigation.waitFor({ state: 'hidden' });
    }

    await page.screenshot({
      path: resolve(outputDir, `${profile.id}-overview-viewport.png`),
      fullPage: false,
      animations: 'disabled',
    });
    await page.screenshot({
      path: resolve(outputDir, `${profile.id}-overview-full.png`),
      fullPage: true,
      animations: 'disabled',
    });

    const pageScreenshots = [];
    if (profile.allRoutes) {
      const routes = [
        ['overview', 'Overview'],
        ['alerts', 'Active alerts'],
        ['history', 'Incident history'],
        ['sources', 'Monitoring APIs'],
        ['preferences', 'Preferences'],
      ];

      for (const [id, label] of routes) {
        if (profile.collapsible) await toggle.click();
        await navigation.waitFor({ state: 'visible' });
        await page.locator('.navigation-button').filter({ hasText: label }).click();
        if (profile.collapsible) await navigation.waitFor({ state: 'hidden' });
        await page.waitForTimeout(150);
        if (id === 'overview') await details.evaluateAll(items => items.forEach(item => { item.open = true; }));
        const routeMetrics = await inspectPage(page);
        if (id === 'overview') await details.evaluateAll((items, open) => items.forEach(item => { item.open = open; }), profile.layout === "classic");
        const routeChecks = assertCase(profile, routeMetrics);
        checks.push(...routeChecks);
        await page.screenshot({
          path: resolve(outputDir, `${profile.id}-${id}.png`),
          fullPage: true,
          animations: 'disabled',
        });
        pageScreenshots.push({ id, label, metrics: routeMetrics, checks: routeChecks });
      }
    }

    // A fresh load must always start with navigation closed.
    if (profile.collapsible) {
      await page.locator('.menu-toggle').click();
      await navigation.waitFor({ state: 'visible' });
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.menu-toggle').waitFor({ state: 'visible' });
      const reloadedMenu = await page.evaluate(() => ({
        expanded: document.querySelector('.menu-toggle')?.getAttribute('aria-expanded') ?? null,
        menuVisible: Boolean(document.querySelector('.navigation')?.offsetHeight),
      }));
      const passed = reloadedMenu.expanded === 'false' && !reloadedMenu.menuVisible;
      checks.push({ description: 'navigation must return to closed state after reload', passed });
      if (!passed) failures.push(`${profile.id}: navigation must return to closed state after reload`);
    }

    if (pageErrors.length > 0) {
      failures.push(`${profile.id}: JavaScript page errors: ${pageErrors.join(' | ')}`);
    }

    cases.push({
      id: profile.id,
      browser: profile.engine.name(),
      responseStatus: response.status(),
      overview,
      checks,
      pageErrors,
      consoleErrors,
      pageScreenshots,
      passed: checks.every((check) => check.passed) && pageErrors.length === 0,
    });
  } catch (error) {
    failures.push(`${profile.id}: ${error instanceof Error ? error.message : String(error)}`);
    cases.push({
      id: profile.id,
      browser: profile.engine.name(),
      passed: false,
      error: error instanceof Error ? error.stack : String(error),
      pageErrors,
      consoleErrors,
    });
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

// Verify that a fresh mobile browser can register and activate the deployed PWA Service Worker.
let serviceWorkerCheck;
let swBrowser;
let swContext;
try {
  swBrowser = await chromium.launch({ headless: true });
  swContext = await swBrowser.newContext({
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  const swPage = await swContext.newPage();
  await swPage.goto(targetUrl, { waitUntil: 'networkidle', timeout: 60000 });
  const registration = await swPage.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false };
    const active = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker readiness timed out')), 15000)),
    ]);
    return {
      supported: true,
      scope: active.scope,
      activeScript: active.active?.scriptURL ?? null,
      activeState: active.active?.state ?? null,
    };
  });
  await swPage.reload({ waitUntil: 'networkidle' });
  const controller = await swPage.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null);
  serviceWorkerCheck = { ...registration, controller };
  if (!registration.supported || !registration.activeScript || !controller) {
    failures.push('service-worker: a fresh mobile browser did not become controlled by the deployed worker');
  }
} catch (error) {
  serviceWorkerCheck = { error: error instanceof Error ? error.stack : String(error) };
  failures.push(`service-worker: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await swContext?.close().catch(() => {});
  await swBrowser?.close().catch(() => {});
}

const report = {
  testedUrl: targetUrl,
  testedAt: new Date().toISOString(),
  note: 'WebKit mobile emulation is a browser-engine test. It is not a substitute for final validation on a physical iPhone.',
  serviceWorker: serviceWorkerCheck,
  cases,
  failures,
  passed: failures.length === 0,
};

await writeFile(resolve(outputDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

if (failures.length > 0) process.exitCode = 1;
