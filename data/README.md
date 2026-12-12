# Amazon Reviews 2023 raw data

Selected categories: `All_Beauty`, `Appliances`, `Musical_Instruments`.

Source: https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023

Revision: `2b6d039ed471f2ba5fd2acb718bf33b0a7e5598e`.

- `raw/amazon_reviews_2023/reviews/`: original review JSONL files.
- `raw/amazon_reviews_2023/metadata/`: original product metadata JSONL files.
- `manifests/amazon_reviews_2023.source.json`: upstream file metadata.
- `manifests/amazon_reviews_2023.json`: generated after successful verification.

The six files total about 3.94 GB (decimal), excluding image binaries.
Raw files are ignored by Git. Downloads use `.part` until verified.
Compressed files are downloaded from the official McAuley Lab server at
`https://mcauleylab.ucsd.edu/public_datasets/data/amazon_2023/` and retained
alongside extracted JSONL. Extracted content is checked against the pinned
Hugging Face revision's SHA-256 hashes.
Run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/verify-amazon-data.ps1`
from the repository root to verify upstream
file sizes, SHA-256 hashes, and the first JSON record of each file.
This sample check does not constitute full data cleaning or validation.

Reviews join product metadata using `parent_asin`. Review timestamps are
not purchase timestamps; metadata prices are historical crawl-time prices.
Keep these original files unchanged; store processed subsets separately.
Dataset documentation and usage terms: https://amazon-reviews-2023.github.io/

## Product image sample

Product metadata contains image URLs; the raw JSONL download does not include image
binaries. Extract a small local sample (one main image per product, four products
per category by default):

```powershell
. ./scripts/activate-dev.ps1
python scripts/extract-product-images.py
```

Generated files are stored under `data/processed/amazon_reviews_2023/image_sample/`
and ignored by Git:

- `images/`: downloaded product images, separated by source category.
- `manifest.json`: original product IDs, titles, image URLs, metadata line numbers,
  dataset revision, file sizes, SHA-256 hashes, and failed download attempts.
- `index.html`: local gallery; open in a browser to inspect the images.

The script preserves all raw files. It prefers the MAIN variant and tries `hi_res`,
then `large`, then `thumb`; one successful image is retained per selected record.
Requests only use allowlisted Amazon image hosts, have a timeout and size limit,
and validate image format signatures. Browser decoding is a separate verification.

Use `--per-category 10` to request a larger sample. `--scan-limit` defaults to 200
metadata records per category; partial results and failures are recorded, and the
script exits nonzero if the requested sample cannot be filled. These are historical
dataset images and metadata, not evidence of current availability or price. Source
category labels are retained without claiming they have been cleaned or verified.

To use the downloaded sample in the frontend, run:

```powershell
python scripts/export-frontend-catalog.py
```

This exports matching original metadata and image URLs to
`frontend/src/data/amazon-products.json`. The browser requests images on demand
from their original URLs; images are not copied into the frontend build.
Previously downloaded image files remain in the ignored processed directory for
inspection. The small frontend metadata sample is included in the source tree;
full raw and processed datasets remain ignored. Missing prices and currencies are preserved, never filled
with synthetic values. Chinese search aliases are manually supplied discovery aids,
not additional product specifications or cleaned source category labels.
