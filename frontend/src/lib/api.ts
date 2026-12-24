import { reportError } from "./diagnostics";

export type ApiProductImage = {
  variant: string | null;
  thumb: string | null;
  large: string | null;
  hi_res: string | null;
};

export type ApiProduct = {
  ad_id?:string|null;
  campaign_id?:string|null;
  product_id: string;
  title: string;
  description: string[];
  features: string[];
  average_rating: number | null;
  rating_number: number | null;
  price: number | null;
  currency: string | null;
  currency_assumed?: boolean;
  images: ApiProductImage[];
  score: number | null;
  source: { dataset: string; record_id: string; url: string | null };
};

export function selectProductImage(
  images: ApiProductImage[],
  preferredSize: "thumb" | "large" | "hi_res",
): string | null {
  const sizes = [
    preferredSize,
    ...(["large", "hi_res", "thumb"] as const).filter(
      (size) => size !== preferredSize,
    ),
  ];
  const orderedImages = [
    ...images.filter((image) => image.variant === "MAIN"),
    ...images.filter((image) => image.variant !== "MAIN"),
  ];
  for (const image of orderedImages) {
    for (const size of sizes) {
      if (image[size]) return image[size];
    }
  }
  return null;
}

export type CatalogResult = {
  price_currencies?: string[] | null;
  request_id?: string;
  suggestions?: string[];
  catalog_id: string;
  strategy?: string;
  page_strategy?: string;
  items: ApiProduct[];
  warnings: string[];
  groups?: { product_id: string; total_matches: number }[];
  total_matches?: number;
  total_groups?: number;
  visible_total?: number;
  page?: number;
  has_more?: boolean;
};

const bases = {
  rank: (import.meta.env.VITE_RANK_API_BASE ?? "/api/rank").replace(/\/$/, ""),
  pilot: (import.meta.env.VITE_PILOT_API_BASE ?? "/api/pilot").replace(
    /\/$/,
    "",
  ),
};

async function readChat(response: Response, progress: (text: string) => void) {
  if (!response.body) throw new Error("回复中断，请重试。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let reply = "";
  let products: ApiProduct[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("回复中断，请重试。");
      buffer = (buffer + value).replaceAll("\r\n", "\n");
      const frames = buffer.split("\n\n");
      buffer = frames.pop()!;
      for (const frame of frames) {
        const lines = frame.split("\n");
        const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
        const raw = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("\n");
        if (!raw) continue;
        const data = JSON.parse(raw);
        if (event === "status") progress(data.text);
        if (event === "delta") progress(reply += data.text);
        if (event === "products") products = data.items;
        if (event === "error") throw new Error(data.message);
        if (event === "done") return { ...data, reply: data.reply ?? reply, products };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function api<T>(
  service: keyof typeof bases,
  path: string,
  options: RequestInit = {},
  progress?: (text: string) => void,
): Promise<T> {
  const controller = new AbortController();
  const timeout = service === "pilot" && path === "/v1/chat" ? 130000 : 30000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort);
  if (options.signal?.aborted) controller.abort();
  try {
    const headers=new Headers(options.headers)
    if(options.method && options.method!=="GET"){
      headers.set("X-Aisle-App","web")
      const csrf=document.cookie.match(/(?:^|; *)aisle_csrf=([^;]+)/)?.[1]
      if(csrf)headers.set("X-Aisle-CSRF",csrf)
    }
    const response = await fetch(`${bases[service]}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
    if (progress && response.ok && response.headers.get("content-type")?.includes("text/event-stream")) {
      return await readChat(response, progress) as T;
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status >= 500) reportError("api",response.status);
      const messages: Record<number, string> = {
        501: "该功能准备中。",
        422: "请检查输入后重试。",
        404: "没有找到这件商品。",
        502: "暂时无法加载，请稍后重试。",
        504: "请求超时，请重试。",
        503: "暂时无法加载，请稍后重试。",
      };
      throw new Error(
        [401,403,409,422].includes(response.status) && body?.error?.code === "http_error"
          ? body.error.message
          : (messages[response.status] ?? "暂时无法加载，请稍后重试。"),
      );
    }
    if (body === null) throw new Error("加载失败，请重试。");
    return body as T;
  } catch (error) {
    if (error instanceof TypeError || (controller.signal.aborted && !options.signal?.aborted)) reportError("api","network");
    if (error instanceof TypeError) throw new Error("连接中断，请重试。");
    if (error instanceof DOMException && error.name === "AbortError")
      throw new Error("请求超时，请重试。");
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "请求失败，请重试。";
}
