# AisleAI 前端

AisleRank 和 AislePilot 共用的展示入口。使用 React、TypeScript、Vite、Tailwind CSS 和 shadcn/ui。

## 本地开发

在仓库根目录的 PowerShell 中执行：

```powershell
. ./scripts/activate-dev.ps1
cd frontend
npm.cmd ci
npm.cmd run dev
```

打开终端显示的本地地址。开发服务器默认仅监听本机。

## 后端联通

页面默认通过 Go 网关查询商品。开发服务器可使用 `/?catalog=sample` 打开本地样本界面。购物助手使用[本地 Qwen](../AislePilot/docs/qwen-local.md)。准备模型后，在两个独立终端从主仓库根目录分别运行以下命令。

```powershell
. ./scripts/activate-dev.ps1
cd AisleRank
python -m uvicorn aislerank.main:app --host 127.0.0.1 --port 8001 --reload
```

```powershell
. ./scripts/activate-dev.ps1
cd AislePilot
python -m uvicorn aislepilot.main:app --host 127.0.0.1 --port 8002 --reload
```

另开一个终端启动 Go 网关：

```powershell
. ./scripts/activate-dev.ps1
cd gateway
go run ./cmd/gateway
```

首次安装依赖请先按主仓库 README 操作。`vite dev` 与 `vite preview` 将所有 `/api` 请求转发到 `http://127.0.0.1:8090` 的 Go 网关，再由网关调用 Python。网关的环境变量、超时和启动方法见 [gateway/README.md](../gateway/README.md)。

| 前端请求（均经过 Go 网关） | 最终上游 | 用途 |
| --- | --- | --- |
| `/api/rank/healthz` | `http://127.0.0.1:8001/healthz` | Rank 连接状态 |
| `/api/rank/v1/products/search?q=...` | Rank 搜索接口 | 英文关键词、分页、分组展开、预算/币种、最低评分和排序选项 |
| `/api/rank/v1/products/{id}` | Rank 详情接口 | 商品详情和来源 |
| `/api/pilot/healthz` | `http://127.0.0.1:8002/healthz` | Pilot 连接状态 |
| `/api/pilot/v1/chat` | Pilot 对话接口 | 消息、会话编号和访客标识，支持 JSON 与流式回复 |
| `/api/pilot/v1/chat/stream` | Pilot 流式接口 | status、delta、products、done 和 error |

Rank 搜索支持吉他、咖啡机、麦克风等中文词和英文关键词。预算需要币种和已知价格。默认每页 12 条，同一父商品在默认结果序列中最多 2 条。详情按来源精确查询。点击“为我推荐”获取当前浏览器访客的结果，浏览与收藏会更新下一次推荐。

排序选项包括相关性、价格升序和平均评分降序。商品请求超时为 30 秒，对话请求超时为 130 秒。

在原页面的导航中选择“购物助手”，聊天区在当前页面内展开。点击“历史对话”可搜索和切换对话。正式目录与样本目录分别在当前标签页的 `sessionStorage` 中保存最近 20 段对话，空间不足时优先保留近期记录。新对话从独立会话开始，切回历史对话时沿用对应的 `session_id`。删除操作移除当前标签页中的对话记录。

如需更改网关地址，复制 `.env.example` 为 `.env.local` 并修改 `GATEWAY_PROXY_TARGET`，重启 Vite。旧的 `RANK_PROXY_TARGET` / `PILOT_PROXY_TARGET` 不再使用。Python 上游地址在 Go 进程中通过 `GATEWAY_RANK_URL` / `GATEWAY_PILOT_URL` 设置。`VITE_RANK_API_BASE` / `VITE_PILOT_API_BASE` 是浏览器访问的接口前缀，在构建时写入，默认保留 `/api/rank` 与 `/api/pilot`。前端环境变量不能放密钥。

生产镜像内 Nginx 将 `/api/` 代理到 `host.docker.internal:8090` 的 Go 网关，Compose 已添加宿主机网关映射。宿主机运行网关时，需设置 `GATEWAY_ADDR` 使其监听容器可访问的地址；Python 可继续只监听网关可访问的本机地址。网关部署在其他机器或 Docker 网络时，应调整 `nginx.conf` 上游地址。8090 避开了生产前端使用的宿主机 8080。Go 网关和 Python 服务仍需单独启动或部署，现有前端发布流程不负责启动它们。

## 检查与构建

```powershell
npm.cmd run lint
npm.cmd run build
npm.cmd run preview
```

`build` 先执行 TypeScript 检查，再构建到 `dist/`。`preview` 用于本地预览构建结果。

## 结构和约定

- `src/App.tsx`：侧边导航、收藏、详情、商品对比和实验结果。
- `src/components/catalog-view.tsx`：商品搜索、品类、预算、排序与空状态。
- `src/components/assistant-view.tsx` 提供历史对话菜单、聊天记录、输入框和商品卡片区。
- `src/components/use-conversations.ts` 管理会话切换、请求和历史记录。
- `src/components/product-art.tsx`：通过原始图片 URL 按需加载，保留懒加载和失败状态。
- `src/data/amazon-products.json`：12 件 Amazon Reviews 2023 历史商品记录，含图片来源与数据版本。
- `src/data/catalog.ts`：目录类型、关键词筛选与本地规则助手，后续由 API 适配器替换。
- `src/components/ui/`：通过 shadcn CLI 引入的基础组件，可直接修改。
- `src/index.css`：Tailwind 入口和 shadcn 主题变量。
- `src/lib/utils.ts`：组件样式工具。
- `components.json`：shadcn 配置；`@/` 指向 `src/`。

增加基础组件：

```powershell
npx.cmd shadcn@latest add input dialog
```

静态演示模式是独立的本地展示，商品图片、原始名称、店铺及参数来自同一条历史元数据记录。支持关键词搜索、品类筛选、收藏（本机浏览器保存）、详情来源和最多 3 件商品对比。12 件样本中 10 件价格缺失，2 件只有历史价格数值，均无明确币种：缺失价格显示未知，有数值的标注历史记录及币种未标注。USD 预算会排除缺失价格/币种的记录，价格排序暂不可用。不会把这些历史记录当作当前售价或库存。

静态演示中的购物助手使用本地规则，不连接大模型、不保留跨轮约束、不执行购买。后端模式调用 Pilot 对话接口。实验结果页没有虚构模型成绩。LLM 密钥保留在后端，不能放入前端环境变量。

商品记录是随前端打包的静态小样本，图片通过 `<img src="原始图片URL">` 在浏览器运行时请求，不再复制到前端或构建产物中。使用原生 `loading="lazy"`，浏览器按距离视口的情况加载并正常利用 HTTP 缓存；外链失效时显示图片不可用。该方式需要浏览器能访问 Amazon 图片域名。

新环境执行 `npm ci` 即可构建，无需下载完整数据集。原始数据与图片提取清单齐备时，可在仓库根目录重建目录：

```powershell
. ./scripts/activate-dev.ps1
python scripts/export-frontend-catalog.py
```

导出脚本核验商品 ID、名称与原始图片 URL 的对应关系，不再读取或复制图片文件，不修改原始数据。来源中的图片 SHA-256 是先前提取样本时的记录，不保证外部服务器将来返回相同内容。这些静态样本仅用于静态演示；后端模式单独通过 API 查询，不会混用数据。

## 浏览器验证

```powershell
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

也可使用已安装的 Microsoft Edge：

```powershell
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
```

测试覆盖搜索/预算/空结果、来源详情、收藏持久化、对比上限、演示聊天及手机布局。截图保存在 `test-results/`。如果终端配置了 HTTP 代理，需要让 `127.0.0.1,localhost` 绕过代理，否则本地服务探测可能失败。

API 工程测试使用明确的 fixture 响应，覆盖参数映射、商品详情、501/空结果/网络失败区分，以及会话 ID 传递和重置。启动 Go 网关和真实的两个 Python 后端后，还可以验证完整链路及网关请求编号：

```powershell
$env:AISLE_LIVE_SERVICES = '1'
npm.cmd run test:e2e -- tests/services-live.spec.ts
```

联通测试检查真实健康状态、搜索与详情、收藏、推荐、网关请求编号以及 Pilot 对话入口。

## 发布与部署

已提供 GitHub Actions 检查、GHCR 镜像发布，以及 staging/production 的 Docker Compose 部署和回滚脚本。服务器接入、审批规则与实际发布步骤见 [部署说明](../deploy/README.md)。

## 购物助手联调

购物页沿用 `/api/pilot/v1/chat`，通过 Accept 请求事件流，兼容原有 JSON。浏览器把 localStorage 中的 `aisle-visitor` 作为 X-Aisle-Visitor 发送，sessionStorage 保存当前标签页最近 20 个对话。删除页面历史会清除该标签页的记录。偏好可在聊天中用“查看购物偏好”和“清空购物偏好”管理。

在 AisleAI 根目录准备好 Python、Go、Node、本地 Ollama 和 Rank 后，运行两轮麦克风实测。Playwright 独立启动 Pilot、网关和预览服务，端口分别为 18102、18190 和 15173。

```powershell
. ./scripts/activate-dev.ps1
Set-Location frontend
npm.cmd run build
$env:NO_PROXY = "127.0.0.1,localhost"
$env:PLAYWRIGHT_CHANNEL = "msedge"
$env:AISLE_LIVE_PILOT = "1"
node node_modules/@playwright/test/cli.js test --config playwright.pilot.config.ts
```
