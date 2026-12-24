# AisleAI 验证进展与学习清单

2026-12-24 核对原 42 项，**已验证 3 项**、**部分验证 29 项**、**待人工 7 项**、**待环境 3 项**。另有 4 项待接入、2 项待学习。

已验证的三项为分层推荐、广告库与定向召回、Pilot 签名调用 Rank。部分验证列出本轮数据与后续验收条件。待人工和待环境按主要缺口归类。18 个自动验证阶段均已执行成功。搜索与推荐保留原默认策略。

Python 主套件通过 262 条，跳过的 2 条在 PostgreSQL 和流式联调中执行。两个联调套件分别通过 13 和 6 条。前端常规测试通过 19 条，真实服务 3 条，交易流程另在 PostgreSQL 联调中执行。Go 竞态检查、构建、Compose 配置和本机部署回滚演练通过。

本轮使用全库 `6b2e905ba73c8647535d` 共 420,510 件商品。搜索样本库为 3,000 件。标题片段用于查回原商品，人工相关性另行评分。推荐按评分至少 4 分的首次用户商品组合切分，新品指历史窗无正反馈，长尾指 1–5 次。千问使用本地 Ollama `qwen3:0.6b`，任务报告记录调用量、令牌与耗时。

学习主线从两个问题开始。搜索时，相关商品在哪一步落选？对话时，助手依据什么决定追问、查商品或补查证据？

## 1. AisleRank 搜索与排序

[默认配置](../AisleRank/src/aislerank/config.py)使用 `hybrid`，由 [TF-IDF 与 BM25 做 RRF 融合](../AisleRank/src/aislerank/retrieval/hybrid.py)。[全目录实验](../AisleRank/experiments/indexed/optimization.md)使用 `indexed`，有独立的候选生成、粗排和精排路径。评测时分别记录引擎、目录和策略版本。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 召回与排序漏斗 | 部分验证 | 120 条中英文查询。样本 hybrid 有 9 条空结果，全库 indexed 全部召回，SQL 候选 193,542 个，过滤后 148,086 个。保留逐查询原因和耗时，待人工确认误筛。 |
| 查询日志与改写 | 部分验证 | 样本 hybrid、RRF 和规则配额各有 9 条空结果。重写和筛选保留路径通过回归。待用真实改搜日志比较零结果率和 Recall@10。 |
| 多语言理解与独立标注 | 待人工 | 三类商品合计 110 条查询、105 个规范查询，全部留作验收。待按规范词另划开发集，双人标记中英文、复杂否定、变体及套装的 0–3 级相关性与证据。 |
| 召回通道与动态配额 | 部分验证 | 全库 SPLADE、ColBERT 各召回 36,000 个候选，融合后 64,834 个。100 条标题片段经最终列表过滤后，indexed 和融合策略的原商品 Recall@10 为 89% 和 90%，Recall@100 均为 90%。待人工评估各通道独有相关商品与配额。 |
| 反馈学习与排序偏差 | 部分验证 | 时间切分、倾向加权、模型发布与回滚已做模拟验证。待用随机曝光校准倾向，按真实点击和人工标注核对 NDCG。 |
| 学习排序与灰度 | 待人工 | 全库 120 条查询中，indexed 和融合策略的 P95 在并行建库时为 279 和 429 ms，建库后复测为 117 和 165 ms。稠密向量策略实测 272 ms。晋级要求至少 30 条独立双人评分、两策略前十标注完整、NDCG 提升、召回不降、P95 ≤ 300 ms。向量、LambdaMART 和 Cross-Encoder 仍需逐个通过[门禁](../AisleRank/src/aislerank/services/rollout.py)再灰度。 |
| 商品图谱与配件检索 | 待人工 | 全库回放覆盖整机、配件、品牌和型号，约束检查通过。待标注真实适配与替换关系，计算关系 F1、配件 Recall@10 及整机配件误入率。 |
| 增量索引与容量 | 部分验证 | 词项、SPLADE、ColBERT 已完成双副本切换和回滚。全库 BGE 和多语言向量删除、更新、新增、行号重排、双副本一致性和回滚通过，两模型各复用 50/52 个分片。96 条额外查询相对精确近邻的平均 Recall@100 分别为 98.44% 和 99.50%，单条最低为 71% 和 74%。待跨机切换和向量服务持续压测。 |

## 2. AisleRank 推荐与实时特征

[推荐分桶](../AisleRank/src/aislerank/services/products.py)中 ItemCF 独立组和多兴趣组默认各占 0%。默认混合策略仍可使用共现邻居、内容相似度和热门补位。[分群模型](../AisleRank/src/aislerank/recommendation/indexed.py)可为有 2–5 条近期历史的用户调用 LightGBM。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 分层推荐 | 已验证 | 对 4,561,136 条去重的用户与商品正反馈按时间切分，开发和测试各 5,000 人。测试集上 ItemCF、BGE 内容、向量混合、分群 LightGBM、再加 MMR 的 Hit@10 分别为 1.30%、0.58%、1.14%、1.32%、1.28%。MMR 前后标题差异度从 0.908 变为 0.938。 |
| 实时画像与时点一致性 | 部分验证 | Kafka → Flink → Feast → Rank 中，重复点击后 CTR 为 1/2，重启消费进程并补入曝光后为 1/3。另回放 19,000 条事件，1,000 条重复、759 条迟到，2,000 个窗口差异为 0。待跨节点长时间窗验证。 |
| 冷启动与探索 | 部分验证 | 193 人样本中基线、UCB、Thompson 的 Hit@10 为 38.34%、38.86%、38.34%。全库测试中，ItemCF、标题混合、预留两个低频位的 Hit@10 为 1.30%、1.02%、0.96%。待跟踪新用户和低曝光商品长期收益。 |
| 多任务与样本偏差 | 部分验证 | 6,046 条模拟曝光、16 组对照，原始样本 ESMM 的停留和金额 MAE 为 25.13 秒、277.93 美分。待核对真实曝光倾向、时长缺失率和业务订单。 |
| 深度推荐、图学习与迁移 | 部分验证 | 193 人图模型回放中，两种属性聚合 Hit@10 均为 37.82%。扩大到 5,000 人后，ItemCF、标题混合和低频探索在 899 个新品目标上分别命中 0、2、3 个，在 648 个长尾目标上命中 1、4、4 个。待扩大图模型、序列、多兴趣与跨语言对照。 |
| 生成式召回 | 部分验证 | 3,000 件商品、193 位用户，语义码、向量、BM25 和语义码融合的 Hit@10 为 35.23%、37.31%、37.82%、39.38%，无效和重复商品均为 0。待全目录影子流量与延迟分位数。 |
| 增量学习与模型更新 | 待接入 | 接入 TorchRec 多机分片训练与成熟标签漂移触发的自动重训。验证跨卡通信、热点负载、增量与全量训练的历史样本损失、模型审批和服务回切。 |

## 3. AislePilot 需求理解、工具调用与 Agent 流程

[AgentLoop](../AislePilot/src/aislepilot/agent/loop.py)结合规则和模型生成需求决策。[检索规划](../AislePilot/src/aislepilot/agent/planner.py)已支持翻页、改写、补查详情和模型恢复。`native_recovery=false` 时，恢复步骤仍可调用模型生成结构化 `NextStep`。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 需求理解与澄清 | 部分验证 | 固定响应回放覆盖四种澄清模式和 500 条状态用例。千问验收集 251 轮对话，整轮 P50 为 4.87 秒、P95 为 13.55 秒，完全相同的重复追问占 3.59%。待人工复核语义重复和实际计费。 |
| 多角色协作与规划搜索 | 部分验证 | 单步、规则、宽度 2 搜索在 6 条千问任务中各通过 6 条，工具调用分别为 7、7、26 次。修复预算解析后，500 条固定响应任务各通过 359 条，工具调用分别为 776、992、2,454 次。待扩大复杂补查与终止条件的独立任务集。 |
| 工具授权与审计 | 部分验证 | 共享 PostgreSQL 配额下，8 次并发争用 2 个名额，执行 2 次、限额 6 次。审计筛选通过。待跨机长压和部署环境保留期核验。 |
| 安全评测 | 部分验证 | 外部输入、权限、隔离、隐私和正常购物各 40 条合成用例全部通过，误拦截为 0。待独立实测样本与真实模型专项回放。 |
| 会话记忆与幂等 | 部分验证 | SQLite 恢复、PostgreSQL 迁移和共享会话、签名重试以及浏览器连续对话通过。待跨机故障演练和长期摘要人工评分。 |
| 固定任务与模型实测 | 部分验证 | 千问修复前通过开发集 173/350、验收集 54/150、口语盲测 49/50、Phase3 专项抽样 43/50。预算任务从 0/50 提高到 50/50，单列为修复后回归。待用新任务复测否定条件、话题切换、撤销要求和多轮比较，并完成人工评分。 |
| 证据与 Judge 校准 | 待人工 | 验收集商品身份和引用均通过 113/113，工具参数通过 162/165。千问对 8 轮回答完成自动评分，三项人工交集均为 0，一致率为空。待补事实性、实用性、重复追问人工评分及词项、向量、交叉编码器、评论证据对照。 |
| 图片分类 | 待人工 | 耳机标注中校准集 7 条、验证集 6 条。CLIP 实测 8 类共 52 张图片，全部完成推理，41 个图文冲突进入复核，自动剔除 0 个。每个品类和版本需两组各至少 25 条达到阈值，精度均达 98%，并核对误删。 |
| 训练与反馈 | 待接入 | 用真实购物纠错和偏好数据扩展 SFT、DPO 与强化学习实验，分析小模型偏好得分下降原因。按独立任务复测，保存训练样本、模型和评测版本，打通反馈筛选、再训练及回滚。 |
| 推理部署 | 待接入 | 部署生产推理服务，与本地 Ollama 在同一任务集对照大模型、轻量路由和蒸馏方案，报告成功率、首段延迟、整轮 P50/P95、并发容量和每次成功成本。 |

## 4. 广告投放与归因

[投放](../AisleRank/src/aislerank/commerce/ads.py)从相关商品中选择一个广告位。管理台按计划展示模拟积分、归因金额、CPA 与 ROI。模拟 ROI 按每积分一美分计算。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 广告库与定向召回 | 已验证 | 全目录检索吉他、洗发水、咖啡机，每类各投放一次 CPC 和 oCPM。6 次均按来源、商品、创意、请求和位置匹配，混排前后商品集合一致。四类定向另有自动回归。 |
| 预估、竞价与计费 | 部分验证 | GSP、VCG、保留价和预算回归通过。全库样本中，CPC 首次有效点击计费，oCPM 首次曝光计费，重放不重复扣费。待真实 pCTR、pCVR 校准。 |
| 预算、频控与混排 | 部分验证 | 12 次并发争用一份预算只分配一次。全库 6 条投放达到频控后均停止展示。待真实流量下填充率、P95 和自然点击对比。 |
| 广告事件与增量 | 部分验证 | 末次点击、等分多触点、缺组处理和 Newcombe–Wilson 95% 区间通过模拟验证。待与真实订单对账并运行满 24 小时的留出实验。 |

## 5. 事件、实验与数据质量

[Rank 事件接口](../AisleRank/src/aislerank/api/routes.py)已有请求、位置、策略和商品来源字段。共享模式可按列表还原推荐策略。[前端](../frontend/src/components/service-workspace.tsx)把 `session_id` 用于聊天，对话商品事件携带会话、追踪和最终列表位置。共享模式下，成交归因读取导入的业务订单。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 埋点与会话归因 | 部分验证 | 最终列表位置、会话、曝光、点击、收藏、加购和导入订单的归因回归通过。待与业务订单逐笔对账。 |
| 实验分流与曝光 | 部分验证 | 10,000 个模拟访客重复分配一致，搜索基线和候选为 9,464 和 536，推荐 ItemCF 和混合组为 5,039 和 4,961。候选退出时网关切回词项检索。待核对真实比例与回退率。 |
| A/A 与 A/B | 待接入 | 将模拟中的最小可检测效应、样本比例失配检查（SRM）和 CUPED 接到实际曝光。预估样本量，约定停止规则，先跑 A/A，再完成真实流量 A/B。按变体报告样本量、效应量、置信区间、显著性、护栏和上线决定。 |
| 指标字典与看板 | 部分验证 | 管理台、订单导入、版本指标和 CSV 导出完成本地回归。待与业务订单、模型用量账单对账。 |
| 问题样本与标注 | 待人工 | 原有 40 条查询、639 个组合，新增 70 条、1,044 个组合。两批分开保存，待两人独立评分、裁决、计算一致率与 Cohen’s κ，按月抽检。 |
| 商品数据质量 | 部分验证 | 扫描 420,510 条，缺标题 37、缺图 107、缺价格 271,164、疑似品类冲突 93。原始币种均缺失，149,346 条有价商品按 USD 处理。抽检 60 个图片地址，首次 58 个可用，另 2 个重试成功。待复核冲突与源数据修复。 |

## 6. 身份、授权与传输

配置共享密钥后，[网关](../gateway/internal/gateway/identity.go)签发访客 Cookie 并对 Rank 请求做 HMAC 签名，[Rank](../AisleRank/src/aislerank/api/identity.py)负责验签。[Pilot 路由](../gateway/internal/gateway/handler.go)已接入访客签名、限流、请求体限制和流式转发。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| JWT 与 OAuth 2.0 | 待学习 | 拆解 JWT 的头部、载荷、签名，区分签名与加密。画出授权码流程、访问令牌和刷新令牌的生命周期，说明网关如何校验和传递用户身份，以及用户授权与现有 HMAC 请求签名各自解决的问题。 |
| TLS 与 mTLS | 待学习 | 结合[网关入口](../gateway/cmd/gateway/main.go)和上游连接，画出单向与双向 TLS 的认证过程。说明 CA、证书链、客户端证书签发与轮换、Go `tls.Config` 配置，以及 mTLS 与 HMAC 的组合和取舍。 |
| 账号与访问控制 | 部分验证 | 访客、邮箱注册、JWT 会话轮换、管理员授权、CSRF 和账号隔离在本机通过。待预发布多设备复测。 |
| Pilot 网关接入 | 部分验证 | 签名访客、偏好、删除、重试和 SSE 联调通过。逐段拼接的回复与最终文本一致。待预发布负载下验证超时、限流和取消。 |
| Pilot 调用 Rank | 已验证 | 浏览器经 Go 网关调用 Pilot，使用本地千问连续两轮选购麦克风，签名访问 Rank 并返回商品。真实服务的搜索、对话和移动端偏好共 3 条测试通过。 |

## 7. 平台、交付与协作

[单机联调记录](../AisleRank/deploy/local/results.md)覆盖 PostgreSQL、Redis、Kafka、Flink、Feast、Elasticsearch 和 Triton，包含跨实例读写、重复事件和依赖异常测试。[现有 CI](../.github/workflows/services-ci.yml)会启动 PostgreSQL、Redis 和 Kafka 执行平台测试。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 批流任务与集群 | 部分验证 | 单机 PostgreSQL、Redis、Kafka 集成和 Flink、Feast 重启回放通过。待真实入仓、窗口清理、Spark 回填、Airflow 重试、跨节点一致性、Elasticsearch 快照及 Triton 排队实测。 |
| 后端发布 | 待环境 | Compose 配置、部署失败恢复和回滚脚本本地通过。远端 Service CI 构建三服务镜像通过。待预发布环境晋级和回切。 |
| 指标与追踪 | 部分验证 | 前端错误去重、提示词版本统计和追踪 ID 完成本地回归。待验证告警送达并核对实际模型账单。 |
| 容量、一致性与故障演练 | 部分验证 | 1、10、50、100 并发各轮共 750 次搜索，首次 2 次超时。调整连接池后，四轮各 750 次均成功，候选退出时回退词项检索，恢复用时 4.00–10.07 秒。50 并发共享客户端时 6,000 次有 1 次超时。独立客户端复测持续 301 秒，成功 83,000/83,000。待跨机长压、扩缩容、推荐与对话成本、模型中断及预发布告警实测。 |
| 数据生命周期 | 部分验证 | 临时库到期删除和清理预览通过。用 pg_dump 和 pg_restore 恢复到独立空库，6 条投放记录逐字段一致。待核验部署环境定时清理与备份周期。 |
| 镜像与依赖 | 待环境 | 四份基础镜像摘要校验通过。Service CI 已构建三服务并生成 SBOM。上次前端容器冒烟和网关独立构建失败，已调整探活重试及 Go 构建参数，待远端重跑和核对归档。 |
| 回归门禁 | 待人工 | 普通提交回归和本地晋级条件测试通过。搜索晋级需独立双人签名评分，普通提交跳过晋级。待评分完成后触发远端 search_promotion。 |
| 协作与决策记录 | 待环境 | 已有 Issue、PR、RFC、ADR、发布和复盘模板。待真实发布后归档预发布与回切记录。 |

## 8. 基础验证入口

在仓库根目录运行，产物写入 `data/processed/stage5`。使用 PostgreSQL 时设置 `RANK_POSTGRES_DSN` 并执行项目迁移。目录版本取自 Rank 的 `/readyz`。新策略按配置启用，推荐影子模式保留原返回列表，并记录候选重合数和耗时。

| 操作 | 入口 |
| --- | --- |
| 搜索规则 | `python -m aislerank.retrieval.rewrite <目录版本> data/processed/stage5/rules.json`。按列表保留周期每天运行，实例设置 `RANK_QUERY_RULES` 后重启。 |
| 排序模型 | `python -m aislerank.evaluation.feedback_job --root data/processed/stage5/rank --catalog <目录版本> --origin live --debias --activate`。indexed 服务设置 `RANK_FEEDBACK_MODEL=data/processed/stage5/rank/live`。回滚使用同一 root 和 origin 加 `--rollback`，重启加载。 |
| 词项副本 | `python -m aislerank.data.incremental <副本目录> --base <索引文件> --copies 2`。后续改用 `--changes <变更.jsonl>` 或 `--rollback`。每行包含 base、dataset、record_id、op，upsert 附完整 product，delete 按来源删除。设置 `RANK_ENGINE=indexed`、`RANK_REPLICA_ROOT`，各实例分别设 `RANK_REPLICA_NUMBER` 为 0、1。 |
| 推荐实验 | `python -m aislerank.evaluation.stage5` 输出 recall.json 和 semantic.json。`python -m aislerank.evaluation.joint` 输出 joint.json 和 model.json。真实训练追加 `--live --catalog <目录版本>`，商品目录用 `--root` 指定，结果在 live 子目录。 |
| 推荐服务 | `RANK_GENERATIVE_PATH` 指向 semantic.json，`RANK_MULTITASK_PATH` 指向 model.json。实时画像用 `RANK_REALTIME_PROFILE=true` 和 `RANK_FEAST_URL`，探索用 `RANK_EXPLORE=ucb` 或 `thompson`，影子对照用 `RANK_RECOMMENDATION_SHADOW=true`。 |
| 模拟广告 | `RANK_AD_MODE=auction`，`RANK_AD_PRICING=gsp` 或 `vcg`，`RANK_RESERVE_ECPM` 设置千次曝光底价，`RANK_AD_HOLDOUT` 设置留出百分比。管理员在运营概览查看归因与增量。 |

使用 compose.platform.yaml 时，推荐、查询规则与广告选项使用同名的 `AISLE_` 前缀，容器内的产物目录为 `/stage5`。

## 9. 本轮验证入口

在仓库根目录执行。检索与模型训练使用 AisleRank 的 experiments 依赖，数据库迁移版本为 `rank_stage6`。本轮产物保存在 `data/processed/stage6`。

| 操作 | 入口 |
| --- | --- |
| 全库检索 | `python -m aislerank.retrieval.matching data/processed/stage5/full.db data/processed/stage6/matching`。把模块名换为 `aislerank.evaluation.matching_replay` 复测。服务设 `RANK_ENGINE=indexed`、`RANK_INDEX_PATH` 和 `RANK_MATCHING_ROOT`。 |
| 索引同步 | 第 8 节副本命令在初始化和每次变更时都加 `--matching-root data/processed/stage6/matching`。稠密向量另加 `--vector-root <向量目录> --encoder-root <编码器目录>`，编码器目录包含 `bge-small-en-v1.5` 和 `multilingual`。 |
| 推荐 | `python -m aislerank.evaluation.joint --folder data/processed/stage6` 生成 model.json。用 `RANK_DWELL_WEIGHT` 和 `RANK_REVENUE_WEIGHT` 调权，默认均为 0。`python -m aislerank.evaluation.attribute_graph` 生成 sage.json 和 pin.json，`RANK_GRAPH_REC_PATH` 选择其一。 |
| Compose | 设置 `AISLE_RANK_TORCH=1` 后重新构建 Rank。全库副本使用 `AISLE_ENGINE=indexed`、`AISLE_REPLICA_ROOT=/stage6/replicas`、`AISLE_MATCHING_ROOT=/stage6/matching`。访客工具配额 `AISLE_TOOL_QUOTA_PER_MINUTE` 默认 30。 |
| 实验 | `AISLE_EXPERIMENTS` 由网关与 Rank 共享。搜索示例为 `[{"id":"s1","layer":"search","variants":{"base":95,"candidate":5}}]`，`AISLE_RANK_CANDIDATE` 指定候选服务。推荐层 `recommendation` 支持 hybrid、itemcf、multi_interest。 |
| 盲标 | `python -m aislerank.evaluation.blind prepare --queries data/processed/stage6/queries.jsonl` 汇集两策略前十。设置 `RANK_REVIEW_TOKENS` 为包含 a、b、judge 的 JSON 对象，各口令互异且至少 16 字符。运行 `python -m aislerank.evaluation.blind serve` 后访问 `http://127.0.0.1:8010`。 |
| 晋级 | 设置至少 32 字符的 `RANK_REVIEW_SECRET`，运行 `python -m aislerank.evaluation.blind export` 生成 review/human.json。在 GitHub 的 search-promotion 环境配置同一密钥、`RANK_GATEWAY_SECRET`、`RANK_JUDGMENTS_URL`、`RANK_BASE_URL` 与 `RANK_CANDIDATE_URL`，手动运行 Service CI 并选中 `search_promotion`。 |
| 镜像 | `python scripts/pin_images.py` 校验摘要。更新时加 `--update`，核对 amd64 和 arm64 清单。 |

## 10. 自动复验

在仓库根目录激活 `.venv` 后运行 [验证入口](../scripts/validate.py)。`python scripts/validate.py --resume` 按代码和输入版本复用成功阶段，`python scripts/validate.py --only search recommend` 单独复测指定阶段。报告在 `data/processed/validation/`，`summary.json` 汇总执行状态，`run-阶段名.log` 记录执行过程。模型质量看各自的 JSON 指标和失败用例。千问原始成绩见 dev、holdout、blind 目录的 summary.json，Phase3 按 phase3/quality.json 的专项检查计分，预算修复回归见 budget/summary.json。

| 阶段 | 数据与运行条件 |
| --- | --- |
| checks、postgres、commerce | 两个 Python 子项目及测试依赖、coverage、pgserver、Go、Node、浏览器和 Compose。临时 PostgreSQL 自动迁移并单独恢复备份。 |
| catalog、visual、search | Amazon 三类原始元数据、search_sample、stage5/full.db、stage6/matching。盲标原池在 stage6/review，新增池在 validation/review。CLIP 仅执行抽样复核。 |
| models、recommend、dense、segments | Amazon 评论、Rank 的 experiments、operations 依赖和本地 ONNX 编码器。先执行 dense 再执行 segments。编码器放在 `.tools/validation/encoders` 下的 bge-small-en-v1.5、multilingual、clip-vit-base-patch32 目录，各含 tokenizer.json 和 onnx/model_quantized.onnx。 |
| pilot、browser、planning、qwen、budget | 固定响应、签名浏览器联调、三种规划、千问任务和预算专项。使用 `.tools/validation/ollama/ollama` 和 `.tools/validation/models` 模型库，`VALIDATION_MODEL` 选择本地模型。 |
| stream、load、soak | Kafka 和 Flink 使用 `.tools/stream5`，Feast 使用 `.tools/feast` 与 stage5/feast 的临时副本。Redis 位于 `.tools/validation/deps/bin`。压测使用 15 条固定热查询和本机双 Rank，负载波动会影响延迟。 |

远端基线为提交 `085eeeeb`。[Service CI](https://github.com/City-of-Xinxiti/AisleAI/actions/runs/51489721470) 通过。[前端](https://github.com/City-of-Xinxiti/AisleAI/actions/runs/51489721377) 和[网关](https://github.com/City-of-Xinxiti/AisleAI/actions/runs/51489721297) 的工作流修改待下一次远端运行核验。
