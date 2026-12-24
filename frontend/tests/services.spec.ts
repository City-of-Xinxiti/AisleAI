import { expect, test } from "@playwright/test";

const product = {
  product_id: "fixture/1",
  title: "接口测试商品",
  description: [],
  features: [],
  average_rating: 4.5,
  rating_number: 100,
  price: 20,
  currency: "USD",
  images: [],
  score: null,
  source: { dataset: "工程 fixture", record_id: "record-1", url: null },
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/rank/v1/recommendations?**", (route) =>
    route.fulfill({ json: { catalog_id: "fixture-v1", items: [] } }),
  );
  await page.route("**/api/rank/v1/events", (route) =>
    route.fulfill({ json: { recorded: true } }),
  );
  await page.route("**/api/*/healthz", (route) =>
    route.fulfill({ json: { status: "ok", implementation: "skeleton" } }),
  );
});

test("search maps parameters, displays API products and loads details", async ({
  page,
}) => {
  await page.route("**/api/rank/v1/products/search?**", async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("q")).toBe("耳机");
    expect(url.searchParams.get("max_price")).toBe("50");
    expect(url.searchParams.get("currency")).toBe("USD");
    await route.fulfill({
      json: {
        catalog_id: "fixture-v1",
        items: [product],
        warnings: ["工程测试数据"],
      },
    });
  });
  await page.route("**/api/rank/v1/products/fixture%2F1**", (route) =>
    route.fulfill({
      json: {
        catalog_id: "fixture-v1",
        item: { ...product, title: "详情接口商品" },
        warnings: [],
      },
    }),
  );
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await page.getByLabel("最高预算（USD）").fill("50");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByText(product.title, { exact: true })).toBeVisible();
  await expect(page.getByText(/来源：/)).toHaveCount(0);
  await page.getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("详情接口商品");
  await expect(page.getByRole("dialog").getByText(/来源：/)).toBeHidden();
  await page.getByRole("dialog").getByText("来源信息", { exact: true }).click();
  await expect(page.getByRole("dialog").getByText(/来源：/)).toBeVisible();
});

test("catalog without currencies keeps rating filters and local favorites", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route("**/api/rank/v1/recommendations?**", (route) =>
    route.fulfill({ json: { catalog_id: "example", price_currencies: [], items: [] } }),
  );
  await page.route("**/api/rank/v1/events", (route) =>
    route.fulfill({ status: 409, json: {} }),
  );
  await page.route("**/api/rank/v1/products/search?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("min_rating")).toBe("4");
    expect(params.has("currency")).toBe(false);
    expect(params.has("max_price")).toBe(false);
    return route.fulfill({ json: {
      catalog_id: "example", price_currencies: [], items: [{ ...product, currency: null }],
    } });
  });
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await expect(page.getByText("暂时无法按价格筛选")).toBeVisible();
  await expect(page.getByLabel("预算币种")).toHaveCount(0);
  await expect(page.locator('option[value="price_asc"]')).toHaveCount(0);
  await page.getByLabel("最低评分").fill("4");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByRole("button", { name: "收藏", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "已收藏" }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("catalog with a single currency uses it for the budget", async ({ page }) => {
  await page.route("**/api/rank/v1/recommendations?**", (route) =>
    route.fulfill({ json: { catalog_id: "example", price_currencies: ["JPY"], items: [] } }),
  );
  await page.route("**/api/rank/v1/products/search?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("currency")).toBe("JPY");
    expect(params.get("max_price")).toBe("5000");
    return route.fulfill({ json: { catalog_id: "example", items: [{ ...product, currency: "JPY" }] } });
  });
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await page.getByLabel("最高预算（JPY）").fill("5000");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByText(product.title, { exact: true })).toBeVisible();
  await expect(page.getByText(/假设为/)).toHaveCount(0);
});

test("assumed USD is labeled on cards and details", async ({ page }) => {
  const item = { ...product, currency_assumed: true };
  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.fulfill({ json: { catalog_id: "example", price_currencies: ["USD"], items: [item] } }),
  );
  await page.route("**/api/rank/v1/products/fixture%2F1**", (route) =>
    route.fulfill({ json: { catalog_id: "example", item } }),
  );
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByText("历史价格 · 假设为 USD")).toBeVisible();
  await page.getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("历史价格 · 假设为 USD");
});

test("API images retain views and choose card/detail sizes with fallback", async ({
  page,
}) => {
  const images = [
    {
      variant: "PT01",
      thumb: "https://images.example.test/side-thumb.jpg",
      large: "https://images.example.test/side-large.jpg",
      hi_res: null,
    },
    {
      variant: "MAIN",
      thumb: "https://images.example.test/main-thumb.jpg",
      large: "https://images.example.test/main-large.jpg",
      hi_res: "https://images.example.test/main-hires.jpg",
    },
  ];
  await page.route("https://images.example.test/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
    }),
  );
  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.fulfill({
      json: {
        catalog_id: "image-fixture",
        items: [{ ...product, images }],
        warnings: [],
      },
    }),
  );
  await page.route("**/api/rank/v1/products/fixture%2F1**", (route) =>
    route.fulfill({
      json: {
        catalog_id: "image-fixture",
        item: {
          ...product,
          images,
          features: ["轻量耳罩"],
          description: ["可折叠收纳"],
        },
        warnings: [],
      },
    }),
  );
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("img", { name: product.title })).toHaveAttribute(
    "src",
    images[1].large,
  );
  await page.getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveAttribute(
    "src",
    images[1].hi_res,
  );
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "下一张" }).click();
  await expect(dialog.getByRole("img")).toHaveAttribute("src", images[0].large);
  await dialog.getByRole("button", { name: "第 1 张商品图" }).click();
  await expect(dialog.getByRole("img")).toHaveAttribute("src", images[1].hi_res);
  await expect(dialog.getByText("轻量耳罩")).toBeVisible();
  await dialog.getByRole("tab", { name: "商品介绍" }).click();
  await expect(dialog.getByText("可折叠收纳")).toBeVisible();
  await dialog.getByRole("tab", { name: "来源信息" }).click();
  await expect(dialog.getByText(/来源：/)).toBeVisible();
  await page.route("**/api/rank/v1/events", (route) =>
    route.fulfill({ json: { recorded: true } }),
  );
  await dialog.getByRole("button", { name: "收藏商品" }).click();
  await expect(dialog.getByRole("button", { name: "已收藏" })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "已收藏" })).toBeVisible();

  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.fulfill({
      json: {
        catalog_id: "image-fixture",
        items: [
          { ...product, images: [{ ...images[1], large: null, hi_res: null }] },
        ],
        warnings: [],
      },
    }),
  );
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("img", { name: product.title })).toHaveAttribute(
    "src",
    images[1].thumb,
  );
});

test("501, empty results, validation and network failures are distinct", async ({
  page,
}) => {
  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.fulfill({
      status: 501,
      json: { error: { code: "not_implemented" }, request_id: "rank-test-id" },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("请输入搜索关键词");
  await page.getByLabel("搜索商品", { exact: true }).fill("耳机");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("该功能准备中");
  await expect(page.getByRole("alert")).not.toContainText("rank-test-id");
  await expect(
    page.getByText("没有找到符合条件的商品。", { exact: true }),
  ).toHaveCount(0);
  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.fulfill({ json: { catalog_id: "empty", items: [], warnings: [] } }),
  );
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(
    page.getByText("没有找到符合条件的商品。", { exact: true }),
  ).toBeVisible();
  await page.route("**/api/rank/v1/products/search?**", (route) =>
    route.abort(),
  );
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("连接中断");
});

test("group expansion keeps submitted filters and default pagination stays independent", async ({
  page,
}) => {
  const members = Array.from({ length: 5 }, (_, index) => ({
    ...product,
    product_id: "GROUP",
    title: `分组记录 ${index + 1}`,
    source: { ...product.source, record_id: String(index + 1) },
  }));
  await page.route("**/api/rank/v1/products/search?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("q")).toBe("guitar");
    expect(params.get("top_k")).toBe("12");
    expect(params.get("max_price")).toBe("50");
    expect(params.get("currency")).toBe("USD");
    const expanded = params.get("group_id") === "GROUP";
    const secondPage = params.get("page") === "2";
    await route.fulfill({
      json: {
        catalog_id: "group-fixture",
        query: "guitar",
        warnings: [],
        items: expanded
          ? members
          : secondPage
            ? [{ ...product, title: "第二页商品" }]
            : members.slice(0, 2),
        groups:
          expanded || !secondPage
            ? [{ product_id: "GROUP", total_matches: 5 }]
            : [],
        page: secondPage ? 2 : 1,
        has_more: !expanded && !secondPage,
        total_matches: 6,
        total_groups: 2,
        visible_total: expanded ? 5 : 3,
      },
    });
  });
  await page.goto("/");
  await page.getByLabel("搜索商品", { exact: true }).fill("guitar");
  await page.getByLabel("最高预算（USD）").fill("50");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.getByText("分组记录 3", { exact: true })).toHaveCount(0);
  await page.getByLabel("搜索商品", { exact: true }).fill("unsubmitted draft");
  await page
    .getByRole("button", { name: "展开更多（3）", exact: true })
    .click();
  await expect(page.getByText("分组记录 3", { exact: true })).toBeVisible();
  await expect(page.getByText("分组记录 1", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "收起", exact: true }).click();
  await expect(page.getByText("分组记录 3", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.getByText("第二页商品", { exact: true })).toBeVisible();
});

test("chat sends session IDs and new conversation clears the session", async ({
  page,
}) => {
  const requests: object[] = [];
  await page.route("**/api/pilot/v1/chat", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        session_id: "session-1",
        reply: "来自测试接口的回复",
        products: [],
        warnings: [],
      },
    });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "购物助手", exact: false })
    .first()
    .click();
  for (const [index, message] of ["你好", "继续"].entries()) {
    await page.getByLabel("描述购物需求").first().fill(message);
    await page
      .getByRole("button", { name: "发送消息", exact: true })
      .first()
      .click();
    await expect(
      page.getByText("来自测试接口的回复", { exact: true }),
    ).toHaveCount(index + 1);
  }
  expect(requests).toEqual([
    { message: "你好" },
    { message: "继续", session_id: "session-1" },
  ]);
  await page
    .getByRole("button", { name: "新对话", exact: true })
    .first()
    .click();
  await page.getByLabel("描述购物需求").first().fill("重新开始");
  await page
    .getByRole("button", { name: "发送消息", exact: true })
    .first()
    .click();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2]).toEqual({ message: "重新开始" });
});

test("chat displays a concise availability message", async ({ page }) => {
  await page.route("**/api/pilot/v1/chat", (route) =>
    route.fulfill({ status: 501, json: { request_id: "pilot-test-id" } }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "购物助手", exact: false })
    .first()
    .click();
  await page.getByLabel("描述购物需求").first().fill("推荐吉他");
  await page
    .getByRole("button", { name: "发送消息", exact: true })
    .first()
    .click();
  await expect(page.getByRole("alert")).toContainText("该功能准备中");
});

test("suggested search replaces an empty query and retains filters", async ({page}) => {
  await page.route("**/api/rank/v1/products/suggestions?**", route=>route.fulfill({json:{suggestions:["咖啡滤纸"]}}));
  await page.route("**/api/rank/v1/products/search?**", route=>{
    const params=new URL(route.request().url()).searchParams;
    const empty=params.get("q")==="咖啡机";
    expect(params.get("page")).toBe("1");
    expect(params.get("max_price")).toBe("50");
    return route.fulfill({json:{catalog_id:"coffee",items:empty?[]:[product],warnings:[],suggestions:empty?["咖啡滤纸"]:[]}});
  });
  await page.goto("/");
  const box=page.getByLabel("搜索商品",{exact:true});
  await box.fill("咖啡机");
  await page.getByLabel(/最高预算/).first().fill("50");
  await page.getByRole("button",{name:"搜索",exact:true}).click();
  await expect(page.getByText("没有找到符合条件的商品。")).toBeVisible();
  await page.getByRole("button",{name:"咖啡滤纸"}).click();
  await expect(box).toHaveValue("咖啡滤纸");
  await expect(page.getByText(product.title).first()).toBeVisible();
});

test("chat streams messages, cards and a recoverable error in the same session", async ({ page }) => {
  const requests: { message: string; session_id?: string }[] = [];
  const visitors = new Set<string>();
  const events: Record<string, unknown>[] = [];
  await page.route("**/api/rank/v1/events", async (route) => {
    events.push(route.request().postDataJSON());
    await route.fulfill({json: {recorded:true}});
  });
  await page.route("**/api/pilot/v1/chat", async (route) => {
    const request = route.request();
    requests.push(request.postDataJSON());
    expect(request.headers().accept).toContain("text/event-stream");
    visitors.add(request.headers()["x-aisle-visitor"]);
    const frames = requests.length === 1
      ? [
          ["status", { text: "正在比较候选商品" }],
          ["delta", { text: "适合" }],
          ["delta", { text: "近距离收音。" }],
          ["products", { items: [product] }],
          ["done", { session_id: "sse-1", trace_id: "trace-1", request_id: "list-1", warnings: [] }],
        ]
      : [["error", { message: "请求超时，请重试。" }]];
    await route.fulfill({
      contentType: "text/event-stream; charset=utf-8",
      body: frames.map(([event, data]) =>
        `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`
      ).join(""),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "购物助手" }).first().click();
  const send = async (text: string) => {
    await page.getByLabel("描述购物需求").first().fill(text);
    await page.getByRole("button", { name: "发送消息", exact: true }).first().click();
  };
  await send("找麦克风");
  await expect(page.getByText("适合近距离收音。", { exact: true })).toBeVisible();
  await expect(page.getByText(product.title, { exact: true }).first()).toBeVisible();
  await expect.poll(() => events.some((e) => e.kind === "impression" && e.request_id === "list-1" && e.session_id === "sse-1" && e.trace_id === "trace-1" && e.position === 1)).toBeTruthy();
  await send("第一款怎么样");
  await expect(page.getByRole("alert")).toContainText("请求超时，请重试。");
  expect(requests[1].session_id).toBe("sse-1");
  expect([...visitors]).toEqual([expect.stringMatching(/^[\da-f-]{36}$/i)]);
});

test("detail dwell counts visible time and reports once", async ({ page }) => {
  const views: Record<string,unknown>[]=[];
  await page.route("**/api/rank/v1/events", async route => {
    const data=route.request().postDataJSON();
    if(data.kind==="view")views.push(data);
    await route.fulfill({json:{recorded:true}});
  });
  await page.route("**/api/rank/v1/products/search?**", r => r.fulfill({json:{catalog_id:"v",request_id:"list-dwell",items:[product]}}));
  await page.route("**/api/rank/v1/products/fixture%2F1**", r => r.fulfill({json:{catalog_id:"v",item:product,warnings:[]}}));
  await page.goto("/");
  await page.getByLabel("搜索商品",{exact:true}).fill("耳机");
  await page.getByRole("button",{name:"搜索",exact:true}).click();
  await page.getByRole("button",{name:"查看详情",exact:true}).click();
  await expect(page.getByRole("dialog")).toContainText(product.title);
  await page.evaluate(()=>{
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document,"hidden",{configurable:true,value:false});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.keyboard.press("Escape");
  await expect.poll(()=>views.length).toBe(1);
  expect(views[0]).toMatchObject({request_id:"list-dwell",position:1,product_id:product.product_id});
  expect(Number(views[0].dwell_ms)).toBeGreaterThan(0);
});

test("error reports omit content and collapse repeated errors",async({page})=>{
  const reports:Record<string,unknown>[]=[];
  await page.route("**/api/rank/v1/client-errors",async r=>{
    reports.push(r.request().postDataJSON());
    await r.fulfill({json:{recorded:true}});
  });
  await page.goto("/");
  await page.getByLabel("搜索商品",{exact:true}).waitFor();
  await page.evaluate(()=>{
    for(let i=0;i<2;i++)window.dispatchEvent(new ErrorEvent("error",{error:new TypeError("private input")}));
  });
  await expect.poll(()=>reports.filter(r=>r.kind==="script").length).toBe(1);
  expect(JSON.stringify(reports)).not.toContain("private input");
});
