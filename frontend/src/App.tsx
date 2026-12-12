import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  Check,
  ChevronRight,
  Compass,
  Database,
  Heart,
  Info,
  Menu,
  MessageSquare,
  ShoppingBag,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { CatalogView } from "@/components/catalog-view";
import { AssistantView } from "@/components/assistant-view";
import { ProductArt } from "@/components/product-art";
import { priceLabel, products, type Product } from "@/data/catalog";

type View = "discover" | "assistant" | "saved" | "evaluations";
const navigation = [
  { id: "discover", label: "商品发现", icon: Compass },
  { id: "assistant", label: "购物助手", icon: MessageSquare },
  { id: "saved", label: "我的收藏", icon: Heart },
  { id: "evaluations", label: "实验结果", icon: BarChart3 },
] as const;

function readFavorites(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem("aisleai:favorites") ?? "[]",
    );
    return Array.isArray(value)
      ? products
          .filter((product) => value.includes(product.id))
          .map((product) => product.id)
      : [];
  } catch {
    return [];
  }
}

function App() {
  const [view, setView] = useState<View>("discover");
  const [mobileNav, setMobileNav] = useState(false);
  const [favorites, setFavorites] = useState(readFavorites);
  const [compared, setCompared] = useState<string[]>([]);
  const [details, setDetails] = useState<Product | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    try {
      localStorage.setItem("aisleai:favorites", JSON.stringify(favorites));
    } catch {
      /* Favorites remain usable in memory. */
    }
  }, [favorites]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  function navigate(next: View) {
    setView(next);
    setMobileNav(false);
  }
  function openAssistant(nextPrompt = "") {
    if (nextPrompt) setPrompt(nextPrompt);
    navigate("assistant");
  }
  function toggleFavorite(id: string) {
    setFavorites((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id],
    );
  }
  function toggleCompare(id: string) {
    if (compared.includes(id))
      setCompared(compared.filter((item) => item !== id));
    else if (compared.length < 3) setCompared([...compared, id]);
    else setNotice("最多可对比 3 件商品，请先移除一个候选。");
  }
  const actions = {
    favorites,
    compared,
    onFavorite: toggleFavorite,
    onCompare: toggleCompare,
    onDetails: setDetails,
  };
  const selected = products.filter((product) => compared.includes(product.id));

  return (
    <div className="min-h-svh bg-[#fafbf9]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-white focus:p-3"
      >
        跳转到主要内容
      </a>
      {mobileNav && (
        <button
          aria-label="关闭导航遮罩"
          className="fixed inset-0 z-30 bg-black/25 md:hidden"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-56 flex-col border-r bg-white px-4 py-6 transition-transform md:visible md:translate-x-0 ${mobileNav ? "visible translate-x-0" : "invisible -translate-x-full"}`}
        onKeyDown={(event) => {
          if (event.key === "Escape") setMobileNav(false);
        }}
        aria-label="侧边导航"
      >
        <div className="mb-9 flex items-center justify-between px-2">
          <button
            onClick={() => navigate("discover")}
            className="flex items-center gap-2.5"
            aria-label="AisleAI 首页"
          >
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
              <ShoppingBag className="size-4.5" />
            </span>
            <span className="text-xl font-semibold tracking-tight">
              AisleAI<span className="text-primary">.</span>
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            onClick={() => setMobileNav(false)}
            aria-label="关闭导航"
          >
            <X />
          </Button>
        </div>
        <p className="mb-3 px-3 text-[10px] font-medium tracking-[.18em] text-stone-400">
          你的购物空间
        </p>
        <nav className="space-y-1.5">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => navigate(id)}
              aria-current={view === id ? "page" : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-[13px] transition-colors ${view === id ? "bg-[#eaf2eb] font-semibold text-[#24583d]" : "text-stone-500 hover:bg-stone-50 hover:text-stone-900"}`}
            >
              <Icon className="size-4" strokeWidth={view === id ? 2 : 1.7} />
              {label}
              {id === "saved" && (
                <span className="ml-auto grid size-5 place-items-center rounded-md bg-stone-100 text-[10px] text-stone-500">
                  {favorites.length}
                </span>
              )}
              {id === "assistant" && (
                <span className="ml-auto rounded border border-stone-200 px-1 text-[9px] leading-4">
                  DEMO
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-5 pt-8">
          <div className="rounded-xl border bg-[#fafbf9] p-3.5">
            <Sparkles className="mb-3 size-4 text-primary" />
            <p className="text-xs font-semibold">每一份推荐，都有依据</p>
            <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
              看清商品来源，了解选择理由，
              <br />
              再做自己的决定。
            </p>
            <button
              className="mt-3 flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              onClick={() => openAssistant()}
            >
              试试购物助手
              <ArrowRight className="size-3" />
            </button>
          </div>
          <Separator />
          <div className="flex items-center gap-2.5 px-2">
            <span className="grid size-8 place-items-center rounded-full border bg-stone-50 text-xs font-medium text-stone-500">
              A
            </span>
            <div>
              <p className="text-xs font-medium">我的工作空间</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                本地演示 · v0.1
              </p>
            </div>
          </div>
        </div>
      </aside>

      <div className="md:ml-56">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b bg-white/95 px-5 backdrop-blur sm:px-8">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              onClick={() => setMobileNav(true)}
              aria-label="打开导航"
            >
              <Menu />
            </Button>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              工作空间
            </span>
            <ChevronRight className="hidden size-3 text-stone-300 sm:block" />
            <span className="text-xs font-medium">
              {navigation.find((item) => item.id === view)?.label}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 rounded-full border bg-stone-50 px-2.5 py-1 text-[10px] text-stone-500">
              <span className="size-1.5 rounded-full bg-amber-500" />
              演示模式
            </span>
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              找到好物，也找到更好的日常
            </span>
          </div>
        </header>
        <main
          id="main"
          className={`mx-auto max-w-[1320px] px-5 py-7 sm:px-8 lg:px-10 ${selected.length && (view === "discover" || view === "saved") ? "pb-32" : "pb-10"}`}
        >
          {(view === "discover" || view === "saved") && (
            <CatalogView
              key={view}
              savedOnly={view === "saved"}
              onAssistant={openAssistant}
              {...actions}
            />
          )}
          <div hidden={view !== "assistant"}>
            <AssistantView
              draft={prompt}
              setDraft={setPrompt}
              onDetails={setDetails}
            />
          </div>
          {view === "evaluations" && (
            <div className="animate-page-in space-y-7">
              <div>
                <div className="eyebrow">MEASURE WHAT MATTERS</div>
                <h1 className="page-heading">用结果，验证每一次改进。</h1>
                <p className="mt-2 text-sm leading-7 text-muted-foreground">
                  从检索质量到任务成功率，记录真正发生的变化。
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {[
                  {
                    label: "当前演示目录",
                    value: String(products.length),
                    note: "件历史商品样本",
                    icon: Database,
                  },
                  {
                    label: "真实评估报告",
                    value: "—",
                    note: "尚未接入评估服务",
                    icon: BarChart3,
                  },
                  {
                    label: "Agent 运行轨迹",
                    value: "—",
                    note: "尚未接入 Agent 服务",
                    icon: MessageSquare,
                  },
                ].map(({ label, value, note, icon: Icon }) => (
                  <Card key={label} className="shadow-none">
                    <CardContent className="pt-1">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        {label}
                        <Icon className="size-4" />
                      </div>
                      <p className="mt-5 text-3xl font-semibold">{value}</p>
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        {note}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
              <Card className="shadow-none">
                <CardContent className="py-8">
                  <div className="mx-auto flex max-w-md flex-col items-center text-center">
                    <span className="mb-5 rounded-2xl bg-stone-100 p-4">
                      <BarChart3 className="size-7 text-stone-500" />
                    </span>
                    <h2 className="text-lg font-semibold">
                      等待第一份真实评估
                    </h2>
                    <p className="mt-3 text-sm leading-7 text-muted-foreground">
                      接入服务后，这里将展示
                      Recall、NDCG、任务成功率与延迟。当前没有实验数据，因此不展示模拟成绩。
                    </p>
                    <Button
                      className="mt-6"
                      variant="outline"
                      onClick={() => navigate("discover")}
                    >
                      先体验商品发现
                      <ArrowRight />
                    </Button>
                  </div>
                </CardContent>
              </Card>
              <p className="flex items-start gap-2 text-xs leading-6 text-muted-foreground">
                <Info className="mt-1 size-3.5 shrink-0" />
                界面演示和模型能力评估分开记录，商品筛选演示不代表检索模型或
                Agent 的实际效果。
              </p>
            </div>
          )}
        </main>
      </div>

      {notice && (
        <div
          role="status"
          className="fixed right-4 bottom-24 z-50 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl border bg-white p-4 text-xs shadow-lg"
        >
          <Info className="size-4 shrink-0 text-primary" />
          {notice}
          <button onClick={() => setNotice("")} aria-label="关闭提示">
            <X className="size-4" />
          </button>
        </div>
      )}
      {selected.length > 0 && (view === "discover" || view === "saved") && (
        <div
          className="fixed right-4 bottom-5 left-4 z-20 mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl border bg-white/95 p-3 shadow-xl backdrop-blur md:left-60"
          aria-label="商品对比栏"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-emerald-50 text-primary">
              <ArrowLeftRight className="size-4" />
            </span>
            <div>
              <p className="text-xs font-semibold">
                已选 {selected.length} / 3 件商品
              </p>
              <p className="mt-1 hidden max-w-xs truncate text-[10px] text-muted-foreground sm:block">
                {selected.map((product) => product.name).join(" · ")}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCompared([])}>
              清空
            </Button>
            <Button
              size="sm"
              disabled={selected.length < 2}
              onClick={() => setCompareOpen(true)}
            >
              开始对比
              <ArrowRight />
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(details)}
        onOpenChange={(open) => {
          if (!open) setDetails(null);
        }}
      >
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{details?.name ?? "商品详情"}</DialogTitle>
            <DialogDescription>
              Amazon Reviews 2023 历史商品记录 · 不代表当前在售
            </DialogDescription>
          </DialogHeader>
          {details && (
            <>
              <ProductArt product={details} className="h-48! rounded-lg" />
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-base font-semibold">
                    {priceLabel(details.price, details.currency)}
                  </p>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    {details.price === null
                      ? "原始记录未提供价格"
                      : "原始历史价格 · 非实时售价"}
                  </p>
                </div>
                <Badge variant="secondary">{details.category}</Badge>
              </div>
              <Tabs defaultValue="description">
                <TabsList>
                  <TabsTrigger value="description">商品信息</TabsTrigger>
                  <TabsTrigger value="source">数据来源</TabsTrigger>
                </TabsList>
                <TabsContent value="description" className="mt-3">
                  <p className="whitespace-pre-line text-xs leading-7 text-muted-foreground">
                    {details.description}
                  </p>
                  <dl className="mt-4 space-y-2">
                    {details.specs.map(([label, value]) => (
                      <div
                        key={label}
                        className="flex justify-between gap-4 border-b pb-2 text-xs"
                      >
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="max-w-[60%] break-words text-right">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </TabsContent>
                <TabsContent
                  value="source"
                  className="mt-3 break-words rounded-lg bg-muted p-4 text-xs leading-7"
                >
                  <p>数据集：{details.source.dataset}</p>
                  <p>商品 ID：{details.id}</p>
                  <p>源文件分类：{details.source.category}</p>
                  <p>原始主分类：{details.source.mainCategory ?? "未知"}</p>
                  <p>数据版本：{details.source.revision}</p>
                  <p>
                    记录位置：{details.source.metadataFile} · 第{" "}
                    {details.source.metadataLine} 行
                  </p>
                  <a
                    href={details.source.imageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline"
                  >
                    查看原始图片
                  </a>
                  <p>
                    图片、名称和参数按同一商品 ID
                    对齐；当前售价、库存和未列出的参数：未知。
                  </p>
                </TabsContent>
              </Tabs>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  className="flex-1"
                  onClick={() => toggleCompare(details.id)}
                >
                  {compared.includes(details.id) ? (
                    <Check />
                  ) : (
                    <ArrowLeftRight />
                  )}
                  {compared.includes(details.id) ? "移出对比" : "加入对比"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => toggleFavorite(details.id)}
                >
                  <Heart
                    className={
                      favorites.includes(details.id)
                        ? "fill-rose-500 text-rose-500"
                        : ""
                    }
                  />
                  {favorites.includes(details.id) ? "已收藏" : "收藏商品"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>比较商品，找到适合你的选择</DialogTitle>
            <DialogDescription>
              以下来自历史商品样本，仅比较已知字段，不推断缺失属性。
            </DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <caption className="sr-only">演示商品属性对比</caption>
              <thead>
                <tr>
                  <th className="w-20 py-3 font-medium text-muted-foreground">
                    商品
                  </th>
                  {selected.map((product) => (
                    <th key={product.id} className="p-2 font-semibold">
                      <ProductArt
                        product={product}
                        className="mb-3 h-24! rounded-lg"
                      />
                      {product.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  [
                    "价格",
                    ...selected.map((product) =>
                      priceLabel(product.price, product.currency),
                    ),
                  ],
                  ["品类", ...selected.map((product) => product.category)],
                  [
                    "特点",
                    ...selected.map((product) => product.tags.join(" / ")),
                  ],
                  [
                    "数据来源",
                    ...selected.map((product) => product.source.dataset),
                  ],
                  ["真实库存", ...selected.map(() => "未知")],
                ].map(([label, ...values]) => (
                  <tr key={label} className="border-t">
                    <th className="py-4 font-normal text-muted-foreground">
                      {label}
                    </th>
                    {values.map((value, index) => (
                      <td key={index} className="p-2 leading-6">
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default App;
