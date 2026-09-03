import { expect, type APIRequestContext, type Page } from "@playwright/test";

export type BrowserIssue = {
  kind: "console" | "pageerror" | "requestfailed" | "http";
  message: string;
  url?: string;
};

type HttpProbeFailure = {
  url: string;
  status?: number;
  error?: string;
};

type HttpProbeOptions = {
  concurrency?: number;
  retries?: number;
  timeoutMs?: number;
};

const verifiedHttpResources = new Set<string>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTransientHttpProbeError(error: unknown): boolean {
  return /(?:ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|ESOCKETTIMEDOUT|socket hang up)/iu.test(
    errorMessage(error),
  );
}

async function waitBeforeProbeRetry(attempt: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
}

type GuardOptions = {
  allowConsole?: (message: string, url: string) => boolean;
  allowHttp?: (status: number, url: string) => boolean;
  allowRequestFailure?: (message: string, url: string) => boolean;
};

export function observeBrowserIssues(page: Page, options: GuardOptions = {}) {
  const issues: BrowserIssue[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      const sourceUrl = message.location().url;
      const url = sourceUrl || page.url();
      if (!options.allowConsole?.(message.text(), url)) {
        issues.push({ kind: "console", message: message.text(), url });
      }
    }
  });
  page.on("pageerror", (error) => {
    issues.push({ kind: "pageerror", message: error.message, url: page.url() });
  });
  page.on("requestfailed", (request) => {
    const message = request.failure()?.errorText ?? "Request failed";
    const url = request.url();
    const navigationCancellation = /(?:ERR_ABORTED|NS_BINDING_ABORTED|cancelled)/iu.test(message);
    if (!navigationCancellation && !options.allowRequestFailure?.(message, url)) {
      issues.push({ kind: "requestfailed", message, url });
    }
  });
  page.on("response", (response) => {
    const status = response.status();
    const url = response.url();
    if (status >= 400 && !options.allowHttp?.(status, url)) {
      issues.push({ kind: "http", message: `HTTP ${status}`, url });
    }
  });

  return {
    issues,
    assertClean() {
      expect(issues, JSON.stringify(issues, null, 2)).toEqual([]);
    },
  };
}

export async function waitForInteractivePage(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => document.readyState === "complete");
  await page.waitForTimeout(100);
}

export async function waitForStoreHydration(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-store-hydrated", "true");
}

export async function waitForBrandPrelude(page: Page): Promise<void> {
  await expect(page.locator("[data-brand-prelude]")).toBeHidden({
    timeout: 4_000,
  });
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-brand-prelude-state",
    /^(?:active|full|leaving|short)$/u,
  );
}

export async function assertNoHorizontalOverflow(page: Page, tolerance = 1): Promise<void> {
  const overflow = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body?.scrollWidth ?? 0,
    offenders: [...document.querySelectorAll<HTMLElement>("body *")]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${element.classList.length ? `.${[...element.classList].join(".")}` : ""}`,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
        };
      })
      .filter((entry) => entry.left < -1 || entry.right > document.documentElement.clientWidth + 1)
      .slice(0, 12),
  }));
  expect(
    overflow.scrollWidth - overflow.clientWidth,
    `Horizontal overflow: ${JSON.stringify(overflow)}`,
  ).toBeLessThanOrEqual(tolerance);
  expect(
    overflow.bodyScrollWidth - overflow.clientWidth,
    `Body horizontal overflow: ${JSON.stringify(overflow)}`,
  ).toBeLessThanOrEqual(tolerance);
}

export async function assertImagesHealthy(
  page: Page,
  request: APIRequestContext,
): Promise<void> {
  const images = await page.locator("img").evaluateAll((nodes) =>
    nodes.map((node) => {
      const image = node as HTMLImageElement;
      return {
        src: image.currentSrc || image.src,
        alt: image.getAttribute("alt"),
        complete: image.complete,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      };
    }),
  );

  const invalidLoadedImages = images.filter(
    (image) => image.complete && (image.naturalWidth < 1 || image.naturalHeight < 1),
  );
  expect(invalidLoadedImages, JSON.stringify(invalidLoadedImages, null, 2)).toEqual([]);
  expect(images.filter((image) => image.alt === null), "Every image needs an explicit alt policy").toEqual([]);

  const urls = [...new Set(images.map((image) => image.src).filter((src) => /^https?:/u.test(src)))];
  await assertHttpResourcesHealthy(request, urls, { concurrency: 2 });
}

export async function assertHttpResourcesHealthy(
  request: APIRequestContext,
  urls: Iterable<string>,
  options: HttpProbeOptions = {},
): Promise<void> {
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const retries = Math.max(0, options.retries ?? 2);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const pending = [...new Set(urls)].filter((url) => !verifiedHttpResources.has(url));
  const failures: HttpProbeFailure[] = [];
  let nextIndex = 0;

  async function probeNext(): Promise<void> {
    while (nextIndex < pending.length) {
      const url = pending[nextIndex];
      nextIndex += 1;
      if (!url) continue;

      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          const response = await request.get(url, {
            failOnStatusCode: false,
            timeout: timeoutMs,
          });
          if (response.status() === 200) {
            verifiedHttpResources.add(url);
          } else {
            failures.push({ url, status: response.status() });
          }
          break;
        } catch (error) {
          if (attempt < retries && isTransientHttpProbeError(error)) {
            await waitBeforeProbeRetry(attempt + 1);
            continue;
          }
          failures.push({ url, error: errorMessage(error) });
          break;
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, pending.length) }, () => probeNext()),
  );
  failures.sort((left, right) => left.url.localeCompare(right.url));
  expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
}

export async function assertMinimumTouchTargets(page: Page, minimum = 44): Promise<void> {
  const undersized = await page.locator(
    "button:visible, input:visible, select:visible, [role='button']:visible, a.catalogue-filter-chip:visible",
  )
    .evaluateAll((nodes, min) =>
      nodes
        .filter((node) => {
          const root = node.getRootNode();
          return !(
            root instanceof ShadowRoot &&
            root.host.tagName.toLowerCase() === "nextjs-portal"
          );
        })
        .map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            label:
              node.getAttribute("aria-label") ||
              node.textContent?.trim().replace(/\s+/gu, " ").slice(0, 80) ||
              node.tagName,
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          };
        })
        .filter((target) => target.width < min || target.height < min),
    minimum);
  expect(undersized, JSON.stringify(undersized, null, 2)).toEqual([]);
}
