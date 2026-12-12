import { useState } from "react";
import {
  ArrowRight,
  Heart,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ProductCard, type ProductActions } from "@/components/product-card";
import {
  canSortPrice,
  categories,
  searchCatalog,
  type Category,
} from "@/data/catalog";

type Props = ProductActions & {
  savedOnly: boolean;
  onAssistant: (prompt?: string) => void;
};

export function CatalogView({ savedOnly, onAssistant, ...actions }: Props) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("全部");
  const [budget, setBudget] = useState("");
  const [sort, setSort] = useState("default");
  const [showFilters, setShowFilters] = useState(false);
  const [budgetError, setBudgetError] = useState("");
  const maxPrice = budget === "" ? Infinity : Number(budget);
  const results = searchCatalog(
    query,
    category,
    budget === ""
      ? Infinity
      : Number.isFinite(maxPrice) && maxPrice >= 0
        ? maxPrice
        : -1,
  )
    .filter((product) => !savedOnly || actions.favorites.includes(product.id))
    .sort((a, b) =>
      sort === "low"
        ? (a.currency === "USD" ? (a.price ?? Infinity) : Infinity) -
          (b.currency === "USD" ? (b.price ?? Infinity) : Infinity)
        : sort === "high"
          ? (b.currency === "USD" ? (b.price ?? -Infinity) : -Infinity) -
            (a.currency === "USD" ? (a.price ?? -Infinity) : -Infinity)
          : 0,
    );
  const filtered = Boolean(query || category !== "全部" || budget);
  function reset() {
    setDraft("");
    setQuery("");
    setCategory("全部");
    setBudget("");
    setBudgetError("");
  }

  return (
    <div className="animate-page-in space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">
            {savedOnly ? "YOUR COLLECTION" : "CURATED FOR YOUR EVERYDAY"}
          </div>
          <h1 className="page-heading">
            {savedOnly ? "留住心动的好物" : "发现好物，从你的需求开始。"}
          </h1>
          <p className="mt-2.5 text-sm leading-6 text-muted-foreground">
            {savedOnly
              ? "把喜欢的选择放在一起，再慢慢做决定。"
              : "少一点漫无目的的浏览，多一点恰到好处的选择。"}
          </p>
        </div>
        <Badge
          variant="outline"
          className="gap-1.5 border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800"
        >
          <span className="size-1.5 rounded-full bg-emerald-600" />
          Amazon 历史商品样本
        </Badge>
      </div>

      {!savedOnly && (
        <section
          className="grid overflow-hidden rounded-2xl border border-[#dce5dc] bg-[#eef3ed] lg:grid-cols-[1fr_310px]"
          aria-label="购物灵感"
        >
          <div className="px-6 py-7 sm:px-8">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/65 px-2.5 py-1 text-[11px] text-emerald-900">
              <Sparkles className="size-3" />
              让选择，简单一点
            </span>
            <h2 className="mt-4 text-2xl leading-relaxed font-semibold tracking-tight text-[#233b31]">
              好物不必难找，
              <br />
              适合你的才刚刚好。
            </h2>
            <p className="mt-2 text-xs leading-6 text-[#64756a]">
              从日常护理，到一件心仪的乐器。
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {["洁面", "制冰机", "吉他"].map((word) => (
                <button
                  key={word}
                  onClick={() => {
                    setDraft(word);
                    setQuery(word);
                    setCategory("全部");
                  }}
                  className="rounded-full border border-emerald-900/10 bg-white/75 px-3 py-1.5 text-xs text-emerald-950 transition-colors hover:bg-white"
                >
                  {word}
                  <ArrowRight className="ml-2 inline size-3" />
                </button>
              ))}
            </div>
          </div>
          <div className="m-4 flex flex-col justify-center rounded-xl border border-white/80 bg-white/70 p-5 lg:m-5 lg:ml-0">
            <div className="mb-3 flex items-center gap-2">
              <span className="rounded-lg bg-emerald-900 p-2 text-white">
                <Sparkles className="size-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">不确定怎么选？</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">
                  让购物助手帮你缩小范围
                </p>
              </div>
            </div>
            <button
              onClick={() => onAssistant("推荐一把吉他")}
              className="rounded-lg border border-dashed bg-white p-3 text-left text-xs leading-6 text-stone-600 hover:border-emerald-600"
            >
              “想看看吉他，有哪些候选？”
              <ArrowUp />
            </button>
            <Button onClick={() => onAssistant()} className="mt-3 w-full">
              和助手聊聊
              <ArrowRight />
            </Button>
          </div>
        </section>
      )}

      <section aria-label="商品搜索与筛选" className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(draft.trim());
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted-foreground" />
            <Input
              aria-label="搜索商品"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="搜索商品、品类，或描述你的需求…"
              className="h-10 bg-white pl-10"
            />
          </div>
          <Button type="submit" className="h-10 px-5">
            搜索
          </Button>
          <Button
            type="button"
            variant={showFilters ? "secondary" : "outline"}
            className="h-10 bg-white"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
          >
            <SlidersHorizontal />
            <span className="hidden sm:inline">筛选</span>
            {budget && <span className="size-1.5 rounded-full bg-primary" />}
          </Button>
        </form>
        {showFilters && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-4">
            <label htmlFor="budget" className="text-xs font-medium">
              最高预算（USD）
            </label>
            <Input
              id="budget"
              type="number"
              min="0"
              step="0.01"
              value={budget}
              aria-invalid={Boolean(budgetError)}
              onChange={(event) => {
                const value = event.target.value;
                setBudget(value);
                setBudgetError(
                  value !== "" && Number(value) < 0 ? "预算不能小于 0" : "",
                );
              }}
              placeholder="不限预算"
              className="w-36"
            />
            {budgetError && (
              <span className="text-xs text-destructive" role="alert">
                {budgetError}
              </span>
            )}
            <span className="text-xs text-muted-foreground">
              样本未提供明确币种，无法确认 USD 预算匹配；未知价格不会通过筛选。
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="flex flex-wrap gap-1.5" aria-label="商品品类">
            {categories.map((item) => (
              <Button
                key={item}
                size="sm"
                variant={category === item ? "default" : "ghost"}
                onClick={() => setCategory(item)}
                aria-pressed={category === item}
                className="rounded-full px-4"
              >
                {item}
              </Button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            排序
            <select
              aria-label="商品排序"
              className="rounded-md border bg-white px-2 py-1.5 text-foreground outline-primary"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              <option value="default">默认顺序</option>
              <option value="low" disabled={!canSortPrice}>
                价格从低到高{!canSortPrice && "（缺少币种）"}
              </option>
              <option value="high" disabled={!canSortPrice}>
                价格从高到低{!canSortPrice && "（缺少币种）"}
              </option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground" role="status">
            {query ? `“${query}” · ` : ""}共 {results.length} 件
            {savedOnly ? "已收藏的" : "历史样本"}商品
          </p>
          {filtered && (
            <Button variant="ghost" size="xs" onClick={reset}>
              <X />
              清除筛选
            </Button>
          )}
        </div>
        {results.length ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {results.map((product) => (
              <ProductCard key={product.id} product={product} {...actions} />
            ))}
          </div>
        ) : (
          <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed bg-white p-6 text-center">
            <span className="mb-4 rounded-full bg-muted p-3">
              {savedOnly ? (
                <Heart className="size-5 text-muted-foreground" />
              ) : (
                <Search className="size-5 text-muted-foreground" />
              )}
            </span>
            <h2 className="font-semibold">
              {savedOnly && !actions.favorites.length
                ? "还没有收藏的商品"
                : "没有找到符合条件的商品"}
            </h2>
            <p className="mt-2 max-w-sm text-xs leading-6 text-muted-foreground">
              {savedOnly && !actions.favorites.length
                ? "在商品卡片上点一下爱心，喜欢的商品就会出现在这里。"
                : "试试更短的关键词，或调整品类和预算。我们不会自动放宽你的筛选条件。"}
            </p>
            {filtered && (
              <Button variant="outline" className="mt-4" onClick={reset}>
                清除筛选
              </Button>
            )}
          </div>
        )}
      </section>
      <p className="border-t pt-4 text-[11px] leading-6 text-muted-foreground">
        商品图片、名称与属性来自 Amazon Reviews 2023
        历史数据集；原始分类可能存在噪声，历史价格不代表当前售价，库存未知。
      </p>
    </div>
  );
}

function ArrowUp() {
  return (
    <ArrowRight className="float-right mt-1 size-4 -rotate-45 text-emerald-700" />
  );
}
