# 服务边界与目录契约 v0.6

搜索与推荐响应中的 `price_currencies` 列出当前目录可用于筛选的币种，按字母排序去重。空列表表示该目录暂时无法按价格筛选或排序。字段缺失或为 null 时，客户端沿用原有币种选项。

Amazon Reviews 2023 的 `meta_All_Beauty.jsonl`、`meta_Appliances.jsonl` 和 `meta_Musical_Instruments.jsonl` 中，有历史价格且缺少币种的记录按 USD 参与筛选和排序。此时商品返回 `currency="USD"` 和 `currency_assumed=true`，界面在价格旁标注假设。其他记录保留原币种，`currency_assumed` 默认为 false。

共享模式下，搜索与推荐响应提供 `request_id`。客户端按原始列表顺序保存每张卡片的编号和位置。翻页和展开分组产生独立列表。反馈在 24 小时内关联访客、列表、位置、商品、来源、目录和策略，冲突返回 409。服务端从原列表提取相关性查询及策略，记录接收时间。影子搜索跳过列表写入。访客提交 purchase 返回 403。

本机 v5 网关使用 HttpOnly 访客 Cookie。Go 网关签署方法、路径、查询、访客、时间、请求编号、影子标记和正文摘要。Rank 校验 30 秒有效期，签名异常返回 401。浏览器按原格式传入 user_id，签名模式使用网关身份。登录与订单确认由上游业务系统负责。

Rank 健康检查 implementation 增加 indexed。POST /v1/events 可选提供 catalog_id、source_dataset、source_record_id、search_query。来源文件与行号成对传入。目录版本过期返回 409。查询用于提取排序特征。搜索响应的可选 page_strategy 绑定目录及搜索策略。后续翻页和分组展开原样回传 page_strategy。版本切换返回 409，已固定的语义策略暂时不可用时返回 503。搜索响应的可选 strategy 标识服务版本和模型摘要，前端通过事件的 experiment 回传，反馈按策略匹配。

搜索可选传入 user_id，相关性排序使用最近行为。响应 suggestions 为可点击的替代搜索词列表。GET /v1/products/suggestions 接受 q 和 limit，返回 suggestions。客户端选中建议后从第一页重新查询。事件新增 view、cart、purchase，可选 event_time（Unix 秒）和 experiment。

前端通过 Go 网关调用 AisleRank 搜索、详情和 AislePilot 对话。AislePilot 通过 HTTP 向 AisleRank 查询商品，使用本地 Ollama 生成工具调用和回复。

Rank 提供搜索、详情、推荐和交互事件写入。目录加载错误返回 503，未知商品或来源返回 404，参数错误返回 422。Pilot 成功返回 session_id、reply、products、warnings 和 trace_id。后续对话带回 session_id。上游响应异常返回 502，服务不可用返回 503，超时返回 504。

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
| `SearchResponse` | `strategy`、`catalog_id`、`query`、`items`、`groups`、`total_matches`、`total_groups`、`visible_total`、`page`、`has_more`、`warnings` |
| `ProductResponse` | `catalog_id`、`item`、`warnings` |
| `RecommendationResponse` | `catalog_id`、`user_id`、`items`、`warnings` |
| `ChatResponse` | `session_id`、`reply`、`products`、`warnings`、可空 `trace_id` |

v0.2 用 `images: list[ProductImage]` 替换旧版 `image_url`。每个列表元素是一张图片/视角，`variant` 保留原始 MAIN、PT01 等标识，`thumb`、`large`、`hi_res` 保存该图片不同尺寸的 URL；缺失尺寸为 null，没有图片时使用空列表。调用方按场景选择尺寸，不能假定三个尺寸一定齐全，也不能将不同列表元素当成同一张图片的不同尺寸。当前前端卡片优先使用主图的 large，详情优先 hi_res，缺失时回退到同一图片的其他可用尺寸，再尝试其他图片。后端不下载或生成新图片。

`source.url` 是来源页面链接，未知时保持空，与图片 URL 分开。`score` 是排序得分，不代表概率。未知价格、币种、链接或库存不能补造。

v0.3 保留描述、特征、平均分和评价数，增加过滤与分组分页。过滤在候选截断前执行；未知价格/币种不能满足硬预算。默认每个父商品在默认结果序列中最多显示 per_group_limit 条，再分页；使用相同搜索和过滤参数加 group_id 展开组内全部匹配记录。分组计数只统计满足当前查询和过滤的记录。items=[] 表示没有匹配或请求页为空，不用于掩盖配置和加载失败。

中文词典和英文关键词进入统一检索流程。硬属性依据标题、描述与特征判定。详情来源参数成对传递，省略来源时取第一条。

## 反馈与追踪

`POST /v1/events` 通过网关 `/api/rank/v1/events` 接收 JSON。

```json
{"event_id":"evt-a","user_id":"visitor-a","product_id":"B000S5JGMU","request_id":"list-a","position":1,"kind":"click"}
```

同一次列表展示的曝光、点击和收藏共享 request_id。position 从 1 开始，kind 可选 impression、click 或 favorite。首次记录返回 `{"recorded":true}`，相同 event_id 重放返回 false。卡片可见面积达到 50% 时记录曝光。近期点击和收藏参与推荐。

响应包含 X-Request-ID 和 X-Rank-Release，推荐响应还包含 X-Rank-Variant。网关关联 X-Gateway-Request-ID。日志记录方法、路径、状态、耗时与请求编号。

## 访客、会话及展示顺序扩展

共享模式使用独立的网关密钥与 Pilot 服务密钥。Pilot v1 接口采用相同的签名字段顺序，路径去除 /api/pilot 前缀。签名访客决定会话和偏好归属。Pilot 调用 Rank 带 X-Aisle-Service 值 pilot 和签名访客。浏览器通过网关访问公开路由。

Pilot 内部 POST /v1/pilot/lists 向 Rank 传入 session_id、catalog 和有序 cards。每张卡片按商品 ID、来源文件、来源记录号排列。Rank 核对商品及目录，返回 request_id。JSON 聊天响应和 SSE done 事件增加可选 request_id，表示最终展示列表。trace_id 用于关联本轮对话。

POST /v1/events 增加可选 session_id、trace_id、assignments。共享模式从原列表恢复分配与追踪信息，按 event_id 去重，位置从 1 开始。列表登记为分配，impression 记录实际曝光。聊天页面在卡片可见比例达到 50% 时发送曝光，详情点击、收藏和加购按操作发送。删除会话与清空偏好分别执行。
