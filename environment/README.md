# 本地开发环境

这里管理工具链和基础依赖。前端位于 `frontend/`，Go 统一网关位于 `gateway/`，两个 Python 服务位于 `AisleRank/` 和 `AislePilot/`。Rank 已实现 TF-IDF 搜索基线；高级排序、跨语言转换与 Pilot Agent 尚未实现。Go 负责请求路由、超时、健康检查和追踪，登录、收藏等业务待后续扩展。

## 在项目目录打开开发终端

```powershell
powershell.exe -NoExit -ExecutionPolicy Bypass -Command ". ./scripts/activate-dev.ps1"
```

如果当前 PowerShell 允许执行本地脚本，也可以直接点加载：

```powershell
. ./scripts/activate-dev.ps1
```

设置只影响该终端及其子进程。脚本不修改系统 PATH、注册表或持久执行策略。
关闭终端即可恢复原来的环境。使用 `npm.cmd` 可避免 PowerShell 拦截 npm.ps1。

## 工具位置

| 工具 | 位置 |
| --- | --- |
| Python 3.12.16 | `.tools/python/`；项目解释器 `.venv/Scripts/python.exe` |
| uv | `.tools/uv/uv.exe` |
| Go 1.27.5 | `.tools/go/bin/go.exe` |
| Node.js 24.24.0 LTS / npm | `.tools/node-v24.24.0-win-x64/` |
| Git | 复用 `C:/Program Files/Git/cmd/git.exe` |

Go 和 Node 安装包已与官网 SHA-256 核对。系统原有的 Node 保留，开发终端优先使用工作区的 LTS 版本。
版本和校验信息见 `installed.json`。这些路径绑定当前工作区，移动目录后需要重新创建虚拟环境。

## Python 依赖

`requirements.in` 列出环境所需的直接依赖，`requirements.lock` 固定所有依赖版本和下载哈希。
包含 FastAPI/Uvicorn、HTTPX/Pydantic/Pydantic Settings、NumPy/Pandas/PyArrow/scikit-learn，以及 pytest/Ruff。两个服务各自的 `pyproject.toml` 声明运行与开发依赖，环境锁用于当前工作区复现。

在已加载环境的终端中恢复依赖：

```powershell
uv pip sync environment/requirements.lock --python .venv/Scripts/python.exe --require-hashes --system-certs
uv pip install --python .venv/Scripts/python.exe --no-deps --system-certs -e ./AisleRank -e ./AislePilot
```

## 验证

```powershell
go version
node --version
npm.cmd --version
git --version
python --version
python -m pip check
python environment/check_python.py
```

Python 检查会执行 TF-IDF、Parquet 往返读写和内存 HTTP 请求，不读取原始数据、不启动常驻服务。
`pip sync` 会移除锁文件外的本地包，因此同步后需按上述第二条命令重新安装两个 editable 服务包。
前端已使用 Node/npm 创建 React + TypeScript + Vite 工程，接入 Tailwind CSS 和 shadcn/ui；启动方式见 `frontend/README.md`。
Docker、数据库、Redis、CUDA/PyTorch 尚未安装，待对应需求明确后添加。

所有 SDK、虚拟环境与包缓存均保存在 `.tools/`、`.venv/` 并由 Git 忽略。
