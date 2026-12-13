import { expect, test } from "@playwright/test";

// Opt in after starting Go gateway (8090), Rank (8001) and Pilot (8002).
test("live services are reached through the Go gateway", async ({ page }) => {
  test.skip(
    process.env.AISLE_LIVE_SERVICES !== "1",
    "Requires running FastAPI services",
  );
  await page.goto("/");
  const gatewayHealth = await page.request.get("/api/healthz");
  expect(gatewayHealth.status()).toBe(200);
  expect((await gatewayHealth.json()).service).toBe("AisleGateway");
  for (const service of ["rank", "pilot"]) {
    const health = await page.request.get(`/api/${service}/healthz`);
    expect(health.status()).toBe(200);
  }

  const searchResponse = page.waitForResponse((response) =>
    response.url().includes("/api/rank/v1/products/search?"),
  );
  await page.getByLabel("搜索商品", { exact: true }).fill("guitar");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const search = await searchResponse;
  expect(search.status()).toBe(200);
  expect(search.headers()["x-gateway-request-id"]).toBeTruthy();
  const body = await search.json();
  expect(body.items.length).toBeGreaterThan(0);
  const first = body.items[0];
  await expect(
    page.getByText(first.title, { exact: true }).first(),
  ).toBeVisible();

  const detailResponse = await page.request.get(
    `/api/rank/v1/products/${encodeURIComponent(first.product_id)}?${new URLSearchParams({ source_dataset: first.source.dataset, source_record_id: first.source.record_id })}`,
  );
  expect(detailResponse.status()).toBe(200);
  expect(detailResponse.headers()["x-gateway-request-id"]).toBeTruthy();
  const detail = (await detailResponse.json()).item;
  expect(detail.title).toBe(first.title);
  expect(detail.source).toEqual(first.source);
  expect(detail.images).toEqual(first.images);

  await page
    .getByRole("button", { name: "购物助手", exact: false })
    .first()
    .click();
  await page.getByLabel("描述购物需求").fill("Find headphones");
  const chatResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/pilot/v1/chat"),
  );
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const chat = await chatResponse;
  expect(chat.status()).toBe(501);
  expect(chat.headers()["x-gateway-request-id"]).toBeTruthy();
  await expect(page.getByRole("alert")).toContainText("该功能准备中");
});
