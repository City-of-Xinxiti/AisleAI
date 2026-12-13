# 服务边界与目录契约 v0.3

前端通过 Go 网关调用 AisleRank 搜索/详情和 AislePilot 对话；AislePilot 的商品工具预留了调用 AisleRank 的 HTTP 适配器。两个 Python 包独立安装、独立启动，不导入对方的算法实现。

Rank 已接通英文 TF-IDF 搜索和详情；无目录配置或加载失败返回 503，未知商品/来源返回 404，推荐和 Pilot 聊天仍返回 501。格式不合法及查询能力不支持返回 422。健康检查不触发索引加载，Rank 额外返回 catalog_ready 与 record_count。

## HTTP 入口

| 服务 | 本地地址 | 路径 | 请求 |
| --- | --- | --- | --- |
| AisleRank | `http://127.0.0.1:8001` | `GET /healthz` | 无 |
| AisleRank | 同上 | `GET /v1/products/search` | `q`、`top_k=10`、`page=1`、`per_group_limit=2`、可选 `group_id`、`sort`、`max_price`、`currency`、`min_rating` |
| AisleRank | 同上 | `GET /v1/products/{product_id}` | 父商品 ID，可同时传 source_dataset / source_record_id 精确查询 |
| AisleRank | 同上 | `GET /v1/recommendations` | `user_id`、`top_k=10` |
| AislePilot | `http://127.0.0.1:8002` | `GET /healthz` | 无 |
| AislePilot | 同上 | `POST /v1/chat` | JSON：`message`、可选 `session_id` |

Python 工具参数使用 `SearchRequest.query`；HTTP 查询参数名使用 `q`。top_k 为每页条数，范围 1–50；page 从 1 开始；per_group_limit 范围 1–10。查询非空；价格非负且有限；预算或 price_asc 排序必须带三个大写字母币种代码。不做隐式汇率换算。min_rating 范围 1–5，未知评分不能通过。sort 支持 relevance / price_asc / rating_desc，评分排序不是可信度校正后的口碑排序。

## 商品与返回格式

两个项目各自的 `schemas/catalog.py` 保存一份相同模型，避免独立仓库必须依赖主仓库才能安装。修改契约时一起修改，并在主仓库运行：

```powershell
python scripts/check-service-contracts.py
```

| 模型 | 关键字段 |
| --- | --- |
| `ProductSource` | `dataset`、`record_id`、可空 `url` |
| `ProductImage` | 可空 `variant`、`thumb`、`large`、`hi_res` |
| `Product` | `product_id`、`title`、`description`、`features`、`images`、可空 `average_rating`/`rating_number`/`price`/`currency`/`score`、`source` |
| `SearchOptions` | 分页、分组、排序、预算和最低评分参数 |
| `SearchGroup` | `product_id`、该父商品过滤后的 `total_matches` |
| `SearchResponse` | `catalog_id`、`query`、`items`、`groups`、`total_matches`、`total_groups`、`visible_total`、`page`、`has_more`、`warnings` |
| `ProductResponse` | `catalog_id`、`item`、`warnings` |
| `RecommendationResponse` | `catalog_id`、`user_id`、`items`、`warnings` |
| `ChatResponse` | `session_id`、`reply`、`products`、`warnings`、可空 `trace_id` |

v0.2 用 `images: list[ProductImage]` 替换旧版 `image_url`。每个列表元素是一张图片/视角，`variant` 保留原始 MAIN、PT01 等标识，`thumb`、`large`、`hi_res` 保存该图片不同尺寸的 URL；缺失尺寸为 null，没有图片时使用空列表。调用方按场景选择尺寸，不能假定三个尺寸一定齐全，也不能将不同列表元素当成同一张图片的不同尺寸。当前前端卡片优先使用主图的 large，详情优先 hi_res，缺失时回退到同一图片的其他可用尺寸，再尝试其他图片。后端不下载或生成新图片。

`source.url` 是来源页面链接，未知时保持空，与图片 URL 分开。`score` 是排序得分，不代表概率。未知价格、币种、链接或库存不能补造。

v0.3 保留描述、特征、平均分和评价数，增加过滤与分组分页。过滤在候选截断前执行；未知价格/币种不能满足硬预算。默认每个父商品在默认结果序列中最多显示 per_group_limit 条，再分页；使用相同搜索和过滤参数加 group_id 展开组内全部匹配记录。分组计数只统计满足当前查询和过滤的记录。items=[] 表示没有匹配或请求页为空，不用于掩盖配置和加载失败。

当前跨语言转换、自然语言硬属性核实尚未配置，API 对已识别的不支持表达明确返回 422；普通关键词得分不能证明功能满足。详情来源参数成对传递，避免同父 ID 的多条记录混用字段。省略来源时取第一条。

## 错误与日志

已处理的 HTTP 错误使用以下形状：

```json
{
  "error": {
    "code": "not_implemented",
    "message": "A-01/02: implement catalog loading and product search",
    "issues": []
  },
  "request_id": "本次请求生成的 ID"
}
```

响应头包含 `X-Request-ID`。日志记录请求 ID、方法、路径、状态和耗时，不记录查询字符串、对话正文、模型配置或 API Key。422 的 `issues` 给出字段位置和格式错误，不回显原始输入。未处理的程序错误返回通用 `internal_error` 500，只记录异常类型和请求 ID，不泄露异常正文；后续增加领域错误时单独设计。

## 当前边界

- 已有：进程启动、配置、日志、健康检查、OpenAPI、CORS、请求格式校验与未实现响应。
- 待学习：数据读取/清洗、检索/排序/推荐、模型适配、工具注册与校验、Agent Loop、多轮记忆、评估。
- 前端默认通过 Go 网关调用骨架服务，开发服务器的 `/?catalog=sample` 提供本地商品样本界面。
- 本次没有接入真实模型、生成评估成绩、部署服务器或修改原始数据。
