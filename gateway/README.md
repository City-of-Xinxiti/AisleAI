# AisleGateway

Go 编写的统一后端入口，使用标准库，无第三方运行依赖。

```text
浏览器 → Vite / Nginx → Go 网关 :8090 → AisleRank :8001
                                     → AislePilot :8002
```

当前实现请求路由、反向代理、健康检查、超时、JSON 错误、请求追踪、结构化日志与优雅退出。Python 负责数据、检索和 Agent 算法。登录、收藏、数据库、会话持久化尚未实现；聊天 session_id 由 Pilot 管理，网关原样转发。

## 启动

在主仓库根目录打开一个 PowerShell 终端：

```powershell
. ./scripts/activate-dev.ps1
cd gateway
go run ./cmd/gateway
```

同时按各自 README 启动 Rank、Pilot 和前端。前端默认把 `/api` 请求交给网关，不再直接访问 Python。服务仅监听本机。网关可独立启动，Python 离线时仍能响应自己的健康检查。

## 配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `GATEWAY_ADDR` | `127.0.0.1:8090` | 监听地址 |
| `GATEWAY_RANK_URL` | `http://127.0.0.1:8001` | Rank 上游 origin |
| `GATEWAY_PILOT_URL` | `http://127.0.0.1:8002` | Pilot 上游 origin |
| `GATEWAY_UPSTREAM_TIMEOUT` | `25s` | Rank 与健康检查请求期限，最多 5 分钟 |
| `GATEWAY_PILOT_TIMEOUT` | `125s` | Pilot 聊天请求期限，最多 5 分钟 |

Go 服务不自动读取 `.env`。例如在启动命令前设置 `$env:GATEWAY_ADDR = '0.0.0.0:8090'`。上游配置只接受 HTTP(S) origin，不带路径、凭证、查询参数。请求不会自动重试。

## 接口

| 网关接口 | 上游接口 |
| --- | --- |
| `GET /api/rank/healthz` | Rank `GET /healthz` |
| `GET /api/rank/v1/products/search` | Rank `GET /v1/products/search` |
| `GET /api/rank/v1/products/{product_id}` | Rank `GET /v1/products/{product_id}` |
| `GET /api/rank/v1/recommendations` | Rank `GET /v1/recommendations` |
| `POST /api/rank/v1/events` | Rank `POST /v1/events` |
| `GET /api/pilot/healthz` | Pilot `GET /healthz` |
| `POST /api/pilot/v1/chat` | Pilot `POST /v1/chat`，Accept 支持 JSON 和 text/event-stream |
| `POST /api/pilot/v1/chat/stream` | Pilot `POST /v1/chat/stream`，逐事件转发 |

`GET /healthz` 和 `/api/healthz` 检查网关存活。`GET /readyz` 和 `/api/readyz` 并发探测两个上游，两者均返回 200 时返回 200，否则返回 503。

业务响应的状态码与 JSON 原样保留。上游无法连接返回 502，等待上游响应超时返回 504。

网关生成 `X-Gateway-Request-ID`。Python 当前独立生成 `X-Request-ID`，网关保留该头及响应正文中的 request_id，并在日志中记录两者，便于关联。网关自身错误的 request_id 与其 X-Request-ID 一致。日志不记录查询字符串、请求正文或凭证。

## 验证

```powershell
go test ./...
go vet ./...
go build -o ../.tools/aisle-gateway.exe ./cmd/gateway
```

测试使用本机 HTTP fixture 验证请求路径、查询参数、聊天正文、响应状态及内容、请求编号、超时、离线和健康检查。启动网关、Rank、Pilot 和 [本地 Qwen](../AislePilot/docs/qwen-local.md) 后，在 frontend 中设置 `$env:AISLE_LIVE_SERVICES = '1'` 并运行 `npm.cmd run test:e2e -- tests/services-live.spec.ts`，可验证搜索、详情和购物对话。

## 容器

`docker build -t aisleai-gateway gateway`（主仓库根目录）可构建非 root 的独立镜像。容器监听 `:8090`，需通过环境变量指定容器可访问的 Rank/Pilot 地址。现有前端部署的 Nginx 转发到宿主机 `8090`；如网关在宿主机运行，应监听容器可访问的地址。网关与 Python 的发布暂不包含在现有前端发布工作流内。
