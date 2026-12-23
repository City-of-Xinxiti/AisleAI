import { expect, test } from "@playwright/test";

test("shared accounts, campaign review and sponsored shopping", async ({
  page,
}) => {
  test.skip(!process.env.AISLE_TEST_ADMIN, "Temporary commerce stack");
  await page.goto("/admin");
  await page.getByRole("button", { name: "登录" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("邮箱").fill(process.env.AISLE_TEST_ADMIN!);
  await dialog.getByLabel("密码").fill(process.env.AISLE_TEST_PASSWORD!);
  await dialog.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByText("运营概览")).toBeVisible();
  await page.getByText("新建计划").click();
  for (const [k, v] of Object.entries({
    name: "浏览器测试",
    product_id: "guitar",
    bid: "2",
    hourly: "8",
    daily: "10",
  })) {
    await page.locator('input[name="' + k + '"]').fill(v);
  }
  await page.getByText("保存计划").click();
  const campaign = page.locator("article").filter({ hasText: "浏览器测试" });
  await campaign.getByText("通过", { exact: true }).click();
  await expect(campaign).toContainText("已启用");
  await page.getByText("← 购物首页").click();
  await page.getByLabel("搜索商品", { exact: true }).fill("guitar");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const sponsored = page.locator(".shop-card").filter({ hasText: "广告" });
  await expect(sponsored).toHaveCount(1);
  await sponsored.scrollIntoViewIfNeeded();
  await sponsored.getByText("已收藏", { exact: true }).click();
  await sponsored.getByText("收藏", { exact: true }).click();
  await expect(sponsored.getByText("已收藏")).toBeVisible();
  await page.reload();
  await expect(page.getByText(/我的收藏/).first()).toContainText("1");
  await page.getByRole("button", { name: "我的账号" }).click();
  await dialog.getByText("退出登录").click();
  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
  await page.getByRole("button", { name: "登录" }).click();
  await dialog.getByText("使用邮箱注册").click();
  await dialog
    .getByLabel("邮箱")
    .fill("shopper-" + Date.now() + "@example.org");
  await dialog.getByLabel("密码").fill("test-password-12345");
  await dialog.getByRole("button", { name: "注册", exact: true }).click();
  await expect(page.getByRole("button", { name: "我的账号" })).toBeVisible();
  await expect(page.getByText(/我的收藏/).first()).not.toContainText("1");
});
