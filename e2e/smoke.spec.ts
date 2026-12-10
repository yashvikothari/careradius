import { expect, test, type Page } from "@playwright/test";

// Smoke test (Requirements 2.1, 2.2, 18.8).
// Runs against the `next dev` webServer from playwright.config.ts (port 3100), or against a
// `next start` build when E2E_BASE_URL is set. Both work; dev is the default to keep the run npm-free.

const AWS_HOST = /(^|\.)amazonaws\.com$|(^|\.)on\.aws$/;

function forbiddenHosts(): string[] {
  const hosts = ["amplifygen3"];
  for (const v of [process.env.AMPLIFY_BACKEND_URL, process.env.NEXT_PUBLIC_BACKEND_URL]) {
    if (!v) continue;
    try {
      hosts.push(new URL(v).host);
    } catch {
      /* ignore malformed value */
    }
  }
  return hosts;
}

function isForbidden(rawUrl: string): boolean {
  const u = new URL(rawUrl);
  if (u.pathname.startsWith("/api/")) return true;
  if (AWS_HOST.test(u.hostname)) return true;
  if (/^dynamodb\..*amazonaws\.com$/.test(u.hostname)) return true;
  if (/^geo[.-]/.test(u.hostname) || /location\..*amazonaws\.com$/.test(u.hostname)) return true;
  return forbiddenHosts().some((h) => u.host === h || u.host.includes(h));
}

const square = (lon: number, lat: number, size = 0.2): number[][][][] => [
  [
    [
      [lon, lat],
      [lon + size, lat],
      [lon + size, lat + size],
      [lon, lat + size],
      [lon, lat],
    ],
  ],
];

const liveBody = {
  isolines: [0, 1, 2, 3, 4].map((anchorIndex) => ({ anchorIndex, polygons: square(72.5, 23.0) })),
  minutes: [
    [14, 17, 11, 8, 15],
    [26, 12, 13, 22, 14],
    [12, 24, 10, 17, 26],
  ],
};

/** The per-helper table sits in a collapsed details block under the shortlist. */
async function openDetails(page: Page) {
  const details = page.locator("details.shortlist__details");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
}

async function expectSampleBoard(page: Page) {
  await expect(page.getByText(/Synthetic sample data/)).toBeVisible();
  await expect(page.getByTestId("mode-pill")).toHaveText("Sample Mode (0 AWS calls)");
  const shortlist = page.getByRole("list", { name: "Shortlisted homes" });
  for (const name of ["Prahlad Nagar", "Bopal", "Chandkheda"]) {
    await expect(shortlist.getByRole("heading", { name })).toBeVisible();
  }
  await expect(shortlist).toContainText(/\d of 5 helpers reach on time/);
  await openDetails(page);
  const table = page.getByRole("table");
  for (const name of ["Prahlad Nagar", "Bopal", "Chandkheda"]) {
    await expect(table.getByRole("row", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
}

test("initial load makes no API, backend, DynamoDB or Amazon Location requests", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto("/");
  await expectSampleBoard(page);
  await page.waitForLoadState("networkidle");

  expect(urls.filter(isForbidden)).toEqual([]);
  await expect(page.locator('input[type="password"], input[type="email"]')).toHaveCount(0);

  // Three tabs, "Test What-If" selected by default, step strip visible.
  await expect(page.getByRole("tab")).toHaveCount(3);
  for (const name of ["Test What-If", "Homes & Helpers", "Save & Compare"]) {
    await expect(page.getByRole("tab", { name })).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: "Test What-If" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("list", { name: "How to use Care Radius" })).toBeVisible();

  // Place search box is present, but nothing was searched on load.
  await expect(page.getByRole("searchbox", { name: "Find any area" })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(1);
  expect(urls.filter((u) => new URL(u).pathname.startsWith("/api/search-place"))).toEqual([]);

  await page.getByRole("tab", { name: "Save & Compare" }).click();
  await expect(page.getByRole("button", { name: "Sign in to save boards" })).toBeVisible();
});

test("live check with a mocked route renders live results and makes zero AWS calls", async ({ page, context }) => {
  const awsAttempts: string[] = [];
  await context.route(/^https?:\/\/[^/]*amazonaws\.com\//, (route) => {
    awsAttempts.push(route.request().url());
    return route.abort();
  });
  let liveCalls = 0;
  await page.route("**/api/live-check", (route) => {
    liveCalls += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(liveBody) });
  });

  await page.goto("/");
  await expectSampleBoard(page);
  await page.getByRole("button", { name: "Check Real Drive Times" }).click();

  await expect(page.getByTestId("mode-pill")).toHaveText("Live Mode (Amazon Location)");
  await openDetails(page);
  const table = page.getByRole("table");
  for (const name of ["Prahlad Nagar", "Bopal", "Chandkheda"]) {
    await expect(table.getByRole("row", { name: new RegExp(`^${name}`) })).toContainText(
      /Safe \(Backup ready\)|At Risk \(Only 1 helper left\)|Too Far \(Over time limit\)/,
    );
  }
  expect(liveCalls).toBe(1);
  expect(awsAttempts).toEqual([]);
});
