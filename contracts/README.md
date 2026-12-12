# 服务边界与目录契约 v0.1

前端调用 AisleRank 搜索/详情和 AislePilot 对话；AislePilot 的商品工具通过 HTTP 适配器调用 AisleRank。两个 Python 包独立安装、独立启动，不导入对方的算法实现。

目前业务逻辑均未实现：健康检查 200，合法业务请求 501，不合法请求 422。健康检查只说明进程存活，不说明模型、索引或业务链路已就绪。

## HTTP 入口

| 服务 | 本地地址 | 路径 | 请求 |
| --- | --- | --- | --- |
| AisleRank | `http://127.0.0.1:8001` | `GET /healthz` | 无 |
| AisleRank | 同上 | `GET /v1/products/search` | `q`、`top_k=10`、可选 `max_price`、`currency` |
| AisleRank | 同上 | `GET /v1/products/{product_id}` | 真实目录商品 ID |
| AisleRank | 同上 | `GET /v1/recommendations` | `user_id`、`top_k=10` |
| AislePilot | `http://127.0.0.1:8002` | `GET /healthz` | 无 |
| AislePilot | 同上 | `POST /v1/chat` | JSON：`message`、可选 `session_id` |

Python 工具参数使用 `SearchRequest.query`；HTTP 查询参数名使用 `q`，由路由或适配器映射。Top-K 范围为 1–50；查询非空；价格非负且有限；预算必须带三个大写字母的币种代码。不做隐式汇率换算。

## 商品与返回格式

两个项目各自的 `schemas/catalog.py` 保存一份相同模型，避免独立仓库必须依赖主仓库才能安装。修改契约时一起修改，并在主仓库运行：

```powershell
python scripts/check-service-contracts.py
```

| 模型 | 关键字段 |
| --- | --- |
| `ProductSource` | `dataset`、`record_id`、可空 `url` |
| `Product` | `product_id`、`title`、可空 `price`/`currency`/`image_url`/`score`、`source` |
| `SearchResponse` | `catalog_id`、`query`、`items`、`warnings` |
| `ProductResponse` | `catalog_id`、`item`、`warnings` |
| `RecommendationResponse` | `catalog_id`、`user_id`、`items`、`warnings` |
| `ChatResponse` | `session_id`、`reply`、`products`、`warnings`、可空 `trace_id` |

`image_url` 是供浏览器按需请求的图片链接；`source.url` 是来源页面链接，未知时保持空，不能混用。原规格中的最小商品契约在这里增加了可选 `image_url` 字段。`score` 是排序得分，不代表概率。未知价格、币种、链接或库存不能补造。

空结果 `items=[]` 只能由已实现的查询逻辑返回；当前骨架返回 501，不能用空数组冒充已完成搜索。硬预算下排除未知价格或币种不符的商品，是后续检索/工具学习任务，骨架只校验请求格式。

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
- 现有前端继续使用历史商品小样本和本地规则助手，尚未切到这两个骨架服务。
- 本次没有接入真实模型、生成评估成绩、部署服务器或修改原始数据。
