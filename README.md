# AisleAI

商品发现与智能购物助手，包含 AisleRank 搜索推荐和 AislePilot 购物 Agent。

共享前端位于 [`frontend/`](frontend/README.md)，采用 React + TypeScript + Vite、Tailwind CSS 和 shadcn/ui。

发布流程、环境接入和回滚说明见 [`deploy/README.md`](deploy/README.md)。

## 后端学习骨架

- [AisleGateway](gateway/README.md)：Go 统一后端入口，默认本地端口 8090；负责转发、健康检查、超时与请求追踪。
- [AisleRank](AisleRank/README.md)：搜索推荐服务，默认本地端口 8001。
- [AislePilot](AislePilot/README.md)：购物 Agent 服务，默认本地端口 8002。
- [接口约定](contracts/README.md)：两个独立包共享的商品契约与请求边界。

Rank 已接通元数据加载、英文 TF-IDF 召回、预算/最低评分过滤、排序选项、分组分页和详情查询。首次搜索或详情请求按配置加载目录并建立索引，健康检查不触发加载。多语言转换、评论证据核实、个性化、学习排序、推荐和 Pilot Agent 尚未实现；推荐与聊天仍返回 501。先阅读两个项目的 `docs/learning-tasks.md`。

首次安装或恢复开发环境后，在主仓库根目录执行：

```powershell
. ./scripts/activate-dev.ps1
uv pip install --python .venv/Scripts/python.exe --system-certs -e './AisleRank[dev]' -e './AislePilot[dev]'
python scripts/check-service-contracts.py
```

在主仓库根目录运行 `python scripts/build-search-sample.py` 可从本地三个类别各复制前 1,000 行真实元数据到 `data/processed/search_sample/`，不改写原文件。按 [Rank README](AisleRank/README.md) 配置目录后，在两个终端分别启动 Python 服务。第三个终端加载开发环境，进入 `gateway` 执行 `go run ./cmd/gateway`；第四个终端进入 `frontend` 执行 `npm.cmd run dev`。请求链路为 `前端 → Go 网关 :8090 → Rank :8001 / Pilot :8002`。搜索可用英文 `guitar`、`cleanser` 等关键词验证；开发时可通过 `/?catalog=sample` 查看本地商品样本。代理配置见 [前端 README](frontend/README.md)。

`AisleRank/` 与 `AislePilot/` 是 Git 子模块：提交时先在各自仓库保存并推送变更，再在主仓库更新子模块指针。新克隆主仓库需 `git submodule update --init --recursive`；CI 检查的是已提交的子模块版本。
