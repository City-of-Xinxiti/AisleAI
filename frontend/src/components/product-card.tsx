import { ArrowUpRight, Check, Heart, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ProductArt } from "@/components/product-art";
import { priceLabel, type Product } from "@/data/catalog";

export type ProductActions = {
  favorites: string[];
  compared: string[];
  onFavorite: (id: string) => void;
  onCompare: (id: string) => void;
  onDetails: (product: Product) => void;
};

export function ProductCard({
  product,
  favorites,
  compared,
  onFavorite,
  onCompare,
  onDetails,
}: { product: Product } & ProductActions) {
  const saved = favorites.includes(product.id);
  const selected = compared.includes(product.id);
  return (
    <Card className="group gap-0 overflow-hidden rounded-xl py-0 shadow-none transition-shadow hover:shadow-md">
      <div className="relative m-2 mb-0">
        <button
          className="block w-full overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => onDetails(product)}
          aria-label={`查看${product.name}详情`}
        >
          <ProductArt product={product} />
        </button>
        <Button
          variant="outline"
          size="icon"
          className="absolute top-3 right-3 rounded-full border-white/60 bg-white/85 shadow-none"
          onClick={() => onFavorite(product.id)}
          aria-label={`${saved ? "取消收藏" : "收藏"}${product.name}`}
          aria-pressed={saved}
        >
          <Heart
            className={saved ? "fill-rose-500 text-rose-500" : "text-stone-500"}
          />
        </Button>
        <span className="absolute bottom-3 left-3 rounded-md bg-white/80 px-2 py-1 text-[10px] font-medium text-stone-600">
          {product.category}
        </span>
      </div>
      <CardContent className="p-4">
        <button
          className="flex w-full items-center justify-between gap-2 text-left text-[15px] font-semibold hover:text-primary"
          onClick={() => onDetails(product)}
        >
          <span className="line-clamp-2 min-h-11 flex-1 break-words">
            {product.name}
          </span>
          <ArrowUpRight className="size-4 shrink-0 text-stone-400" />
        </button>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {product.subtitle}
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {product.tags.map((tag) => (
            <Badge
              key={tag}
              variant="secondary"
              className="max-w-[48%] truncate rounded-md text-[10px] font-normal"
            >
              {tag}
            </Badge>
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between border-t border-dashed pt-3">
          <div className="min-w-0 pr-2">
            <p className="text-xs font-semibold">
              {priceLabel(product.price, product.currency)}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {product.price === null
                ? "原始记录未提供"
                : "历史记录 · 非实时价格"}
            </p>
          </div>
          <Button
            size="sm"
            variant={selected ? "secondary" : "outline"}
            onClick={() => onCompare(product.id)}
            aria-pressed={selected}
            aria-label={`${selected ? "移出对比" : "加入对比"}${product.name}`}
          >
            {selected ? <Check /> : <Plus />}
            {selected ? "已加入" : "对比"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
