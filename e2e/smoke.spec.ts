import { expect, test } from "@playwright/test";

test("本番CSP・noindex・robots.txt が配信される", async ({ page, request }) => {
  await page.goto("/");
  const html = await (await request.get("/")).text();
  expect(html).toContain("object-src 'none'");
  expect(html).toContain("noindex, nofollow");
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("Disallow: /");
});

test("HashRouter の下層ルートをリロードしても復帰する", async ({ page }) => {
  await page.goto("/#/projects/demo/edit");
  await page.reload();
  await expect(page.getByTestId("route")).toHaveText("/projects/demo/edit");
});
