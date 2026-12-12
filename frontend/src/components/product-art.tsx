import { useState } from "react";
import { ImageOff } from "lucide-react";
import type { Product } from "@/data/catalog";

export function ProductArt({
  product,
  className = "",
}: {
  product: Product;
  className?: string;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  return (
    <div className={`product-art bg-white ${className}`}>
      {failedImage === product.image ? (
        <div
          className="flex flex-col items-center gap-2 text-xs text-muted-foreground"
          role="status"
        >
          <ImageOff className="size-7" />
          图片暂不可用
        </div>
      ) : (
        <img
          src={product.image}
          alt={product.name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          width={280}
          height={190}
          onError={() => setFailedImage(product.image)}
        />
      )}
    </div>
  );
}
