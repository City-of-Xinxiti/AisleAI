import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { ProductArt } from "@/components/product-art";
import { demoReply, priceLabel, products, type Product } from "@/data/catalog";

type Message = {
  role: "user" | "assistant";
  content: string;
  items?: Product[];
};

export function AssistantView({
  draft,
  setDraft,
  onDetails,
}: {
  draft: string;
  setDraft: (text: string) => void;
  onDetails: (product: Product) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length)
      end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages]);
  function send(text = draft) {
    if (!text.trim()) return;
    const reply = demoReply(text.trim());
    setMessages((previous) => [
      ...previous,
      { role: "user", content: text.trim() },
      { role: "assistant", ...reply },
    ]);
    setDraft("");
  }
  return (
    <div className="animate-page-in mx-auto flex min-h-[calc(100svh-150px)] max-w-4xl flex-col">
      <div className="flex items-center justify-between gap-4 border-b pb-5">
        <div>
          <div className="eyebrow">AISLEPILOT</div>
          <h1 className="text-xl font-semibold tracking-tight">你的购物搭子</h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setMessages([]);
            setDraft("");
          }}
          disabled={!messages.length && !draft}
        >
          <RotateCcw />
          新对话
        </Button>
      </div>
      <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200/70 bg-amber-50/60 px-3 py-2.5 text-[11px] leading-5 text-amber-900">
        <Sparkles className="size-3.5 shrink-0" />
        本地规则演示 · 查询 Amazon
        历史商品样本；价格或币种缺失时无法确认预算匹配。尚未连接大模型，不保留跨轮条件。
      </div>
      <div className="flex-1 py-7" aria-live="polite" aria-label="聊天记录">
        {!messages.length && (
          <div className="mx-auto flex max-w-xl flex-col items-center py-10 text-center sm:py-14">
            <span className="mb-6 grid size-14 place-items-center rounded-2xl border border-emerald-100 bg-emerald-50 text-emerald-800">
              <Sparkles className="size-7" />
            </span>
            <h2 className="text-2xl font-semibold tracking-tight">
              今天，想找到什么好物？
            </h2>
            <p className="mt-3 max-w-sm text-sm leading-7 text-muted-foreground">
              告诉我品类和预算，一起把选择缩小到
              <br className="hidden sm:block" />
              真正适合你的几件。
            </p>
            <div className="mt-8 grid w-full gap-3 sm:grid-cols-2">
              {[
                "推荐一把吉他",
                "推荐洁面用品",
                "看看家电配件",
                "看看乐器音频",
              ].map((prompt) => (
                <button
                  key={prompt}
                  className="rounded-xl border bg-white px-4 py-4 text-left text-xs transition-colors hover:border-emerald-700/40 hover:bg-emerald-50/30"
                  onClick={() => send(prompt)}
                >
                  {prompt}
                  <ArrowUp className="float-right size-3.5 rotate-45 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-6">
          {messages.map((message, index) => (
            <div
              key={index}
              className={`flex gap-3 ${message.role === "user" ? "justify-end" : ""}`}
            >
              {message.role === "assistant" && (
                <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-white">
                  <Sparkles className="size-4" />
                </span>
              )}
              <div
                className={
                  message.role === "user"
                    ? "max-w-[85%] rounded-2xl rounded-tr-sm bg-emerald-900 px-4 py-3 text-sm leading-7 text-white"
                    : "min-w-0 max-w-2xl flex-1"
                }
              >
                {message.role === "assistant" && (
                  <p className="mb-1 text-xs font-semibold">
                    AislePilot{" "}
                    <span className="ml-1 font-normal text-muted-foreground">
                      演示助手
                    </span>
                  </p>
                )}
                <p
                  className={
                    message.role === "assistant"
                      ? "text-sm leading-7 text-stone-600"
                      : ""
                  }
                >
                  {message.content}
                </p>
                {Boolean(message.items?.length) && (
                  <>
                    <div className="mt-3 flex items-center gap-1.5 text-[10px] text-emerald-800">
                      <Check className="size-3" />
                      已查询商品样本 · 来源 Amazon Reviews 2023
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      {message.items!.map((product) => (
                        <button
                          key={product.id}
                          onClick={() => onDetails(product)}
                          className="overflow-hidden rounded-xl border bg-white text-left transition-shadow hover:shadow-sm"
                        >
                          <ProductArt product={product} className="h-28!" />
                          <div className="p-3">
                            <p className="line-clamp-2 text-xs font-semibold">
                              {product.name}
                            </p>
                            <p className="mt-2 text-xs">
                              {priceLabel(product.price, product.currency)}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
        <div ref={end} />
      </div>
      <form
        className="sticky bottom-0 bg-[#fafbf9] pt-3 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className="rounded-2xl border bg-white p-3 shadow-sm focus-within:ring-2 focus-within:ring-emerald-800/15">
          <Textarea
            aria-label="描述购物需求"
            placeholder="比如：推荐一把吉他，或看看制冰机…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                send();
              }
            }}
            className="min-h-16 resize-none border-0 p-1 shadow-none focus-visible:ring-0"
          />
          <div className="mt-2 flex items-center justify-between">
            <Badge variant="outline" className="text-[10px] font-normal">
              历史样本 · {products.length} 件商品
            </Badge>
            <Button
              type="submit"
              size="icon"
              className="rounded-lg"
              disabled={!draft.trim()}
              aria-label="发送消息"
            >
              <ArrowUp />
            </Button>
          </div>
        </div>
        <p className="mt-2 text-center text-[10px] leading-5 text-muted-foreground">
          历史数据不代表当前在售 · Enter 发送，Shift + Enter 换行
        </p>
      </form>
    </div>
  );
}
