# AisleAI

商品发现与智能购物助手，包含 AisleRank 搜索推荐和 AislePilot 购物 Agent。

共享前端位于 [`frontend/`](frontend/README.md)，采用 React + TypeScript + Vite、Tailwind CSS 和 shadcn/ui。

发布流程、环境接入和回滚说明见 [`deploy/README.md`](deploy/README.md)。

## 后端学习骨架

- [AisleRank](AisleRank/README.md)：搜索推荐服务，默认本地端口 8001。
- [AislePilot](AislePilot/README.md)：购物 Agent 服务，默认本地端口 8002。
- [接口约定](contracts/README.md)：两个独立包共享的商品契约与请求边界。

服务入口、配置、日志、健康检查和 API 结构已经搭好。核心学习模块仅有签名与 TODO：合法业务请求返回 501，不自动读取数据、不调用模型、不执行检索或训练。先阅读两个项目的 `docs/learning-tasks.md`，再从对应任务文件开始实现。

首次安装或恢复开发环境后，在主仓库根目录执行：

```powershell
. ./scripts/activate-dev.ps1
uv pip install --python .venv/Scripts/python.exe --system-certs -e './AisleRank[dev]' -e './AislePilot[dev]'
python scripts/check-service-contracts.py
```

随后在两个终端分别进入对应子目录，按各自 README 的命令启动。现有前端尚未连接这两个骨架服务。

`AisleRank/` 与 `AislePilot/` 是 Git 子模块：提交时先在各自仓库保存并推送变更，再在主仓库更新子模块指针。新克隆主仓库需 `git submodule update --init --recursive`；CI 检查的是已提交的子模块版本。
