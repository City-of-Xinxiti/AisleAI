import { expect, test } from "@playwright/test";
import catalog from "../src/data/amazon-products.json" with { type: "json" };

const first = catalog[0];
const guitar = catalog.find((product) => product.id === "B000S5JGMU")!;

// Keep UI checks independent of the external image CDN's availability.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/*/healthz", (route) =>
    route.fulfill({ json: { status: "ok", implementation: "skeleton" } }),
  );
  await page.route("https://m.media-amazon.com/**", async (route) => {
    expect(
      catalog.some(
        (product) => product.source.imageUrl === route.request().url(),
      ),
    ).toBe(true);
    await route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6uQAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  });
});

test("historical catalog requests source image URLs, searches and excludes unknown budget matches", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?catalog=sample");
  await expect(page.getByRole("status")).toHaveText("共 12 件商品");
  const images = page.locator("main img");
  await expect(images).toHaveCount(12);
  for (const image of await images.all()) {
    const src = await image.getAttribute("src");
    expect(
      catalog.some(
        (product) => product.image === src && product.source.imageUrl === src,
      ),
    ).toBe(true);
    await expect(image).toHaveAttribute("loading", "lazy");
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        image.evaluate(
          (node: HTMLImageElement) => node.complete && node.naturalWidth > 0,
        ),
      )
      .toBe(true);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("discovery.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "乐器音频", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("共 4 件商品");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await page.getByLabel("最高预算（USD）").fill("500");
  await expect(page.getByRole("status")).toHaveText("共 2 件商品");
  await expect(page.getByText("历史价格 · 假设为 USD", {exact: true})).toHaveCount(2);
  await page.getByLabel("最高预算（USD）").fill("100");
  await expect(page.getByRole("status")).toHaveText("共 0 件商品");
  await page
    .getByRole("button", { name: "清除筛选", exact: true })
    .first()
    .click();
  await page.getByRole("textbox", { name: "搜索商品" }).fill("制冰机");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("“制冰机” · 共 1 件商品");
  await page.getByRole("textbox", { name: "搜索商品" }).fill("不存在的商品");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "没有找到符合条件的商品" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("details show matching image provenance and favorites survive a reload", async ({
  page,
}) => {
  await page.goto("/?catalog=sample");
  await page
    .getByRole("button", { name: `查看${first.name}详情`, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("查看商品介绍、参数与来源。", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("img")).toHaveAttribute("src", first.image);
  await expect(dialog.getByText("价格待补充", { exact: true })).toBeVisible();
  await dialog.getByRole("tab", { name: "来源信息" }).click();
  await expect(dialog.getByText(`商品编号：${first.id}`)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "查看图片" })).toHaveAttribute(
    "href",
    first.source.imageUrl,
  );
  await dialog.getByRole("button", { name: "收藏商品", exact: true }).click();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "我的收藏", exact: false }).click();
  await expect(page.getByRole("status")).toHaveText("共 1 件已收藏的商品");
  await page
    .getByRole("button", { name: `取消收藏${first.name}`, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "还没有收藏的商品" }),
  ).toBeVisible();
});

test("comparison limits selection and preserves unknown prices", async ({
  page,
}) => {
  await page.goto("/?catalog=sample");
  for (const product of catalog.slice(0, 3)) {
    await page
      .getByRole("button", { name: `加入对比${product.name}`, exact: true })
      .click();
  }
  await page
    .getByRole("button", { name: `加入对比${catalog[3].name}`, exact: true })
    .click();
  await expect(
    page.getByText("最多可对比 3 件商品，请先移除一个候选。"),
  ).toBeVisible();
  await page.getByRole("button", { name: "开始对比", exact: false }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("cell", { name: "价格待补充", exact: true }),
  ).toHaveCount(3);
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await expect(page.getByLabel("商品对比栏")).toHaveCount(0);
});

test("assistant returns catalog matches and handles budget requests", async ({
  page,
}, testInfo) => {
  await page.goto("/?catalog=sample");
  await page.getByRole("button", { name: "和助手聊聊", exact: false }).click();
  await expect(
    page.getByRole("heading", { name: "今天，想找到什么好物？" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("assistant.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("textbox", { name: "描述购物需求" })
    .fill("推荐一把吉他");
  await page.getByRole("button", { name: "发送消息" }).click();
  await expect(
    page.getByRole("button", { name: guitar.name, exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("$399.00", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "描述购物需求" })
    .fill("500 美元以内的吉他");
  await page.getByRole("button", { name: "发送消息" }).click();
  await expect(page.getByText("$399.00", { exact: true })).toHaveCount(2);
  await expect(page.getByText("历史价格 · 假设为 USD").first()).toBeVisible();
  await page
    .getByRole("textbox", { name: "描述购物需求" })
    .fill("20 元以内的吉他");
  await page.getByRole("button", { name: "发送消息" }).click();
  await expect(
    page.getByText("没有找到符合该预算的商品，可以先按品类浏览。", {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "新对话", exact: false }).click();
  await expect(
    page.getByRole("heading", { name: "今天，想找到什么好物？" }),
  ).toBeVisible();
});

test("mobile navigation and long source titles fit a narrow viewport", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?catalog=sample");
  await page.getByRole("button", { name: "打开导航", exact: true }).click();
  await page.getByRole("button", { name: "我的收藏", exact: false }).click();
  await expect(
    page.getByRole("heading", { name: "留住心动的好物" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开导航", exact: true }).click();
  await page.getByRole("button", { name: "商品发现", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: `查看${catalog[3].name}详情`, exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "关闭", exact: true }).click();
});

test("missing images have a visible fallback", async ({ page }) => {
  await page.route(first.image, (route) => route.abort());
  await page.goto("/?catalog=sample");
  await expect(page.getByText("图片暂不可用", { exact: true })).toBeVisible();
});
