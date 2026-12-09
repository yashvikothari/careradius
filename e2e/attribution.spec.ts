import { expect, test } from "@playwright/test";

// Requirements 3.7, 3.8: attribution is visible at 360 px without any click.
test.use({ viewport: { width: 360, height: 800 } });

test("basemap attribution is visible at 360 px with no interaction", async ({ page }) => {
  await page.goto("/");
  const attribution = page.locator(".maplibregl-ctrl-attrib");
  await expect(attribution).toBeVisible();
  await expect(attribution).not.toHaveClass(/maplibregl-compact/);
  for (const [name, href] of [
    ["OpenFreeMap", "https://openfreemap.org"],
    ["OpenMapTiles", "https://www.openmaptiles.org/"],
    ["OpenStreetMap", "https://www.openstreetmap.org/copyright"],
  ]) {
    const link = attribution.getByRole("link", { name }).first();
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", href);
  }
});
