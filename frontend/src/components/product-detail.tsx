import { useRef, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  ShoppingBag,
  Star,
} from "lucide-react";
import { DialogTitle } from "@/components/ui/dialog";
import { type ApiProduct, errorMessage, selectProductImage } from "@/lib/api";
import { priceLabel } from "@/data/catalog";
import "./product-detail.css";

function Gallery({ product }: { product: ApiProduct }) {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const images = product.images
    .filter((image) => image.hi_res || image.large || image.thumb)
    .sort(
      (a, b) => Number(b.variant === "MAIN") - Number(a.variant === "MAIN"),
    );
  const current = images[index];
  const url = current && selectProductImage([current], "hi_res");
  function show(next: number) {
    const i = (next + images.length) % images.length;
    setIndex(i);
    strip.current?.children[i]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }
  return (
    <section className="detail-gallery" aria-label="商品图片">
      <div className="detail-stage">
        {url && (
          <img
            key={url}
            alt={product.title}
            src={url}
            onError={(e) => {
              const img = e.currentTarget;
              if (current.large && img.src !== current.large)
                img.src = current.large;
              else img.hidden = true;
            }}
          />
        )}
        <ShoppingBag className="missing-photo" size={60} strokeWidth={1.2} />
        {images.length > 1 && (
          <>
            <button aria-label="上一张" onClick={() => show(index - 1)}>
              <ChevronLeft size={19} />
            </button>
            <button aria-label="下一张" onClick={() => show(index + 1)}>
              <ChevronRight size={19} />
            </button>
            <span aria-live="polite">
              {index + 1} / {images.length}
            </span>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div ref={strip} className="detail-thumbs">
          {images.map((image, i) => (
            <button
              key={i}
              aria-label={`第 ${i + 1} 张商品图`}
              aria-pressed={index === i}
              onClick={() => show(i)}
            >
              <img
                alt=""
                src={selectProductImage([image], "large") ?? undefined}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function ProductNotes({ product }: { product: ApiProduct }) {
  const features = product.features?.filter((text) => text.trim()) ?? [];
  const description = product.description?.filter((text) => text.trim()) ?? [];
  const source = product.source;
  const sourceInfo = (
    <>
      <p>
        来源：
        {source.dataset.startsWith("meta_")
          ? "Amazon Reviews 2023"
          : source.dataset}
      </p>
      <p>商品编号：{product.product_id}</p>
      {source.url && /^https?:\/\//i.test(source.url) && (
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          查看来源
          <ArrowUpRight size={15} />
        </a>
      )}
    </>
  );
  if (!features.length && !description.length)
    return (
      <details className="detail-notes">
        <summary>来源信息</summary>
        {sourceInfo}
      </details>
    );
  return (
    <Tabs.Root
      className="detail-notes"
      defaultValue={features.length ? "features" : "description"}
    >
      <Tabs.List aria-label="商品信息">
        {features.length > 0 && <Tabs.Tab value="features">商品亮点</Tabs.Tab>}
        {description.length > 0 && (
          <Tabs.Tab value="description">商品介绍</Tabs.Tab>
        )}
        <Tabs.Tab value="source">来源信息</Tabs.Tab>
      </Tabs.List>
      {features.length > 0 && (
        <Tabs.Panel value="features">
          <ul>
            {features.map((feature, i) => (
              <li key={i}>
                <Check size={16} strokeWidth={2.4} />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        </Tabs.Panel>
      )}
      {description.length > 0 && (
        <Tabs.Panel value="description">
          {description.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </Tabs.Panel>
      )}
      <Tabs.Panel value="source">{sourceInfo}</Tabs.Panel>
    </Tabs.Root>
  );
}

export function ProductDetail({
  product,
  saved,
  onFavorite,
}: {
  product: ApiProduct;
  saved: boolean;
  onFavorite: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const rating = product.average_rating;
  async function toggle() {
    setError("");
    setPending(true);
    try {
      await onFavorite();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="detail-layout">
      <Gallery product={product} />
      <div className="detail-info">
        <DialogTitle className="detail-heading">商品详情</DialogTitle>
        <h3 className="detail-title">{product.title}</h3>
        <div className="detail-rating">
          {rating != null ? (
            <>
              <span className="detail-stars" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i}>
                    <Star fill="currentColor" size={17} />
                    <Star
                      fill="currentColor"
                      size={17}
                      style={{
                        clipPath: `inset(0 ${100 - Math.max(0, Math.min(1, rating - i)) * 100}% 0 0)`,
                      }}
                    />
                  </span>
                ))}
              </span>
              <b>
                <span className="sr-only">评分 </span>
                {rating.toFixed(1)}
              </b>
            </>
          ) : (
            "暂无评分"
          )}
          {product.rating_number != null && (
            <span>{product.rating_number.toLocaleString("zh-CN")} 条评价</span>
          )}
        </div>
        <div className="detail-price">
          {product.price == null ? (
            "价格待补充"
          ) : (
            <>
              <strong>
                {product.currency
                  ? priceLabel(product.price, product.currency)
                  : product.price.toFixed(2)}
              </strong>
              <span>历史价格{!product.currency && " · 币种未标注"}</span>
            </>
          )}
        </div>
        <button
          className="detail-save"
          aria-pressed={saved}
          disabled={pending}
          onClick={toggle}
        >
          <Heart size={18} fill={saved ? "currentColor" : "none"} />
          {saved ? "已收藏" : "收藏商品"}
        </button>
        {error && <p role="alert">{error}</p>}
        <ProductNotes product={product} />
      </div>
    </div>
  );
}
