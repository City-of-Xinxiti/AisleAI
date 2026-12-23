# AisleAI 开发与交付手册

## macOS 工作区

在主仓库根目录执行。Python 使用 3.12，另需 Go、Node.js、npm 和 uv。

```sh
uv venv --python 3.12
source .venv/bin/activate
uv pip install -r environment/requirements.lock
uv pip install -e './AisleRank[platform,telemetry]' -e './AislePilot[platform]' coverage
(cd frontend && npm ci && npm run build && npm run lint)
(cd gateway && go vet ./... && go test -race ./...)
python scripts/check-service-contracts.py
python -m pytest -q AisleRank/tests AislePilot/tests
python scripts/regression.py
python scripts/fixture-search.py
python scripts/pilot-replay.py data/processed/ci --ci
(cd frontend && PLAYWRIGHT_CHANNEL=chrome npm run test:e2e -- --workers=2)
```

设置 TEST_PILOT_DSN 指向专用 PostgreSQL 测试库后，运行以下集成测试。测试会执行迁移并启动临时网关和两个 Python 服务。

```sh
python -m pytest -q scripts/test_attribution.py scripts/test_stack.py AislePilot/tests/test_shared_sessions.py
```

## 离线复现

```sh
python scripts/catalog-audit.py
sh scripts/search-replay.sh
python -m aislerank.data.index --metadata data/processed/search_sample --output data/processed/trace-index.db
RANK_ENGINE=indexed RANK_INDEX_PATH=data/processed/trace-index.db python -m aislerank.evaluation.funnel --output data/processed/indexed 麦克风 咖啡机 吉他 香水 'guitar strings' 'coffee filter'
python scripts/recommend-replay.py
python scripts/pilot-replay.py data/processed/pilot-v1
python -m aislepilot.evaluation.phase3 data/processed/state
python -m aislepilot.evaluation.cases data/processed/issues.sqlite --ingest data/processed/pilot-v1/single-hybrid > data/processed/issues.jsonl
python -m aislepilot.evaluation.cases data/processed/issues.sqlite --find ':intent' --replay
```

目录审计的 --probe 10 按品类检测前十个 Amazon 主图链接。搜索报告指定 --product 和父商品 ID 可查看落选路径。推荐脚本将原始评论投影为开发样本中的商品、用户、评分和时间，结果位于 search_sample/replay.json。回放按源码摘要和任务内容续跑。修改输入后使用新输出目录。

失败库支持 --find 查询，--resolve 后依次给出案例 ID、根因和修复版本。--replay 重放模型与商品观察并对已解决案例执行门禁。--live 后接输出目录，用当前服务重测。--import-file 读取导出的 JSONL。评测目录保留逐轮输入及商品证据，只采集评测任务。

### 策略对照

- Rank 使用 RANK_GRAPH_ENABLED、RANK_CANDIDATE_POLICY 和 RANK_CANDIDATE_BUDGET。候选策略包括 legacy、rrf、equal、rules、learned。默认 legacy，实验预算默认 300。RANK_NEURAL_DIR 和 RANK_MULTILINGUAL_DIR 分别加载双塔及多语言模型。训练和数据构建沿用 [Rank 实验说明](../AisleRank/experiments/README.md)。
- 使用已配置的 hybrid 目录，执行 `python -m aislerank.evaluation.compare_budget labels.json data/processed/channels`。输入为 JSON 数组，每条含 query、split 和 grades。split 为 dev 或 holdout。grades 从商品 ID 映射到 0–3 级，2 级及以上计为相关。可加 part 标记配件查询，accessories 列出整机查询中的配件 ID。输出 comparison.json 的 weights 可作为 RANK_CHANNEL_WEIGHTS 的 JSON 值。权重按开发集相关命中比例做加一平滑。edges.jsonl 保存图谱边。
- RANK_MMR_STRENGTH 默认 0，实验设为 0.3。推荐从初排结果取四倍候选，逐次权衡原始排名和与已选商品的最大标题相似度。
- RANK_EXPERIMENTS 读取 JSON 数组。例如 `[{"id":"rec-a","layer":"recommendation","variants":{"itemcf":10,"hybrid":90}}]`。start 和 end 是秒级时间戳，左闭右开。whitelist 将访客映射到变体。enabled 关闭时恢复原策略。recommendation 层驱动推荐策略，其他层记录分配。搜索网关继续使用已有灰度配置。
- Pilot 使用 PILOT_PLANNER 选择 single、rules、beam，PILOT_CLARIFICATION 选择 rules、model、gain、hybrid。PILOT_ALLOWED_TOOLS 配置可用的商品工具。每轮默认 5 次，连接重试消耗同一配额。

### 千问实测

启动本机 Ollama 和 Rank 服务，使用已下载的 qwen3:14b。默认 Rank 地址为 http://127.0.0.1:8001。以下命令直接访问本机 Rank。签名模式下设置 PILOT_SERVICE_SECRET 与 RANK_PILOT_SECRET 一致。

```sh
python -m aislepilot.evaluation.runner data/processed/qwen-fixed
python -m aislepilot.evaluation.runner data/processed/qwen-blind --split blind
for split in dev validation holdout; do
  python -m aislepilot.evaluation.phase3 "data/processed/qwen-$split" --mode live --split "$split"
done
```

按 [Pilot 评分规范](../AislePilot/docs/evaluation.md) 填写 reviews.jsonl，并用 --report 重算。模型使用量和人工交集分别统计。

## 部署与回切

基础环境先执行 `python scripts/build-search-sample.py`，再执行 `docker compose up -d --build --wait`。入口为 http://127.0.0.1:8090/readyz。Pilot 使用宿主机 Ollama，PILOT_OLLAMA_BASE_URL 可指定容器可达的模型地址。

账号、广告、管理台和清理任务见[第四阶段操作与验收](stage4.md)。

平台环境设置 RANK_DB_PASSWORD、AISLE_GATEWAY_SECRET 和 AISLE_PILOT_SECRET。两个密钥分别设置，长度至少 32 字节。使用 URL 可用的数据库密码。平台包含 PostgreSQL、Redis、Kafka、事件投递、Prometheus 和 Grafana。

```sh
docker compose -f compose.yaml -f compose.platform.yaml config --quiet
docker compose -f compose.yaml -f compose.platform.yaml up -d --build --wait
```

平台启动时先执行 Rank Alembic 迁移，Pilot 在首次启动建表。切换会话库时先暂停会话写入，PILOT_DATABASE_PATH 指向源 SQLite 文件或 PostgreSQL DSN。backup 创建新文件，restore 使用空目标库，verify 核对四张表的内容。

```sh
python -m aislepilot.memory.backend backup data/processed/sessions.json
PILOT_DATABASE_PATH="$TARGET_DSN" python -m aislepilot.memory.backend restore data/processed/sessions.json
PILOT_DATABASE_PATH="$TARGET_DSN" python -m aislepilot.memory.backend verify data/processed/sessions.json
```

镜像晋级清单每行一项，变量名为 AISLE_GATEWAY_IMAGE、AISLE_RANK_IMAGE、AISLE_PILOT_IMAGE，等号右侧填写仓库地址及 @sha256 摘要。预发布和生产使用不同主机。先运行 `sh deploy/release.sh candidate.env staging`，核对就绪、查询、聊天流和事件归属。记录通过的清单，在生产主机运行 `sh deploy/release.sh candidate.env production`。回切运行 `sh deploy/release.sh previous.env production`。新增归因列可与旧版读写并存。

排查故障时，先看 Grafana 的网关错误、Pilot 分阶段耗时和 Rank 搜索 P95。按 X-Gateway-Request-ID 查询网关和 Pilot 日志，再按 traceparent 关联 Rank 服务。PILOT_OTLP_ENDPOINT 和 RANK_OTLP_ENDPOINT 指定 OTLP HTTP traces 接收地址。告警配置见 [服务规则](../deploy/services-alerts.yml)。
