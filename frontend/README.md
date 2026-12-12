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
- `src/components/assistant-view.tsx`：演示对话、快捷问题与目录候选。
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

当前是可交互的前端演示，商品图片、原始名称、店铺及参数来自同一条历史元数据记录。支持关键词搜索、品类筛选、收藏（本机浏览器保存）、详情来源和最多 3 件商品对比。12 件样本中 10 件价格缺失，2 件只有历史价格数值，均无明确币种：缺失价格显示未知，有数值的标注历史记录及币种未标注。USD 预算会排除缺失价格/币种的记录，价格排序暂不可用。不会把这些历史记录当作当前售价或库存。

购物助手仍使用本地规则，不连接大模型、不保留跨轮约束、不执行购买。实验结果页没有虚构模型成绩。后续对接 Python/FastAPI，LLM 密钥保留在后端，不能放入前端环境变量。

商品记录是随前端打包的静态小样本，图片通过 `<img src="原始图片URL">` 在浏览器运行时请求，不再复制到前端或构建产物中。使用原生 `loading="lazy"`，浏览器按距离视口的情况加载并正常利用 HTTP 缓存；外链失效时显示图片不可用。该方式需要浏览器能访问 Amazon 图片域名。

新环境执行 `npm ci` 即可构建，无需下载完整数据集。原始数据与图片提取清单齐备时，可在仓库根目录重建目录：

```powershell
. ./scripts/activate-dev.ps1
python scripts/export-frontend-catalog.py
```

导出脚本核验商品 ID、名称与原始图片 URL 的对应关系，不再读取或复制图片文件，不修改原始数据。来源中的图片 SHA-256 是先前提取样本时的记录，不保证外部服务器将来返回相同内容。当前尚未通过后端 API 动态查询商品。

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

## 发布与部署

已提供 GitHub Actions 检查、GHCR 镜像发布，以及 staging/production 的 Docker Compose 部署和回滚脚本。服务器接入、审批规则与实际发布步骤见 [部署说明](../deploy/README.md)。
