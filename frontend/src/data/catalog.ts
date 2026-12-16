import catalog from "./amazon-products.json";

export type Category = "全部" | "美妆个护" | "家电配件" | "乐器音频";
export type Product = {
  id: string;
  name: string;
  subtitle: string;
  category: Exclude<Category, "全部">;
  price: number | null;
  currency: string | null;
  currency_assumed?: boolean;
  image: string;
  tags: string[];
  keywords: string;
  description: string;
  specs: string[][];
  source: {
    dataset: string;
    revision: string;
    category: string;
    mainCategory: string | null;
    imageUrl: string;
    imageSha256: string;
    metadataFile: string;
    metadataLine: number;
  };
};

export const products = (catalog as Product[]).map((item) =>
  item.price !== null && item.currency === null && item.source.dataset === "Amazon Reviews 2023"
    ? { ...item, currency: "USD", currency_assumed: true }
    : item,
);

export function priceNote(item: Pick<Product, "price" | "currency" | "currency_assumed">) {
  if (item.price === null) return "";
  if (item.currency_assumed) return `历史价格 · 假设为 ${item.currency}`;
  return item.currency ? "历史价格" : "历史价格 · 币种未标注";
}
export const categories: Category[] = [
  "全部",
  "美妆个护",
  "家电配件",
  "乐器音频",
];
export const canSortPrice = products.some(
  (product) => product.price !== null && product.currency === "USD",
);
export function priceLabel(
  price: number | null,
  currency: string | null = null,
) {
  if (price === null) return "价格待补充";
  if (!currency) return `${price.toFixed(2)}（币种未标注）`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    price,
  );
}

export function searchCatalog(
  query: string,
  category: Category = "全部",
  maxPrice = Infinity,
) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return products.filter((product) => {
    const text =
      `${product.name} ${product.category} ${product.tags.join(" ")} ${product.keywords}`.toLowerCase();
    return (
      (category === "全部" || product.category === category) &&
      (!Number.isFinite(maxPrice) ||
        (product.price !== null &&
          product.currency === "USD" &&
          product.price <= maxPrice)) &&
      terms.every((term) => text.includes(term))
    );
  });
}

export function demoReply(text: string): { content: string; items: Product[] } {
  if (/-\s*\d/.test(text))
    return {
      content: "预算需要是大于或等于 0 的金额，请重新说明预算。",
      items: [],
    };
  if (/[¥￥]|人民币|\d+(?:\.\d+)?\s*元|CNY|RMB/i.test(text))
    return {
      content: "没有找到符合该预算的商品，可以先按品类浏览。",
      items: [],
    };
  const budget =
    text.match(/(?:\$|USD\s*)(\d+(?:\.\d+)?)/i) ??
    text.match(/(\d+(?:\.\d+)?)\s*(?:美元|美金)/);
  if (/预算|以内|以下|under|budget/i.test(text) && !budget)
    return {
      content: "请填写预算金额和币种，例如“500 美元以内”。",
      items: [],
    };
  const mappings: [RegExp, string][] = [
    [/吉他|guitar/i, "吉他"],
    [/制冰|ice maker/i, "制冰机"],
    [/洁面|洗面奶|cleanser/i, "洁面"],
    [/乐器|音频|instrument/i, "乐器音频"],
    [/美妆|护肤|beauty/i, "美妆个护"],
    [/家电|appliance/i, "家电配件"],
    [/鸡蛋|egg/i, "鸡蛋"],
    [/麦克风|话筒|microphone/i, "麦克风"],
    [/架子鼓|鼓组|drum/i, "架子鼓"],
    [/功放|amplifier/i, "功放"],
    [/洗碗机|dishwasher/i, "洗碗机"],
  ];
  const keyword = mappings.find(([pattern]) => pattern.test(text))?.[1];
  if (!keyword && !budget)
    return {
      content: "想找哪类商品？可以试试“吉他”或“洁面用品”。",
      items: [],
    };
  const items = searchCatalog(
    keyword ?? "",
    "全部",
    budget ? Number(budget[1]) : Infinity,
  ).slice(0, 3);
  return {
    content: items.length
      ? `为你找到了 ${items.length} 件商品。`
      : budget && !canSortPrice
        ? "没有找到符合该预算的商品，试试调整预算或按品类浏览。"
        : "没有找到符合条件的商品，换个关键词试试。",
    items,
  };
}
