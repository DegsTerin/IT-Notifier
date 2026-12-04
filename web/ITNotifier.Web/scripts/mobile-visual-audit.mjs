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
];

const failures = [];
const cases = [];

async function inspectPage(page) {
  return page.evaluate(() => {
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
    const nav = document.querySelector('.navigation');
    const metrics = document.querySelector('.metrics-grid');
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
      '.application-body', '.sidebar', '.main-content', '.overview-page',
      '.metrics-grid', '.environment-grid', '.activity-grid', '.application-footer',
    ].map((selector) => {
      const element = document.querySelector(selector);
      return element ? { selector, ...elementSummary(element) } : { selector, missing: true };
    });

    return {
      title: document.title,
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
      toolbar: toolbar ? {
        display: getComputedStyle(toolbar).display,
        flexDirection: getComputedStyle(toolbar).flexDirection,
        width: Math.round(toolbar.getBoundingClientRect().width),
      } : null,
      navigation: nav ? {
        display: getComputedStyle(nav).display,
        overflowX: getComputedStyle(nav).overflowX,
        clientWidth: nav.clientWidth,
        scrollWidth: nav.scrollWidth,
        buttonMinHeight: read('.navigation-button')?.height ?? null,
      } : null,
      metricsGrid: metrics ? {
        display: getComputedStyle(metrics).display,
        columns: getComputedStyle(metrics).gridTemplateColumns,
      } : null,
      stylesheets: stylesheetUrls,
      fontSizes: {
        brand: read('.toolbar-brand strong'),
        healthLabel: read('.health-copy > span'),
        healthSummary: read('.health-copy strong'),
        healthDescription: read('.health-copy small'),
        appearanceLabel: read('.appearance-control > span'),
        appearanceSelect: read('.appearance-control select'),
        refreshButton: read('.primary-button'),
        navigationButton: read('.navigation-button'),
        pageTitle: read('.page-heading h1'),
        pageDescription: read('.page-heading p'),
        lastRefresh: read('.last-refresh'),
        metricLabel: read('.metric-label'),
        metricValue: read('.metric-value'),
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

  add(metrics.viewport.clientWidth === width, `layout viewport width should be ${width}px, got ${metrics.viewport.clientWidth}px`);
  add(metrics.viewport.meta?.includes('width=device-width'), 'viewport meta must include width=device-width');
  add(metrics.viewport.matches820 === (width <= 820), '820px responsive media query must match the requested viewport');
  add(metrics.viewport.matches520 === (width <= 520), '520px responsive media query must match the requested viewport');
  add(metrics.stylesheets.some((url) => /\.css(?:\?|$)/.test(url)), 'a production CSS asset must be loaded');
  add(!metrics.document.horizontalOverflow, `page must not overflow horizontally (scrollWidth=${metrics.document.scrollWidth}, clientWidth=${metrics.document.clientWidth})`);

  if (width <= 820) {
    add(metrics.toolbar?.display === 'flex', 'mobile toolbar must use flex layout');
    add(metrics.toolbar?.flexDirection === 'column', 'mobile toolbar must stack its sections vertically');
    add(metrics.navigation?.display === 'flex', 'mobile navigation must use a horizontal flex row');
    add(metrics.navigation?.buttonMinHeight >= 44, 'navigation targets must be at least 44px high');
    add(metrics.fontSizes.refreshButton?.height >= 44, 'refresh button must be at least 44px high');
    add(metrics.fontSizes.appearanceSelect?.height >= 44, 'appearance control must be at least 44px high');
  }

  if (width <= 520) {
    add(metrics.fontSizes.pageTitle?.fontSize >= 24, 'page title must be at least 24px');
    add(metrics.fontSizes.pageDescription?.fontSize >= 14, 'page description must be at least 14px');
    add(metrics.fontSizes.navigationButton?.fontSize >= 12, 'navigation text must be at least 12px');
    if (metrics.metricsGrid) {
      add(metrics.fontSizes.metricLabel?.fontSize >= 12, 'metric labels must be at least 12px');
      add(metrics.fontSizes.metricCaption?.fontSize >= 12, 'metric descriptions must be at least 12px');
      add(metrics.metricsGrid.columns?.trim().split(/\s+/).length === 2, 'overview metrics must display in two columns');
    }
  }

  return checks;
}

for (const profile of profiles) {
  let browser;
  let context;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    browser = await profile.engine.launch({ headless: true });
    context = await browser.newContext({
      viewport: profile.viewport,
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

    await page.locator('.application-toolbar').waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('.page-heading h1').waitFor({ state: 'visible', timeout: 15000 });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForTimeout(300);

    const overview = await inspectPage(page);
    const checks = assertCase(profile, overview);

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
    if (profile.id === 'iphone-13-webkit') {
      const routes = [
        ['alerts', 'Active alerts'],
        ['history', 'Incident history'],
        ['sources', 'Monitoring APIs'],
        ['preferences', 'Preferences'],
      ];

      for (const [id, label] of routes) {
        await page.locator('.navigation-button').filter({ hasText: label }).click();
        await page.waitForTimeout(150);
        const routeMetrics = await inspectPage(page);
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
    const active = await navigator.serviceWorker.ready;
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
