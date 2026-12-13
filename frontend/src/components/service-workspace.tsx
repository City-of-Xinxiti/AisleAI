import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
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

function ProductInfo({
  product,
  detail = false,
}: {
  product: ApiProduct;
  detail?: boolean;
}) {
  const imageUrl = selectProductImage(
    product.images,
    detail ? "hi_res" : "large",
  );
  return (
    <>
      {imageUrl && (
        <img
          src={imageUrl}
          alt={product.title}
          loading="lazy"
          className="h-40 w-full object-contain"
        />
      )}
      <p className="font-semibold">{product.title}</p>
      <p>{priceLabel(product.price, product.currency)}</p>
      {product.price != null && (
        <p className="text-xs text-muted-foreground">历史价格</p>
      )}
      <p className="text-xs text-muted-foreground">
        {product.average_rating != null
          ? `评分 ${product.average_rating}${product.rating_number != null ? ` · ${product.rating_number} 条评价` : ""}`
          : "暂无评分"}
      </p>
      {detail && (
        <div className="text-sm text-muted-foreground">
          {product.description?.map((text, index) => (
            <p key={index}>{text}</p>
          ))}
          {product.features?.length > 0 && (
            <ul className="list-inside list-disc">
              {product.features.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {detail && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer py-2">来源信息</summary>
          <p>
            来源：
            {product.source.dataset.startsWith("meta_")
              ? "Amazon Reviews 2023"
              : product.source.dataset}
          </p>
          <p>商品编号：{product.product_id}</p>
          {product.source.url && /^https?:\/\//i.test(product.source.url) && (
            <a
              className="text-primary underline"
              href={product.source.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              查看来源
            </a>
          )}
        </details>
      )}
    </>
  );
}

export function ServiceWorkspace({
  view,
  draft,
  setDraft,
}: {
  view: string;
  draft: string;
  setDraft: (value: string) => void;
}) {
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
  const [detail, setDetail] = useState<ApiProduct | null>(null);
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

  async function search(page = 1) {
    if (searchLock.current) return;
    if (page === 1 && !query.trim()) {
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
    searchLock.current = true;
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true);
    setSearchError("");
    setResult(null);
    groupController.current?.abort();
    setExpandedId(null);
    setExpandedResult(null);
    setExpandError("");
    setExpanding(false);
    const params =
      page === 1
        ? new URLSearchParams({ q: query.trim(), top_k: "10", sort })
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
      setResult(
        await api<CatalogResult>("rank", `/v1/products/search?${params}`, {
          signal: controller.signal,
        }),
      );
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
        setDetail(response.item);
      }
    } catch (error) {
      if (!controller.signal.aborted) setDetailError(errorMessage(error));
    }
  }

  function renderProducts(items: ApiProduct[]) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((product) => (
          <div
            className="space-y-3 rounded-xl border bg-white p-4"
            key={recordKey(product)}
          >
            <ProductInfo product={product} />
            <Button variant="outline" onClick={() => openDetail(product)}>
              查看详情
            </Button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section hidden={view !== "discover"} className="space-y-4">
        <h1 className="page-heading">发现好物，从你的需求开始。</h1>
        <p className="text-sm text-muted-foreground">
          输入英文商品名称，例如 guitar、cleanser。
        </p>
        <form
          className="flex flex-wrap gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <Input
            className="min-w-48 flex-1"
            aria-label="搜索商品"
            placeholder="输入商品关键词"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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
            placeholder="最低评分（1–5）"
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
          <Button disabled={searching} type="submit">
            {searching ? "搜索中…" : "搜索"}
          </Button>
        </form>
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
              <div className="space-y-6">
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
              <p>没有找到符合条件的商品。</p>
            )}
            <div className="flex items-center gap-3">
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
      <section hidden={view !== "assistant"} className="space-y-4">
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
      {view === "saved" && <p>收藏功能准备中。</p>}
      <Dialog
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) detailController.current?.abort();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>商品详情</DialogTitle>
          </DialogHeader>
          {detailError ? (
            <p role="alert">{detailError}</p>
          ) : detail ? (
            <>
              <ProductInfo product={detail} detail />
            </>
          ) : (
            <p role="status">正在加载详情…</p>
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
