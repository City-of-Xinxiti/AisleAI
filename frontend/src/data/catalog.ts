import catalog from "./amazon-products.json";

export type Category = "全部" | "美妆个护" | "家电配件" | "乐器音频";
export type Product = {
  id: string;
  name: string;
  subtitle: string;
  category: Exclude<Category, "全部">;
  price: number | null;
  currency: string | null;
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

export const products = catalog as Product[];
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
  if (price === null) return "价格未知";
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
      content:
        "当前样本没有明确的币种信息，暂不做货币换算，也不能确认商品满足你的预算。可以先按品类查看商品。",
      items: [],
    };
  const budget =
    text.match(/(?:\$|USD\s*)(\d+(?:\.\d+)?)/i) ??
    text.match(/(\d+(?:\.\d+)?)\s*(?:美元|美金)/);
  if (/预算|以内|以下|under|budget/i.test(text) && !budget)
    return {
      content:
        "请明确预算金额和币种。注意当前样本缺少可核验的价格与币种信息，不能作为满足预算的商品推荐。",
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
      content:
        "我目前是本地演示助手，尚未连接大模型。可以试试“看看乐器音频”或“推荐洁面用品”，我会从 Amazon 历史商品样本中筛选。",
      items: [],
    };
  const items = searchCatalog(
    keyword ?? "",
    "全部",
    budget ? Number(budget[1]) : Infinity,
  ).slice(0, 3);
  return {
    content: items.length
      ? `在 Amazon 历史商品样本中找到了 ${items.length} 件候选。商品图片、名称和属性来自同一条元数据记录；不代表当前在售，缺失的价格与币种不会补造。`
      : budget && !canSortPrice
        ? "当前样本缺少可核验币种的价格记录，不能确认任何商品满足这项预算。可以先不设预算查看商品，我们不会用未知价格冒充符合条件。"
        : "当前样本中没有符合条件的商品。可以换一个关键词再试试。",
    items,
  };
}
