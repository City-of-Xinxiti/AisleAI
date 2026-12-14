import { expect, test } from "@playwright/test";

// Opt in after starting the gateway, Rank and Pilot.
test("live services are reached through the Go gateway", async ({ page }) => {
  test.skip(
    process.env.AISLE_LIVE_SERVICES !== "1",
    "Requires running FastAPI services",
  );
  const session = process.env.AISLE_TEST_SESSION;
  if (session) {
    await page.context().addCookies([{
      name: "aisle_session",
      value: session,
      url: process.env.PLAYWRIGHT_BASE_URL!,
      httpOnly: true,
    }]);
  }
  await page.goto("/");
  const gatewayHealth = await page.request.get("/api/healthz");
  expect(gatewayHealth.status()).toBe(200);
  expect((await gatewayHealth.json()).service).toBe("AisleGateway");
  for (const service of ["rank", "pilot"]) {
    const health = await page.request.get(`/api/${service}/healthz`);
    expect(health.status()).toBe(200);
  }

  const completions = await page.request.get("/api/rank/v1/products/suggestions?q=咖啡");
  expect((await completions.json()).suggestions).toContain("咖啡滤纸");

  const impressions: number[] = [];
  page.on("request", (request) => {
    if (!request.url().endsWith("/api/rank/v1/events")) return;
    const event = request.postDataJSON();
    if (event.kind === "impression") impressions.push(event.position);
  });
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
  await expect.poll(() => impressions).toContain(1);
  expect(impressions).not.toContain(10);
  expect(impressions.filter((position) => position === 1)).toHaveLength(1);

  const saved = page.waitForResponse((response) =>
    response.url().endsWith("/api/rank/v1/events") &&
    response.request().postDataJSON()?.kind === "favorite"
  );
  await page.getByRole("button", {name:"收藏",exact:true}).first().click();
  const favorite = await saved;
  expect(favorite.status()).toBe(200);
  if (body.request_id)
    expect(favorite.request().postDataJSON().request_id).toBe(body.request_id);
  expect(favorite.request().postDataJSON()).toMatchObject({
    experiment: body.strategy,
    search_query: "guitar",
    catalog_id: body.catalog_id,
    source_dataset: first.source.dataset,
    source_record_id: first.source.record_id,
    product_id: first.product_id,
  });
  await expect(page.getByRole("button",{name:"已收藏"}).first()).toBeVisible();
  const recommendations = await page.request.get(
    "/api/rank/v1/recommendations?user_id=browser-check&top_k=3",
  );
  expect(recommendations.status()).toBe(200);
  expect((await recommendations.json()).items).toHaveLength(3);
  await page.getByRole("button", { name: "为我推荐" }).click();
  await expect(page.getByRole("heading", { name: "为你推荐" })).toBeVisible();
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
  expect(chat.status()).toBe(200);
  expect(chat.headers()["x-gateway-request-id"]).toBeTruthy();
  await expect(page.getByLabel("聊天记录")).toContainText((await chat.json()).reply);
});
