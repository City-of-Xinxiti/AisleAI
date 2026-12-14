import { useEffect, useRef, useState } from "react";
import {
  Search,
  Sparkles,
  ArrowUpRight,
  Heart,
  MoveRight,
  Star,
  SlidersHorizontal,
  ArrowLeft,
  ShoppingBag,
  RefreshCw,
  Headphones,
  X,
} from "lucide-react";
import "./store.css";
import { ProductDetail } from "./product-detail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogClose,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  api,
  errorMessage,
  selectProductImage,
  type ApiProduct,
  type CatalogResult,
} from "@/lib/api";
import { priceLabel } from "@/data/catalog";

type ChatReply = {
  session_id: string;
  reply: string;
  products: ApiProduct[];
  warnings: string[];
};
type Message = {
  role: string;
  content: string;
  products?: ApiProduct[];
  error?: boolean;
};

function ProductInfo({ product }: { product: ApiProduct }) {
  const imageUrl = selectProductImage(product.images, "large");
  return (
    <>
      <div className="photo">
        {imageUrl ? (
          <img
            key={imageUrl}
            src={imageUrl}
            alt={product.title}
            loading="lazy"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        ) : null}
        <ShoppingBag className="missing-photo" size={42} strokeWidth={1.2} />
      </div>
      <p className="card-title" title={product.title}>
        {product.title}
      </p>
      <p className="card-rating">
        <Star size={14} fill="currentColor" />
        {product.average_rating != null
          ? `评分 ${product.average_rating}${product.rating_number != null ? ` · ${product.rating_number} 条评价` : ""}`
          : "暂无评分"}
      </p>
      <p className="card-price">
        {priceLabel(product.price, product.currency)}
        {product.price != null && <small>历史价格</small>}
      </p>
    </>
  );
}

export function ServiceWorkspace({
  view,
  navigate,
  draft,
  setDraft,
}: {
  view: string;
  navigate: (next: "discover" | "saved" | "assistant") => void;
  draft: string;
  setDraft: (value: string) => void;
}) {
  const [visitor] = useState(() => {
    const id = localStorage.getItem("aisle-visitor") ?? crypto.randomUUID();
    localStorage.setItem("aisle-visitor", id);
    return id;
  });
  const [suggestions, setSuggestions] = useState<ApiProduct[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(
        localStorage.getItem("aisle-liked") ?? "[]",
      );
      return Array.isArray(saved)
        ? saved.filter((id) => typeof id === "string")
        : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    localStorage.setItem("aisle-liked", JSON.stringify(favorites));
  }, [favorites]);
  const [saved, setSaved] = useState<ApiProduct[]>([]);
  const [savedError, setSavedError] = useState(false);
  useEffect(() => {
    if (view !== "saved") return;
    const missing = favorites.filter(
      (id) => !saved.some((product) => product.product_id === id),
    );
    if (!missing.length) return;
    const controller = new AbortController();
    void Promise.allSettled(
      missing.map((id) =>
        api<{ item: ApiProduct }>(
          "rank",
          `/v1/products/${encodeURIComponent(id)}`,
          { signal: controller.signal },
        ),
      ),
    ).then((responses) => {
      if (controller.signal.aborted) return;
      const products = responses.flatMap((response) =>
        response.status === "fulfilled" ? [response.value.item] : [],
      );
      setSavedError(products.length !== missing.length);
      if (products.length) setSaved((prev) => [...prev, ...products]);
    });
    return () => controller.abort();
  }, [view, favorites, saved]);
  const assigned = useRef(
    new WeakMap<ApiProduct, { id: string; position: number }>(),
  );
  function bindList(data: CatalogResult) {
    const id = data.request_id;
    if (id)
      data.items.forEach((p, i) =>
        assigned.current.set(p, { id, position: i + 1 }),
      );
  }
  const [featured, setFeatured] = useState<ApiProduct[]>([]);
  const [batch, setBatch] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<CatalogResult>(
      "rank",
      "/v1/recommendations?" +
        new URLSearchParams({ user_id: visitor, top_k: "15" }),
      { signal: controller.signal },
    )
      .then((data) => {
        bindList(data);
        if (!controller.signal.aborted) setFeatured(data.items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [visitor]);
  const [suggestError, setSuggestError] = useState("");
  const [query, setQuery] = useState("");
  const [budget, setBudget] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [sort, setSort] = useState("relevance");
  const [minRating, setMinRating] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [expandedResult, setExpandedResult] = useState<CatalogResult | null>(
    null,
  );
  const [expanding, setExpanding] = useState(false);
  const [expandError, setExpandError] = useState("");
  const [result, setResult] = useState<CatalogResult | null>(null);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatting, setChatting] = useState(false);
  const [sessionId, setSessionId] = useState<string>();
  const [detail, setDetail] = useState<{
    card: ApiProduct;
    item: ApiProduct;
  } | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const searchController = useRef<AbortController | null>(null);
  const chatController = useRef<AbortController | null>(null);
  const detailController = useRef<AbortController | null>(null);
  const groupController = useRef<AbortController | null>(null);
  const submittedParams = useRef<URLSearchParams | null>(null);
  const searchLock = useRef(false);
  const chatLock = useRef(false);

  useEffect(() => {
    return () => {
      searchController.current?.abort();
      chatController.current?.abort();
      detailController.current?.abort();
      groupController.current?.abort();
    };
  }, []);

  const [completions, setCompletions] = useState<string[]>([]);
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void api<{ suggestions: string[] }>(
        "rank",
        "/v1/products/suggestions?" + new URLSearchParams({ q: query.trim() }),
        { signal: ctrl.signal },
      )
        .then((data) => {
          if (!ctrl.signal.aborted) setCompletions(data.suggestions ?? []);
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setCompletions([]);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  async function search(page = 1, term = query) {
    if (searchLock.current) return;
    if (page === 1 && !term.trim()) {
      setSearchError("请输入搜索关键词。");
      return;
    }
    if (
      page === 1 &&
      budget !== "" &&
      (!Number.isFinite(Number(budget)) || Number(budget) < 0)
    ) {
      setSearchError("预算需要是大于或等于 0 的金额。");
      return;
    }
    window.scrollTo(0, 0);
    searchLock.current = true;
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true);
    setSearchError("");
    setResult(null);
    setSuggestions([]);
    setSuggestError("");
    groupController.current?.abort();
    setExpandedId(null);
    setExpandedResult(null);
    setExpandError("");
    setExpanding(false);
    const params =
      page === 1
        ? new URLSearchParams({
            q: term.trim(),
            top_k: "12",
            sort,
            user_id: visitor,
          })
        : new URLSearchParams(submittedParams.current ?? undefined);
    if (page === 1 && budget !== "") {
      params.set("max_price", budget);
      params.set("currency", currency);
    }
    if (page === 1 && sort === "price_asc") params.set("currency", currency);
    if (page === 1 && minRating !== "") params.set("min_rating", minRating);
    params.set("page", String(page));
    submittedParams.current = params;
    try {
      const response = await api<CatalogResult>(
        "rank",
        `/v1/products/search?${params}`,
        {
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        if (response.page_strategy)
          params.set("page_strategy", response.page_strategy);
        bindList(response);
        setResult(response);
      }
    } catch (error) {
      if (!controller.signal.aborted) setSearchError(errorMessage(error));
    } finally {
      searchLock.current = false;
      setSearching(false);
    }
  }

  async function expandGroup(productId: string, page = 1) {
    groupController.current?.abort();
    if (page === 1 && expandedId === productId) {
      setExpandedId(null);
      setExpandedResult(null);
      setExpanding(false);
      return;
    }
    const controller = new AbortController();
    groupController.current = controller;
    setExpandedId(productId);
    setExpanding(true);
    setExpandError("");
    if (page === 1) setExpandedResult(null);
    const params = new URLSearchParams(submittedParams.current ?? undefined);
    params.set("group_id", productId);
    params.set("page", String(page));
    try {
      const response = await api<CatalogResult>(
        "rank",
        `/v1/products/search?${params}`,
        { signal: controller.signal },
      );
      bindList(response);
      if (!controller.signal.aborted)
        setExpandedResult((previous) =>
          page === 1
            ? response
            : {
                ...response,
                items: [...(previous?.items ?? []), ...response.items],
              },
        );
    } catch (error) {
      if (!controller.signal.aborted) setExpandError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setExpanding(false);
    }
  }

  async function send() {
    if (!draft.trim() || chatLock.current) return;
    chatLock.current = true;
    const controller = new AbortController();
    chatController.current = controller;
    const text = draft.trim();
    setDraft("");
    setChatting(true);
    setMessages((previous) => [...previous, { role: "你", content: text }]);
    try {
      const reply = await api<ChatReply>("pilot", "/v1/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          ...(sessionId ? { session_id: sessionId } : {}),
        }),
        signal: controller.signal,
      });
      setSessionId(reply.session_id);
      setMessages((previous) => [
        ...previous,
        {
          role: "AislePilot",
          content: reply.reply,
          products: reply.products,
        },
      ]);
    } catch (error) {
      if (!controller.signal.aborted)
        setMessages((previous) => [
          ...previous,
          { role: "提示", content: errorMessage(error), error: true },
        ]);
    } finally {
      chatLock.current = false;
      setChatting(false);
    }
  }

  async function suggest() {
    navigate("discover");
    window.scrollTo(0, 0);
    setSuggesting(true);
    setSuggestError("");
    try {
      const data = await api<CatalogResult>(
        "rank",
        "/v1/recommendations?" +
          new URLSearchParams({ user_id: visitor, top_k: "6" }),
      );
      bindList(data);
      setSuggestions(data.items);
      setResult(null);
      setSearchError("");
      if (!data.items.length) setSuggestError("暂时没有更多推荐。");
    } catch (error) {
      setSuggestError(errorMessage(error));
    } finally {
      setSuggesting(false);
    }
  }

  function track(
    product: ApiProduct,
    position: number,
    kind: string,
    requestId: string,
  ) {
    return api("rank", "/v1/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_id: visitor,
        product_id: product.product_id,
        event_id: crypto.randomUUID(),
        event_time: Math.floor(Date.now() / 1000),
        source_dataset: product.source.dataset,
        source_record_id: product.source.record_id,
        ...(result?.items.includes(product) &&
          submittedParams.current?.get("sort") === "relevance" && {
            catalog_id: result.catalog_id,
            experiment: result.strategy,
            search_query:
              submittedParams.current?.get("q")?.slice(0, 512) ?? undefined,
          }),
        request_id: assigned.current.get(product)?.id ?? requestId,
        position: assigned.current.get(product)?.position ?? position,
        kind,
      }),
    });
  }

  async function openDetail(product: ApiProduct) {
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setDetailOpen(true);
    setDetail(null);
    setDetailError("");
    try {
      const response = await api<{ item: ApiProduct; warnings: string[] }>(
        "rank",
        `/v1/products/${encodeURIComponent(product.product_id)}?${new URLSearchParams({ source_dataset: product.source.dataset, source_record_id: product.source.record_id })}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        setDetail({ card: product, item: response.item });
      }
    } catch (error) {
      if (!controller.signal.aborted) setDetailError(errorMessage(error));
    }
  }

  const requestIds = useRef(new WeakMap<ApiProduct[], string>());
  const exposures = useRef(
    new WeakMap<ApiProduct, { id: string; position: number }>(),
  );
  const seenCards = useRef(new WeakSet<ApiProduct>());
  async function toggleFavorite(product: ApiProduct) {
    const id = product.product_id;
    if (favorites.includes(id)) {
      setFavorites((prev) => prev.filter((key) => key !== id));
      setSaved((prev) => prev.filter((item) => item.product_id !== id));
      return;
    }
    const exposure = exposures.current.get(product)!;
    await track(product, exposure.position, "favorite", exposure.id);
    setFavorites((prev) => Array.from(new Set([...prev, id])));
    setSaved((prev) => [
      product,
      ...prev.filter((item) => item.product_id !== id),
    ]);
  }

  function renderProducts(items: ApiProduct[]) {
    const impression = (
      product: ApiProduct,
      node: HTMLDivElement | null,
      index: number,
    ) => {
      if (!node || seenCards.current.has(product)) return;
      const position = (result?.items.indexOf(product) ?? -1) + 1 || index + 1;
      const list = result?.items.includes(product) ? result.items : items;
      const id = requestIds.current.get(list) ?? crypto.randomUUID();
      requestIds.current.set(list, id);
      exposures.current.set(product, { id, position });
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (
            !node.isConnected ||
            !entry?.isIntersecting ||
            entry.intersectionRatio < 0.5 ||
            seenCards.current.has(product)
          )
            return;
          observer.disconnect();
          seenCards.current.add(product);
          void track(product, position, "impression", id).catch(() => {});
        },
        { threshold: 0.5 },
      );
      observer.observe(node);
      return () => observer.disconnect();
    };
    return (
      <div className="shop-grid">
        {items.map((product, index) => (
          <div
            className="shop-card"
            key={recordKey(product)}
            ref={(node) => impression(product, node, index)}
          >
            <ProductInfo product={product} />
            <div className="buy-actions">
              <Button
                variant="outline"
                onClick={() => {
                  void track(
                    product,
                    exposures.current.get(product)!.position,
                    "click",
                    exposures.current.get(product)!.id,
                  ).catch(() => {});
                  void openDetail(product);
                }}
              >
                查看详情
              </Button>
              <Button
                variant="outline"
                aria-pressed={favorites.includes(product.product_id)}
                onClick={() =>
                  void toggleFavorite(product).catch((error) =>
                    setSuggestError(errorMessage(error)),
                  )
                }
              >
                <Heart
                  fill={
                    favorites.includes(product.product_id)
                      ? "currentColor"
                      : "none"
                  }
                />
                {favorites.includes(product.product_id) ? "已收藏" : "收藏"}
              </Button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  const landing = !result && !searchError && !searching && !suggestions.length;
  const filters = (
    <div className="shop-filters">
      <SlidersHorizontal size={16} />
      <Input
        className="w-44"
        aria-label={`最高预算（${currency}）`}
        placeholder="最高预算"
        type="number"
        min="0"
        step="0.01"
        value={budget}
        onChange={(event) => setBudget(event.target.value)}
      />
      <select
        aria-label="预算币种"
        className="rounded-lg border bg-white px-3"
        value={currency}
        onChange={(event) => setCurrency(event.target.value)}
      >
        {["USD", "CNY", "EUR", "GBP"].map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
      <Input
        aria-label="最低评分"
        placeholder="最低评分"
        className="w-40"
        type="number"
        min="1"
        max="5"
        step="0.1"
        value={minRating}
        onChange={(event) => setMinRating(event.target.value)}
      />
      <select
        aria-label="结果排序"
        className="rounded-lg border bg-white px-3"
        value={sort}
        onChange={(event) => setSort(event.target.value)}
      >
        <option value="relevance">相关性优先</option>
        <option value="price_asc">价格从低到高</option>
        <option value="rating_desc">平均评分优先</option>
      </select>
      {!landing && (
        <button className="filter-apply" type="submit">
          应用筛选
        </button>
      )}
    </div>
  );
  function discover() {
    navigate("discover");
    setQuery("");
    setSearchError("");
    setSuggestError("");
    setSuggestions([]);
    setResult(null);
    setBudget("");
    setMinRating("");
    setSort("relevance");
    window.scrollTo(0, 0);
  }
  function find(term: string) {
    setQuery(term);
    void search(1, term);
  }
  const collections = [
    ["乐器音频", "吉他", "麦克风", "耳机"],
    ["美妆个护", "洗面奶", "口红", "香水"],
    ["家用电器", "咖啡机", "制冰机", "烤箱"],
  ];
  return (
    <div className="store">
      <header className="store-nav">
        <div className="store-width">
          <button
            className="wordmark"
            onClick={discover}
            aria-label="AisleAI 首页"
          >
            <svg viewBox="0 0 40 42" width="38" height="40" aria-hidden="true">
              <path
                d="M12 15V11a8 8 0 1 1 16 0v4"
                stroke="currentColor"
                strokeWidth="3.2"
                fill="none"
              />
              <path
                d="M8 11h24q3 0 3.5 4l3 19q0 5-5 5h-27q-5 0-5-5l3-19Q5 11 8 11"
                fill="currentColor"
              />
              <path
                d="M20 15q1 9 10 10-9 1-10 10-1-9-10-10 9-1 10-10"
                fill="#d6ff96"
              />
            </svg>
            Aisle<span>AI</span>
          </button>
          <nav aria-label="购物导航">
            <button
              aria-current={view === "discover" ? "page" : undefined}
              onClick={discover}
            >
              商品发现
            </button>
            <button
              aria-current={view === "assistant" ? "page" : undefined}
              onClick={() => navigate("assistant")}
            >
              购物助手
              <Sparkles size={16} />
            </button>
          </nav>
          <div className="store-links">
            <button
              onClick={() => navigate("saved")}
              aria-current={view === "saved" ? "page" : undefined}
            >
              <Heart size={19} />
              我的收藏{favorites.length > 0 && <sup>{favorites.length}</sup>}
            </button>
            <button
              className="recommend"
              disabled={suggesting || searching}
              onClick={() => void suggest()}
            >
              <Sparkles size={17} />
              {suggesting ? "正在挑选…" : "为我推荐"}
            </button>
          </div>
        </div>
      </header>
      <main className="store-width" id="main">
        <section hidden={view !== "discover"}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}
          >
            <div className={landing ? "shop-hero" : "shop-compact"}>
              {landing ? (
                <>
                  <div className="hero-kicker">
                    <span></span> AISLE DISCOVERY
                  </div>
                  <h1>
                    发现好物，<em>悦享生活</em>
                  </h1>
                  <p>从一副耳机到一杯咖啡，找到适合你的日常好物。</p>
                </>
              ) : (
                <button type="button" className="go-back" onClick={discover}>
                  <ArrowLeft size={16} />
                  返回首页
                </button>
              )}
              <div className="search-box">
                <Search size={22} strokeWidth={1.9} />
                <datalist id="rank-completions">
                  {completions.map((term) => (
                    <option key={term} value={term} />
                  ))}
                </datalist>
                <input
                  aria-label="搜索商品"
                  placeholder="搜索感兴趣的商品…"
                  list="rank-completions"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                  >
                    <X size={17} />
                  </button>
                )}
                <button disabled={searching} type="submit">
                  {searching ? "搜索中…" : "搜索"}
                </button>
              </div>
              {landing && (
                <>
                  {query ? (
                    filters
                  ) : (
                    <div className="quick">
                      <strong>热门搜索</strong>
                      {["蓝牙耳机", "电吉他", "洗面奶", "咖啡机"].map((t) => (
                        <button key={t} type="button" onClick={() => find(t)}>
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="hero-link"
                    onClick={() => find("耳机")}
                  >
                    <Headphones size={16} />
                    探索耳机
                    <ArrowUpRight size={15} />
                  </button>
                </>
              )}
            </div>
            {landing && (
              <div className="collections">
                {collections.map(([name, ...terms], i) => (
                  <article key={name} className={"collection tone" + i}>
                    <button
                      type="button"
                      className="collection-main"
                      onClick={() => find(terms[0])}
                    >
                      {name}
                      <span>
                        <MoveRight size={18} />
                      </span>
                    </button>
                    <div>
                      {terms.map((t) => (
                        <button key={t} type="button" onClick={() => find(t)}>
                          {t}
                        </button>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="catalog-bar" hidden={landing && !featured.length}>
              <h2>
                {landing
                  ? "精选好物"
                  : suggestions.length
                    ? "为你推荐"
                    : "搜索结果"}
              </h2>
              {!landing && !suggestions.length && filters}
              {landing && featured.length > 5 && (
                <button
                  type="button"
                  className="refresh"
                  onClick={() =>
                    setBatch((n) => (n + 1) % Math.ceil(featured.length / 5))
                  }
                >
                  <RefreshCw size={15} />
                  换一批
                </button>
              )}
            </div>
          </form>
          {landing && renderProducts(featured.slice(batch * 5, batch * 5 + 5))}
          {searching && (
            <p className="empty-store" role="status">
              正在搜索…
            </p>
          )}
          {suggestError && <p role="alert">{suggestError}</p>}
          {suggestions.length > 0 && (
            <section className="space-y-3">
              {renderProducts(suggestions)}
            </section>
          )}
          {searchError && (
            <p role="alert" className="rounded-lg border p-4 text-sm">
              {searchError}
            </p>
          )}
          {result && (
            <>
              <p role="status">
                找到 {result.total_matches ?? result.items.length} 条结果 · 第{" "}
                {result.page ?? 1} 页
              </p>
              {result.items.length ? (
                <div className="results-grid">
                  {Array.from(
                    new Set(result.items.map((product) => product.product_id)),
                  ).map((productId) => {
                    const items = result.items.filter(
                      (product) => product.product_id === productId,
                    );
                    const total =
                      result.groups?.find(
                        (group) => group.product_id === productId,
                      )?.total_matches ?? items.length;
                    const visibleKeys = new Set(items.map(recordKey));
                    return (
                      <section
                        key={productId}
                        aria-label="商品分组"
                        className="space-y-3"
                      >
                        {renderProducts(items)}
                        {total > items.length && (
                          <Button
                            variant="outline"
                            onClick={() => void expandGroup(productId)}
                          >
                            {expandedId === productId
                              ? "收起"
                              : `展开更多（${total - items.length}）`}
                          </Button>
                        )}
                        {expandedId === productId && (
                          <div className="space-y-3 border-l-2 pl-4">
                            {expandError && <p role="alert">{expandError}</p>}
                            {expandedResult &&
                              renderProducts(
                                expandedResult.items.filter(
                                  (product) =>
                                    !visibleKeys.has(recordKey(product)),
                                ),
                              )}
                            {expanding && <p role="status">正在加载…</p>}
                            {expandedResult?.has_more && (
                              <Button
                                disabled={expanding}
                                variant="outline"
                                onClick={() =>
                                  void expandGroup(
                                    productId,
                                    (expandedResult.page ?? 1) + 1,
                                  )
                                }
                              >
                                加载更多
                              </Button>
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  <p>没有找到符合条件的商品。</p>
                  {result.suggestions?.map((term) => (
                    <Button
                      key={term}
                      variant="outline"
                      onClick={() => {
                        setQuery(term);
                        void search(1, term);
                      }}
                    >
                      {term}
                    </Button>
                  ))}
                </div>
              )}
              <div className="pager">
                <Button
                  variant="outline"
                  disabled={searching || (result.page ?? 1) <= 1}
                  onClick={() => void search((result.page ?? 1) - 1)}
                >
                  上一页
                </Button>
                <Button
                  variant="outline"
                  disabled={searching || !result.has_more}
                  onClick={() => void search((result.page ?? 1) + 1)}
                >
                  下一页
                </Button>
              </div>
            </>
          )}
        </section>
        <section hidden={view !== "assistant"} className="chat-store space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h1 className="page-heading">你的购物搭子</h1>
            <Button
              variant="outline"
              disabled={chatting}
              onClick={() => {
                setMessages([]);
                setSessionId(undefined);
                setDraft("");
              }}
            >
              新对话
            </Button>
          </div>
          {!messages.length && (
            <div className="chat-intro">
              <Sparkles size={32} />
              <h2>今天想找点什么？</h2>
              <p>告诉我用途、预算和偏好，一起挑选心仪的商品。</p>
              {[
                "适合新手的木吉他",
                "日常通勤用的降噪耳机",
                "适合敏感肌的洗面奶",
              ].map((t) => (
                <button key={t} onClick={() => setDraft(t)}>
                  {t}
                </button>
              ))}
            </div>
          )}
          <div aria-live="polite" aria-label="聊天记录" className="space-y-4">
            {messages.map((message, index) => (
              <div
                key={index}
                className="space-y-3 rounded-xl border bg-white p-4"
              >
                <p className="text-xs font-semibold">{message.role}</p>
                <p
                  role={message.error ? "alert" : undefined}
                  className="whitespace-pre-wrap text-sm"
                >
                  {message.content}
                </p>
                {message.products && renderProducts(message.products)}
              </div>
            ))}
          </div>
          {chatting && <p role="status">正在等待回复…</p>}
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <Textarea
              aria-label="描述购物需求"
              maxLength={20000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="描述你的购物需求"
            />
            <Button type="submit" disabled={chatting || !draft.trim()}>
              发送消息
            </Button>
          </form>
        </section>
        {view === "saved" && (
          <section>
            <div className="catalog-bar">
              <h2>我的收藏</h2>
              <button className="go-back" onClick={discover}>
                继续逛逛
                <MoveRight size={17} />
              </button>
            </div>
            {favorites.length === 0 && (
              <div className="empty-store">
                <Heart size={36} />
                还没有收藏的商品
              </div>
            )}
            {saved.length < favorites.length && (
              <p role="status">
                {savedError
                  ? "部分商品暂时无法显示，请刷新重试。"
                  : "正在加载收藏…"}
              </p>
            )}
            {saved.length > 0 && renderProducts(saved)}
          </section>
        )}
      </main>
      <Dialog
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) detailController.current?.abort();
        }}
      >
        <DialogContent className="shop-detail" showCloseButton={false}>
          <DialogClose className="detail-close" aria-label="关闭">
            <X size={19} />
          </DialogClose>
          {detail ? (
            <ProductDetail
              product={detail.item}
              saved={favorites.includes(detail.card.product_id)}
              onFavorite={() => toggleFavorite(detail.card)}
            />
          ) : (
            <div className="detail-status">
              <DialogTitle>商品详情</DialogTitle>
              {detailError ? (
                <p role="alert">{detailError}</p>
              ) : (
                <p role="status">正在加载详情…</p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function recordKey(product: ApiProduct) {
  return JSON.stringify([
    product.product_id,
    product.source.dataset,
    product.source.record_id,
  ]);
}
