import { expect, test, type Page } from "@playwright/test";

declare global {
  interface Window {
    pilotStreams: Promise<string>[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Capture event streams at the Fetch boundary while the UI reads its own copy.
    const fetchResponse = window.fetch.bind(window);
    window.pilotStreams = [];
    window.fetch = async (...args) => {
      const response = await fetchResponse(...args);
      if (response.url.endsWith("/api/pilot/v1/chat") &&
          response.headers.get("content-type")?.includes("text/event-stream")) {
        window.pilotStreams.push(response.clone().text());
      }
      return response;
    };
  });
});

async function readStream(page: Page) {
  await page.waitForFunction(() => window.pilotStreams.length > 0);
  return page.evaluate(() => window.pilotStreams.shift()!);
}

// Opt in after starting the gateway, Rank and Pilot.
test("live services are reached through the Go gateway", async ({ page }) => {
  test.skip(
    process.env.AISLE_LIVE_SERVICES !== "1",
    "Requires running FastAPI services",
  );
  test.setTimeout(180000);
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
  if (chat.headers()["content-type"]?.includes("text/event-stream")) {
    const events = (await readStream(page)).split(/\r?\n\r?\n/);
    const done = events.find((frame) => frame.startsWith("event: done"));
    expect(done).toBeTruthy();
    const result = JSON.parse(done!.split("data: ")[1]);
    expect(result.session_id).toBeTruthy();
    await expect(page.getByLabel("聊天记录")).toContainText(result.reply);
  } else {
    await expect(page.getByLabel("聊天记录")).toContainText((await chat.json()).reply);
  }
});

test("live Pilot streams shopping advice in the existing conversation", async ({ page }) => {
  test.skip(process.env.AISLE_LIVE_PILOT !== "1", "Requires local Qwen and Pilot");
  test.setTimeout(280000);
  await page.goto("/");
  await page.getByRole("button", { name: "购物助手" }).first().click();
  let sessionId: string | undefined;
  for (const message of ["想买个麦克风，平时打游戏，偶尔录歌", "台式电脑，键盘很响，帮我找几款"]) {
    await page.getByLabel("描述购物需求").first().fill(message);
    const response = page.waitForResponse((r) => r.url().endsWith("/api/pilot/v1/chat"), { timeout: 130000 });
    await page.getByRole("button", { name: "发送消息", exact: true }).first().click();
    const chat = await response;
    expect(chat.status()).toBe(200);
    expect(chat.request().postDataJSON().session_id).toBe(sessionId);
    expect(chat.headers()["content-type"]).toContain("text/event-stream");
    expect(chat.headers()["x-gateway-request-id"]).toBeTruthy();
    const frames = (await readStream(page)).trim().split(/\r?\n\r?\n/).map((frame) => {
      const [event, data] = frame.split(/\r?\n/);
      return { name: event.slice(7), data: JSON.parse(data.slice(6)) };
    });
    const done = frames.at(-1)!;
    expect(frames[0].name).toBe("status");
    expect(done.name).toBe("done");
    expect(done.data.trace_id).toBe(chat.headers()["x-request-id"]);
    const products = frames.find((frame) => frame.name === "products")!.data.items;
    const deltas = frames.filter((frame) => frame.name === "delta");
    expect(deltas.map((frame) => frame.data.text).join("")).toBe(done.data.reply);
    if (!sessionId) {
      expect(products).toHaveLength(0);
      expect(done.data.reply.match(/[?？]/g)).toHaveLength(1);
      expect(deltas.length).toBeGreaterThan(1);
    } else {
      expect(done.data.session_id).toBe(sessionId);
      expect(products.length).toBeGreaterThan(0);
    }
    sessionId = done.data.session_id;
    expect(sessionId).toBeTruthy();
    await expect(page.getByLabel("聊天记录").first()).toContainText(done.data.reply);
  }
});

test("live Pilot edits preferences on mobile", async ({ page }) => {
  test.skip(process.env.AISLE_LIVE_PILOT !== "1");
  await page.setViewportSize({width: 360, height: 780});
  await page.goto("/");
  await page.getByRole("button", {name:"购物助手"}).filter({visible:true}).first().click();
  await page.getByRole("button", {name:"购物偏好"}).click();
  await page.getByLabel("偏好内容").fill("便携");
  await page.getByRole("button", {name:"添加",exact:true}).click();
  await page.getByRole("button", {name:"修改偏好 便携"}).click();
  await page.getByLabel("偏好内容").fill("轻便");
  await page.getByRole("button", {name:"保存",exact:true}).click();
  await page.getByRole("button", {name:"删除偏好 轻便"}).click();
  await expect(page.getByRole("button", {name:"删除偏好 轻便"})).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
