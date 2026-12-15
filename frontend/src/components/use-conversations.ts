import { useEffect, useRef, useState } from "react";
import { errorMessage } from "@/lib/api";

type Reply<T> = { content: string; items: T[]; sessionId?: string };
export type Ask<T> = (
  text: string,
  sessionId: string | undefined,
  signal: AbortSignal,
  progress: (text: string) => void,
  requestId: string,
) => Reply<T> | Promise<Reply<T>>;

type Turn<T> = { question: string; requestId?: string; reply?: Reply<T>; error?: string; progress?: string };
type Conversation<T> = { id: string; sessionId?: string; turns: Turn<T>[] };

function restore<T>(key: string): Conversation<T>[] {
  try {
    const history = JSON.parse(sessionStorage.getItem(key) ?? "[]") as Conversation<T>[];
    return history.filter((chat) => chat.turns?.length).map((chat) => {
      const last = chat.turns.at(-1)!;
      if (!last.reply && !last.error) last.error = "回复已中断";
      return chat;
    });
  } catch {
    return [];
  }
}

export function useConversations<T>(key: string, ask: Ask<T>) {
  const [chats, setChats] = useState(() => restore<T>(key));
  const [id, select] = useState<string>();
  const requests = useRef(new Map<string, AbortController>());
  const current = chats.find((chat) => chat.id === id);
  const last = current?.turns.at(-1);
  const pending = !!last && !last.reply && !last.error;

  useEffect(() => {
    const recent = chats.slice(0, 20);
    while (true) {
      try {
        sessionStorage.setItem(key, JSON.stringify(recent));
        return;
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "QuotaExceededError" || !recent.length) return;
        recent.pop();
      }
    }
  }, [chats, key]);

  useEffect(() => {
    const active = requests.current;
    return () => active.forEach((controller) => controller.abort());
  }, []);

  function remove(chatId: string) {
    requests.current.get(chatId)?.abort();
    setChats((all) => all.filter((chat) => chat.id !== chatId));
    if (id === chatId) select(undefined);
  }

  async function send(question: string, retry = false) {
    const chatId = current?.id ?? crypto.randomUUID();
    if (!question || requests.current.has(chatId)) return;
    const controller = new AbortController();
    requests.current.set(chatId, controller);
    const past = current?.turns ?? [];
    const turns = retry ? past.slice(0, -1) : past;
    const requestId = (retry && past.at(-1)?.requestId) || crypto.randomUUID();
    const chat = { id: chatId, sessionId: current?.sessionId, turns: [...turns, { question, requestId }] };
    select(chatId);
    setChats((all) => [chat, ...all.filter((item) => item.id !== chatId)]);

    const turn: Turn<T> = { question, requestId };
    try {
      turn.reply = await ask(question, chat.sessionId, controller.signal, (progress) => {
        setChats((all) => all.map((item) => item.id === chatId
          ? { ...item, turns: [...turns, { question, requestId, progress }] } : item));
      }, requestId);
    } catch (error) {
      turn.error = controller.signal.aborted ? "已停止回复" : errorMessage(error);
    } finally {
      requests.current.delete(chatId);
    }
    setChats((all) => all.map((item) => item.id !== chatId ? item : {
      ...item,
      sessionId: turn.reply?.sessionId ?? item.sessionId,
      turns: [...turns, turn],
    }));
  }

  function stop() {
    if (id) requests.current.get(id)?.abort();
  }

  return { chats, current, select, remove, send, pending, stop };
}
