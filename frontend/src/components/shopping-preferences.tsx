import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { api } from "@/lib/api";

type Preference = { id: string; text: string; expires_at: number | null };

export function ShoppingPreferences({ visitor }: { visitor: string }) {
  const [items, setItems] = useState<Preference[]>([]);
  const [editing, setEditing] = useState<string>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function update(method: "GET" | "PATCH" | "DELETE", id?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const suffix = method === "DELETE" && id ? "/" + encodeURIComponent(id) : "";
      const data = await api<{ items: Preference[] }>("pilot", "/v1/preferences" + suffix, {
        method,
        headers: { "Content-Type": "application/json", "X-Aisle-Visitor": visitor },
        body: method === "PATCH" ? JSON.stringify({ id, text: text.trim() }) : undefined,
      });
      setItems(data.items);
      if (method === "PATCH" || (method === "DELETE" && editing === id)) {
        setText("");
        setEditing(undefined);
      }
    } catch {
      setError("购物偏好更新失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover.Root onOpenChange={(open) => {
      if (open) {
        setItems([]);
        setText("");
        setEditing(undefined);
        void update("GET");
      }
    }}>
      <Popover.Trigger className="pilot-action" aria-label="购物偏好" title="购物偏好">
        <SlidersHorizontal size={17} /><span className="hidden sm:inline">购物偏好</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="pilot-menu">
            <Popover.Title className="px-2 py-1 font-semibold">购物偏好</Popover.Title>
            <Popover.Description className="px-2 pb-3 text-xs text-neutral-500">
              新对话也会参考这些偏好，以你当次的要求为准。
            </Popover.Description>
            <div className="min-h-0 overflow-y-auto">
              {items.map((item) => (
                <div key={item.id} className="pilot-history">
                  <div className="min-w-0 flex-1 px-2 py-2 break-words">
                    {item.text}
                    {item.expires_at && <p className="text-xs text-neutral-500">
                      {new Date(item.expires_at * 1000).toLocaleDateString()} 到期
                    </p>}
                  </div>
                  <button className="pilot-icon" disabled={busy} aria-label={"修改偏好 " + item.text}
                    onClick={() => { setEditing(item.id); setText(item.text); }}>
                    <Pencil size={15} />
                  </button>
                  <button className="pilot-icon" disabled={busy} aria-label={"删除偏好 " + item.text}
                    onClick={() => void update("DELETE", item.id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            {error && <div role="alert" className="px-2 py-1 text-red-700">{error}</div>}
            <form className="mt-2 flex items-center gap-1 rounded-xl bg-neutral-100 px-3 py-2"
              onSubmit={(event) => { event.preventDefault(); if (text.trim()) void update("PATCH", editing); }}>
              <input aria-label="偏好内容" value={text} maxLength={160} placeholder="例如，优先选轻便款"
                disabled={busy} className="min-w-0 flex-1 outline-none" onChange={(e) => setText(e.target.value)} />
              {editing && <button type="button" onClick={() => { setEditing(undefined); setText(""); }}>取消</button>}
              <button type="submit" disabled={busy || !text.trim()} className="px-1 font-medium text-emerald-800 disabled:opacity-50">
                {editing ? "保存" : "添加"}
              </button>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
