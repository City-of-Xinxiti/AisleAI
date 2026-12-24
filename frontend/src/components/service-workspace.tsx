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
import {AccountMenu,type Account} from "./commerce";
import { ProductDetail } from "./product-detail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShoppingPreferences } from "./shopping-preferences";
import { AssistantView } from "./assistant-view";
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
import { priceLabel, priceNote } from "@/data/catalog";

type ChatReply = {
  request_id?: string;
  trace_id?: string;
  session_id: string;
  reply: string;
  products: ApiProduct[];
  warnings: string[];
};

function changeShelf(kind:string,item:string,add:boolean){
  return api("rank","/v1/users/shelf",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,item,add})})
}

function sendProductEvent(event: Record<string, unknown>) {
  return api("rank", "/v1/events", {
    method: "POST",
    keepalive: event.kind === "view",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...event,
      event_id: crypto.randomUUID(),
      event_time: Math.floor(Date.now() / 1000),
    }),
  });
}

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
        {product.ad_id&&<span className="ad-badge">广告</span>}{product.title}
      </p>
      <p className="card-rating">
        <Star size={14} fill="currentColor" />
        {product.average_rating != null
          ? `评分 ${product.average_rating}${product.rating_number != null ? ` · ${product.rating_number} 条评价` : ""}`
          : "暂无评分"}
      </p>
      <p className="card-price">
        {priceLabel(product.price, product.currency)}
        {product.price != null && <small>{priceNote(product)}</small>}
      </p>
    </>
  );
}

export function ServiceWorkspace({
  user,
  view,
  navigate,
  draft,
  setDraft,
}: {
  user:Account;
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
    if(user.id)return user.favorites??[];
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
    if(!user.id)localStorage.setItem("aisle-liked", JSON.stringify(favorites));
  }, [favorites,user.id]);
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
    new WeakMap<ApiProduct, { id: string; position: number; session?: string; trace?: string }>(),
  );
  const [currencies, setCurrencies] = useState(["USD", "CNY", "EUR", "GBP"]);
  function bindList(data: CatalogResult) {
    if (data.price_currencies) setCurrencies(data.price_currencies);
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
        if (controller.signal.aborted) return;
        bindList(data);
        setFeatured(data.items);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [visitor]);
  const [suggestError, setSuggestError] = useState("");
  const [query, setQuery] = useState("");
  const [budget, setBudget] = useState("");
  const [preferredCurrency, setCurrency] = useState("USD");
  const currency = currencies.includes(preferredCurrency) ? preferredCurrency : currencies[0];
  const [preferredSort, setSort] = useState("relevance");
  const sort = !currency && preferredSort === "price_asc" ? "relevance" : preferredSort;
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
  const [detail, setDetail] = useState<{
    card: ApiProduct;
    item: ApiProduct;
  } | null>(null);
  const [detailError, setDetailError] = useState("");
  const [cart, setCart] = useState<string[]>(user.cart??[]);
  const [detailOpen, setDetailOpen] = useState(false);
  const searchController = useRef<AbortController | null>(null);
  const detailController = useRef<AbortController | null>(null);
  const groupController = useRef<AbortController | null>(null);
  const submittedParams = useRef<URLSearchParams | null>(null);
  const searchLock = useRef(false);

  useEffect(() => {
    return () => {
      searchController.current?.abort();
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
    if (page === 1 && currency && budget !== "") {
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
      if (!controller.signal.aborted) {
        bindList(response);
        setExpandedResult((previous) =>
          page === 1
            ? response
            : {
                ...response,
                items: [...(previous?.items ?? []), ...response.items],
              },
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) setExpandError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setExpanding(false);
    }
  }

  async function ask(
    text: string,
    sessionId: string | undefined,
    signal: AbortSignal,
    progress: (text: string) => void,
    requestId: string,
  ) {
    const reply = await api<ChatReply>("pilot", "/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream", "X-Aisle-Visitor": visitor, "Idempotency-Key": requestId },
      body: JSON.stringify({ message: text, session_id: sessionId }),
      signal,
    }, progress);
    const listId = reply.request_id ?? requestId;
    reply.products.forEach((product, index) => assigned.current.set(product, {
      id: listId, position: index + 1, session: reply.session_id, trace: reply.trace_id,
    }));
    return { content: reply.reply, items: reply.products, sessionId: reply.session_id };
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
    return sendProductEvent({
      user_id: visitor,
      product_id: product.product_id,
      source_dataset: product.source.dataset,
      source_record_id: product.source.record_id,
      ...(result?.items.includes(product) &&
        submittedParams.current?.get("sort") === "relevance" && {
          catalog_id: result.catalog_id,
          experiment: result.strategy,
          search_query:
            submittedParams.current?.get("q")?.slice(0, 512) ?? undefined,
        }),
      session_id: assigned.current.get(product)?.session,
      trace_id: assigned.current.get(product)?.trace,
      request_id: assigned.current.get(product)?.id ?? requestId,
      position: assigned.current.get(product)?.position ?? position,
      kind,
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
  useEffect(() => {
    if (!detailOpen || !detail) return;
    const { card } = detail;
    const shown = assigned.current.get(card) ?? exposures.current.get(card);
    if (!shown) return;
    let start = document.hidden ? null : performance.now();
    let elapsed = 0;
    function pause() {
      if (start !== null) elapsed += performance.now() - start;
      start = null;
    }
    function change() {
      if (document.hidden) pause();
      else if (start === null) start = performance.now();
    }
    const flush = () => {
      pause();
      const dwell_ms = Math.min(1800000, Math.round(elapsed));
      elapsed = 0;
      if (dwell_ms > 0) void sendProductEvent({
        kind: "view", dwell_ms, request_id: shown.id, position: shown.position,
        user_id: visitor, product_id: card.product_id,
        source_dataset: card.source.dataset, source_record_id: card.source.record_id,
      }).catch(() => {});
    };
    document.addEventListener("visibilitychange", change);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", change);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [detail, detailOpen, visitor]);
  const seenCards = useRef(new WeakSet<ApiProduct>());
  async function toggleFavorite(product: ApiProduct) {
    const id = product.product_id;
    if(user.id)await changeShelf("favorites",id,!favorites.includes(id));
    if (favorites.includes(id)) {
      setFavorites((prev) => prev.filter((key) => key !== id));
      setSaved((prev) => prev.filter((item) => item.product_id !== id));
      return;
    }
    const exposure = exposures.current.get(product)!;
    void track(product, exposure.position, "favorite", exposure.id).catch(() => {});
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
      {currency ? (
        <>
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
            {currencies.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </>
      ) : (
        <span className="col-span-2 text-xs">暂时无法按价格筛选</span>
      )}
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
        {currency && <option value="price_asc">价格从低到高</option>}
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
    <div className={view === "assistant" ? "store in-chat" : "store"}>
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
            <AccountMenu user={user}/>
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
        <AssistantView
          active={view === "assistant"}
          storageKey={user.id?"aisle-chats-"+user.id:"aisle-chats"}
          preferences={<ShoppingPreferences visitor={visitor} />}
          deleteSession={(sid) => api("pilot", "/v1/sessions/" + encodeURIComponent(sid), {
            method: "DELETE", headers: { "X-Aisle-Visitor": visitor },
          })}
          draft={draft}
          setDraft={setDraft}
          ask={ask}
          renderProducts={renderProducts}
        />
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
            <>
            <ProductDetail
              product={detail.item}
              saved={favorites.includes(detail.card.product_id)}
              onFavorite={() => toggleFavorite(detail.card)}
            />
            <Button
              variant="outline"
              aria-pressed={cart.includes(recordKey(detail.card))}
              onClick={async () => {
                const card = detail.card;
                const key = recordKey(card);
                if(user.id){try{await changeShelf("cart",key,!cart.includes(key))}catch(err){setDetailError(errorMessage(err));return}}
                if (cart.includes(key)) {
                  setCart(cart.filter((item) => item !== key));
                  return;
                }
                setCart([...cart, key]);
                const shown = exposures.current.get(card);
                if (shown) void track(card, shown.position, "cart", shown.id).catch(() => {});
              }}
            >
              {cart.includes(recordKey(detail.card)) ? "移出购物车" : "加入购物车"}
            </Button>
            </>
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
