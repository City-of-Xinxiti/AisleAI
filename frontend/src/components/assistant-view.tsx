import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import {
  ArrowUp, Check, Copy, Droplets, Guitar, History, Mic, Plus,
  RotateCcw, Search, Sparkles, Square, SquarePen, Trash2,
} from "lucide-react";
import { useConversations, type Ask } from "./use-conversations";
import "./assistant-view.css";

const suggestions = [
  { icon: Mic, color: "#2976c0", title: "挑个麦克风", prompt: "想买个麦克风，平时打游戏，偶尔录歌" },
  { icon: Guitar, color: "#b66a22", title: "选入门吉他", prompt: "刚开始学弹唱，第一把木吉他怎么选？" },
  { icon: Droplets, color: "#158764", title: "找温和洁面", prompt: "敏感肌日常用的洗面奶，想要温和一点的" },
];

function CopyReply({ content }: { content: string }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <button
      className="pilot-icon mt-2 -ml-2"
      aria-label={status || "复制回复"}
      title={status || "复制回复"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(content);
          setStatus("已复制");
        } catch {
          setStatus("请手动复制");
        }
      }}
    >
      {status === "已复制" ? <Check size={16} /> : <Copy size={16} />}
      {status === "请手动复制" && <span className="ml-2 text-xs">{status}</span>}
    </button>
  );
}

type Props<T> = {
  active: boolean;
  storageKey: string;
  preferences?: ReactNode;
  deleteSession?: (sid: string) => Promise<unknown>;
  draft: string;
  setDraft: (text: string) => void;
  ask: Ask<T>;
  renderProducts: (products: T[]) => ReactNode;
};

export function AssistantView<T>({
  active, storageKey, preferences, deleteSession, draft, setDraft, ask, renderProducts,
}: Props<T>) {
  const { chats, current, select, remove, send, pending, stop } = useConversations(storageKey, ask);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [shortcuts, setShortcuts] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLElement>(null);
  const follow = useRef(true);

  useLayoutEffect(() => {
    if (!active || !input.current) return;
    const field = input.current;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [active, draft]);

  useLayoutEffect(() => {
    follow.current = true;
  }, [active, current?.id]);

  useLayoutEffect(() => {
    const panel = log.current;
    if (!active || !panel || !latest.current || !follow.current) return;
    const start = latest.current.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTop += start - 20;
  }, [active, current]);

  useEffect(() => {
    if (active && window.matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, [active, current?.id]);

  if (!active) return null;

  function openChat(id?: string) {
    select(id);
    if (!id || id !== current?.id) setDraft("");
    setHistoryOpen(false);
    setSearch("");
    input.current?.focus();
  }

  function submit() {
    if (!draft.trim() || pending) return;
    follow.current = true;
    void send(draft.trim());
    setDraft("");
    input.current?.focus();
  }

  function insert(text: string) {
    setDraft(draft ? draft.trimEnd() + " " + text : text);
    setShortcuts(false);
    input.current?.focus();
  }

  const filter = search.trim().toLowerCase();
  const matches = filter ? chats.filter(({ turns }) => turns.some(({ question, reply }) =>
    question.toLowerCase().includes(filter) || reply?.content.toLowerCase().includes(filter),
  )) : chats;

  return (
    <section className="pilot" aria-label="购物助手">
      <header className="pilot-toolbar">
        <span className="mr-auto flex items-center gap-2 text-base font-semibold tracking-tight sm:text-lg">
          <Sparkles size={18} color="#126448" />AislePilot
        </span>
        {preferences}
        <Popover.Root
          open={historyOpen}
          onOpenChange={(open) => {
            setHistoryOpen(open);
            if (!open) setSearch("");
          }}
        >
          <Popover.Trigger className="pilot-action" aria-label="历史对话" title="历史对话">
            <History size={17} /><span className="hidden sm:inline">历史对话</span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-50">
              <Popover.Popup className="pilot-menu" aria-label="历史对话">
                <label className="flex h-10 shrink-0 items-center gap-2 rounded-xl bg-neutral-100 px-3">
                  <Search size={16} />
                  <input
                    type="search"
                    className="min-w-0 flex-1 outline-none"
                    aria-label="搜索对话"
                    placeholder="搜索对话"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <div className="mt-2 min-h-0 overflow-y-auto">
                  {!matches.length && (
                    <p className="px-3 py-4 text-center text-neutral-500">
                      {filter ? "没有匹配的对话" : "暂无历史对话"}
                    </p>
                  )}
                  {matches.map(({ id, turns, sessionId }) => (
                    <div key={id} className="pilot-history" data-current={current?.id === id}>
                      <button className="min-w-0 flex-1 truncate py-2.5 pl-3 text-left" onClick={() => openChat(id)}>
                        {turns[0].question}
                      </button>
                      <button
                        className="pilot-icon mr-1 text-neutral-500 hover:text-red-600"
                        title="删除对话"
                        aria-label={"删除对话 " + turns[0].question}
                        onClick={async () => {
                          if (!window.confirm("删除这段对话？")) return;
                          if (deleteSession && sessionId) {
                            try { await deleteSession(sessionId); }
                            catch { window.alert("删除失败，请重试。"); return; }
                          }
                          if (id === current?.id) setDraft("");
                          remove(id);
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
        <button className="pilot-action" onClick={() => openChat()}>
          <SquarePen size={17} />新对话
        </button>
      </header>
      {current && (
        <div
          ref={log}
          className="min-h-0 flex-1 overflow-y-auto"
          role="log"
          aria-label="聊天记录"
          onScroll={({ currentTarget }) => {
            const { scrollHeight, scrollTop, clientHeight } = currentTarget;
            follow.current = scrollHeight - scrollTop - clientHeight < 48;
          }}
        >
          <div className="pilot-column space-y-8 py-6">
            {current.turns.map(({ question, reply, error, progress }, index) => (
              <article
                key={current.id + "-" + index}
                ref={index === current.turns.length - 1 ? latest : null}
              >
                <p className="ml-auto mb-6 w-fit max-w-[80%] rounded-3xl bg-[#f4f4f4] px-5 py-2.5 whitespace-pre-wrap">{question}</p>
                {reply ? (
                  <>
                    <p className="leading-7 whitespace-pre-wrap">{reply.content}</p>
                    {reply.items.length > 0 && renderProducts(reply.items)}
                    <CopyReply content={reply.content} />
                  </>
                ) : error ? (
                  <div role="alert" className="flex items-center gap-3 text-sm">
                    {error}
                    {index === current.turns.length - 1 && (
                      <button className="flex items-center gap-1" onClick={() => void send(question, true)}>
                        <RotateCcw size={15} />重试
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="my-3 whitespace-pre-wrap text-neutral-600" role="status">{progress || "正在回复…"}</p>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
      <div className={current ? "pilot-bottom" : "pilot-start"}>
        <div className="pilot-column">
          {!current && <h1>今天，想找到什么好物？</h1>}
          <form
            className="pilot-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Popover.Root open={shortcuts} onOpenChange={setShortcuts}>
              <Popover.Trigger type="button" className="pilot-icon" aria-label="添加选购条件" title="添加选购条件">
                <Plus size={22} />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner side="top" align="start" sideOffset={14} className="z-50">
                  <Popover.Popup className="rounded-2xl border bg-white p-1.5 text-sm text-neutral-900 shadow-lg" finalFocus={input}>
                    {["我的预算是", "主要用途是", "我更看重"].map((condition) => (
                      <button
                        type="button"
                        key={condition}
                        className="block w-full cursor-pointer rounded-xl px-4 py-2.5 text-left hover:bg-neutral-100"
                        onClick={() => insert(condition)}
                      >
                        {condition}…
                      </button>
                    ))}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
            <textarea
              ref={input}
              rows={1}
              value={draft}
              aria-label="描述购物需求"
              placeholder={current ? "继续提问" : "想买什么，尽管问我"}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            {pending ? (
              <button type="button" className="pilot-send" aria-label="停止回复" onClick={stop}>
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" className="pilot-send" aria-label="发送消息" disabled={!draft.trim()}>
                <ArrowUp size={22} strokeWidth={2.4} />
              </button>
            )}
          </form>
          {!current && (
            <div className="pilot-suggestions">
              {suggestions.map(({ icon: Icon, color, title, prompt }) => (
                <button key={title} onClick={() => insert(prompt)}>
                  <Icon size={17} color={color} />{title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
