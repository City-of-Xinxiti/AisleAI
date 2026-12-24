# AisleAI 待学习与待验证知识点

核对日期为 2026-12-24。本轮 12 项中已完成 11 项编码，剩余第 ⑤ 项 **TorchRec 多机训练与漂移触发自动重训**。此前还需接入 **Agent 训练与反馈、生产推理部署、真实流量 A/A 与 A/B**。

当前优先验证独立人工搜索相关性、新品与长尾推荐、真实停留和订单数据。新模型按配置启用。

- **待接入**表示已有实验、脚本或部分服务能力，还需接入目标流程。
- **待验证**表示已有可运行路径，还缺独立样本、目标环境实测或验收报告。
- **待学习**表示需要结合项目说明原理和方案取舍。

学习主线从两个问题开始。搜索时，相关商品在哪一步落选？对话时，助手依据什么决定追问、查商品或补查证据？

## 1. AisleRank 搜索与排序

[默认配置](../AisleRank/src/aislerank/config.py)使用 `hybrid`，由 [TF-IDF 与 BM25 做 RRF 融合](../AisleRank/src/aislerank/retrieval/hybrid.py)。[全目录实验](../AisleRank/experiments/indexed/optimization.md)使用 `indexed`，有独立的候选生成、粗排和精排路径。评测时分别记录引擎、目录和策略版本。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 召回与排序漏斗 | 待验证 | hybrid 和 indexed 已完成样本回放。扩大独立相关性查询，复核 SQL 预过滤和商品落选原因，比较全目录阶段耗时。 |
| 查询日志与改写 | 待验证 | [日志挖掘](../AisleRank/src/aislerank/retrieval/rewrite.py)聚合零结果、无操作、跨类目和配件冲突。至少 3 位访客在 5 分钟内改搜且有正反馈时提取纠错与同义候选。实例共享热词和规则，零结果时重查并保留筛选。补真实查询零结果率和 Recall@10 对照。 |
| 多语言理解与独立标注 | 待验证 | 用[标注工具](../AisleRank/src/aislerank/evaluation/review.py)覆盖美妆、家电、乐器合计至少 100 条查询，按规范词分开开发集与验收集。复核中英文表达、复杂否定、变体冲突及套装中属性归属，记录 0–3 级相关性和证据。 |
| 召回通道与动态配额 | 待验证 | [轻量 SPLADE 和 ColBERT](../AisleRank/src/aislerank/retrieval/matching.py)已在本地训练并索引 420,510 件商品。100 条留出标题片段的原商品 Recall@100 均为 99%。15 条固定查询直调 Rank，复测为 38.60 QPS、P95 63.88 ms。用独立人工标注比较各路独有相关商品、融合配额及延迟。 |
| 反馈学习与排序偏差 | 待验证 | [反馈模型](../AisleRank/src/aislerank/ranking/feedback.py)按时间切分，以历史位置点击率估计倾向，逆权重上限为 10。已用 40 组模拟请求验证基线对照、MLflow 两版发布和回滚。补随机曝光校准与真实 NDCG 对照。 |
| 学习排序与灰度 | 待验证 | 对向量、LambdaMART、Cross-Encoder 分别评估业务过滤后的最终列表。按[晋级条件](../AisleRank/src/aislerank/services/rollout.py)核对至少 30 条独立人工评分查询，两策略前十全部有标注，候选 NDCG 提升、召回不下降且 P95 不超过 300 ms，再做影子对照、真实灰度和回滚，依据结果决定默认策略。 |
| 商品图谱与配件检索 | 待验证 | 品牌、型号、适配与替换关系已接入可选图召回。用真实商品独立标注复测关系 F1、配件 Recall@10 和整机配件误入率。 |
| 增量索引与容量 | 待验证 | [增量发布](../AisleRank/src/aislerank/data/incremental.py)已用全目录验证词项、SPLADE 和 ColBERT 增删改、双副本切换与回滚。稠密向量复用未变标题，重建 FAISS，已用测试编码器验证删除后的行号重排。补 BGE 和多语言实际权重全库实测、网关长压与跨机切换。 |

## 2. AisleRank 推荐与实时特征

[推荐分桶](../AisleRank/src/aislerank/services/products.py)中 ItemCF 独立组和多兴趣组默认各占 0%。默认混合策略仍可使用共现邻居、内容相似度和热门补位。[分群模型](../AisleRank/src/aislerank/recommendation/indexed.py)可为有 2–5 条近期历史的用户调用 LightGBM。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 分层推荐 | 待验证 | 已完成 193 位用户的时间切分回放。补独立时间窗、分群 LightGBM、全量向量策略及多样性重排对照。 |
| 实时画像与时点一致性 | 待验证 | [推荐打分](../AisleRank/src/aislerank/recommendation/policy.py)读取 Feast 小时点击率及近期兴趣，按事件与接收时间回放。单机 Kafka → Flink → Feast → Rank 联调中，两次曝光、一次点击重复投递后点击率为 0.5。补跨节点迟到事件和长时间窗一致性。 |
| 冷启动与探索 | 待验证 | 已接入类目偏好、热度、轮换候选及末位 UCB 或 Thompson 探索。193 位用户的固定候选回放中，基线、UCB、Thompson 的 Hit@10 分别为 38.34%、38.86%、38.34%。补新用户、新品及低曝光分群的长期收益。 |
| 多任务与样本偏差 | 待验证 | [四任务训练](../AisleRank/src/aislerank/evaluation/joint.py)预测点击、点击成交、详情可见时长和 24 小时归因金额。6,046 条模拟曝光、16 组对照中选出原始样本 ESMM，测试集时长与金额 MAE 分别为 25.13 秒、277.93 美分。补真实曝光倾向、时长缺失率与订单对账。 |
| 深度推荐、图学习与迁移 | 待验证 | [图推荐](../AisleRank/src/aislerank/evaluation/attribute_graph.py)聚合标题、类目、推断品牌、价格及邻居。193 位用户中，两种属性聚合的 Hit@10 均为 37.82%，ItemCF 为 38.86%。新品 33 人、长尾 12 人，各策略命中均为 0。扩大留出集，检查新品召回，再做属性、序列长度、多兴趣和跨语言迁移对照。 |
| 生成式召回 | 待验证 | [语义码训练和回放](../AisleRank/src/aislerank/evaluation/stage5.py)限定目录有效码，同码按向量相似度区分。3,000 件商品、193 位用户，Hit@10 为语义码 35.23%、向量 37.31%、BM25 37.82%、混合推荐加语义码 39.38%。无效和重复商品均为 0。补全目录影子流量与延迟分位数。 |
| 增量学习与模型更新 | 待接入 | 接入 TorchRec 多机分片训练与成熟标签漂移触发的自动重训。验证跨卡通信、热点负载、增量与全量训练的历史样本损失、模型审批和服务回切。 |

## 3. AislePilot 需求理解、工具调用与 Agent 流程

[AgentLoop](../AislePilot/src/aislepilot/agent/loop.py)结合规则和模型生成需求决策。[检索规划](../AislePilot/src/aislepilot/agent/planner.py)已支持翻页、改写、补查详情和模型恢复。`native_recovery=false` 时，恢复步骤仍可调用模型生成结构化 `NextStep`。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 需求理解与澄清 | 待验证 | 已输出状态、模型调用与决策流程，完成四种澄清模式的固定响应回放。补千问完整推理、语义重复追问率及计费成本。 |
| 多角色协作与规划搜索 | 待验证 | 已实现规则多步和宽度 2 的规划搜索。复测真实模型的证据补查、终止与工具成本。 |
| 工具授权与审计 | 待验证 | 商品工具和 MCP 共用[访客分钟配额](../AislePilot/src/aislepilot/tools/quota.py)。PostgreSQL 联调中 8 次并发争用 2 个名额，2 次执行，6 次记录限额。管理员可按工具、状态、访客摘要和请求 ID 查询。补跨机长压和审计保留期核验。 |
| 安全评测 | 待验证 | 五组共 200 条合成用例通过，已接入运行器与 CI，输出分类通过率、误拦截率和失败阶段。补独立实测样本与真实模型回放。 |
| 会话记忆与幂等 | 待验证 | 已完成 SQLite 快照恢复、PostgreSQL 并发和签名链路重试验证。补迁移演练、跨实例故障恢复与长期摘要质量评测。 |
| 固定任务与模型实测 | 待验证 | 固定任务已扩展为 350 条开发和 150 条验收任务，另保留口语盲测。对固定任务和 Phase3 生成任务分别跑完千问推理与人工评分。 |
| 证据与 Judge 校准 | 待验证 | 用[校准函数](../AislePilot/src/aislepilot/evaluation/judge.py)公布事实性、实用性、重复追问的人工交集样本数与一致率。按轨迹归因工具参数、商品身份、证据缺失及引用错误，比较词项、向量、交叉编码器和评论证据。 |
| 图片分类 | 待验证 | 现有 13 条耳机标注。按品类和模型版本补充独立校准集与验证集，按[现有规则](../AislePilot/src/aislepilot/evaluation/visual_index.py)检查两组各至少 25 条达到阈值且精度均达 98%，报告误删情况。 |
| 训练与反馈 | 待接入 | 用真实购物纠错和偏好数据扩展 SFT、DPO 与强化学习实验，分析小模型偏好得分下降原因。按独立任务复测，保存训练样本、模型和评测版本，打通反馈筛选、再训练及回滚。 |
| 推理部署 | 待接入 | 部署生产推理服务，与本地 Ollama 在同一任务集对照大模型、轻量路由和蒸馏方案，报告成功率、首段延迟、整轮 P50/P95、并发容量和每次成功成本。 |

## 4. 广告投放与归因

[投放](../AisleRank/src/aislerank/commerce/ads.py)从相关商品中选择一个广告位。管理台按计划展示模拟积分、归因金额、CPA 与 ROI。模拟 ROI 按每积分一美分计算。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 广告库与定向召回 | 待验证 | 广告主授权、计划、广告组、创意、审核和四类定向已接入。通过创意 ID 和请求 ID 核对命中条件。补全目录投放样本验收。 |
| 预估、竞价与计费 | 待验证 | [单广告位竞价](../AisleRank/src/aislerank/commerce/auction.py)用历史平滑 pCTR、pCVR 计算 eCPM，支持 GSP、VCG 和保留价。CPC 按首次有效点击计费，oCPM 按目标转化出价、首次曝光计费。已验证赢家、价格、预算和重复事件。补真实预测校准。 |
| 预算、频控与混排 | 待验证 | 已验证固定与竞价位置、小时和日预算预留、频控、重复点击和锁超时回退。12 次并发争用一份预算时分配一次。补真实流量下的填充率、P95 和自然点击对比。 |
| 广告事件与增量 | 待验证 | [归因与增量](../AisleRank/src/aislerank/commerce/auction.py)按访客计算满 24 小时的实验组与留出组转化率差，展示样本量和 Newcombe–Wilson 95% 置信区间。已验证末次点击、等分多触点及缺组处理。补真实订单对账和留出实验。 |

## 5. 事件、实验与数据质量

[Rank 事件接口](../AisleRank/src/aislerank/api/routes.py)已有请求、位置、策略和商品来源字段。共享模式可按列表还原推荐策略。[前端](../frontend/src/components/service-workspace.tsx)把 `session_id` 用于聊天，对话商品事件携带会话、追踪和最终列表位置。共享模式下，成交归因读取导入的业务订单。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 埋点与会话归因 | 待验证 | 聊天卡片已登记最终顺序并关联曝光、点击、收藏和加购。订单导入、24 小时归因窗口和广告标识已接入，补业务订单对账。 |
| 实验分流与曝光 | 待验证 | [网关](../gateway/internal/gateway/experiments.go)与 Rank 按访客和实验层统一分桶，记录分配组、实际返回策略、曝光、点击及订单。已验证白名单、实验时段、搜索回退和跨语言分桶。补真实流量分配比例与回退率核对。 |
| A/A 与 A/B | 待接入 | 将模拟中的最小可检测效应、样本比例失配检查（SRM）和 CUPED 接到实际曝光。预估样本量，约定停止规则，先跑 A/A，再完成真实流量 A/B。按变体报告样本量、效应量、置信区间、显著性、护栏和上线决定。 |
| 指标字典与看板 | 待验证 | 管理台已按版本展示搜索、推荐、对话和广告指标，支持离线报告、订单导入和 CSV 导出。补真实订单与模型用量对账。 |
| 问题样本与标注 | 待验证 | [双人盲标](../AisleRank/src/aislerank/evaluation/blind.py)已接入分歧裁决、一致率与 Cohen’s κ。全目录两策略已生成 40 条查询、639 个查询与商品组合，待两人独立评分和裁决。后续按月抽检失败样本并回放。 |
| 商品数据质量 | 待验证 | 已扫描三类共 420,510 条记录。按目录版本定期复查异常、验证图片地址和品类冲突，跟踪修复结果。 |

## 6. 身份、授权与传输

配置共享密钥后，[网关](../gateway/internal/gateway/identity.go)签发访客 Cookie 并对 Rank 请求做 HMAC 签名，[Rank](../AisleRank/src/aislerank/api/identity.py)负责验签。[Pilot 路由](../gateway/internal/gateway/handler.go)已接入访客签名、限流、请求体限制和流式转发。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| JWT 与 OAuth 2.0 | 待学习 | 拆解 JWT 的头部、载荷、签名，区分签名与加密。画出授权码流程、访问令牌和刷新令牌的生命周期，说明网关如何校验和传递用户身份，以及用户授权与现有 HMAC 请求签名各自解决的问题。 |
| TLS 与 mTLS | 待学习 | 结合[网关入口](../gateway/cmd/gateway/main.go)和上游连接，画出单向与双向 TLS 的认证过程。说明 CA、证书链、客户端证书签发与轮换、Go `tls.Config` 配置，以及 mTLS 与 HMAC 的组合和取舍。 |
| 账号与访问控制 | 待验证 | 已完成访客购物、邮箱注册、JWT 会话轮换、管理员授权、CSRF 校验及账号隔离联调。补预发布多设备验证。 |
| Pilot 网关接入 | 待验证 | 已完成签名访客、偏好、会话删除、重试和 SSE 联调。补预发布负载下的超时、限流与取消实测。 |
| Pilot 调用 Rank | 待验证 | 已用签名 RankClient 验证搜索、详情、推荐、最终列表登记与网关曝光归属。补千问真实对话复测。 |

## 7. 平台、交付与协作

[单机联调记录](../AisleRank/deploy/local/results.md)覆盖 PostgreSQL、Redis、Kafka、Flink、Feast、Elasticsearch 和 Triton，包含跨实例读写、重复事件和依赖异常测试。[现有 CI](../.github/workflows/services-ci.yml)会启动 PostgreSQL、Redis 和 Kafka 执行平台测试。

| 知识点 | 进度 | 剩余工作与验收 |
| --- | --- | --- |
| 批流任务与集群 | 待验证 | 按[平台部署说明](../AisleRank/deploy/README.md)验证真实事件入仓、Flink 窗口清理、Spark 回填、Airflow 定时与重试、Feast 跨节点一致性、Elasticsearch 快照切换和 Triton 动态批处理排队。 |
| 后端发布 | 待验证 | 三服务非 root 镜像、健康检查、Compose 和摘要发布脚本已配置。执行预发布构建、晋级和回切演练。 |
| 指标与追踪 | 待验证 | [前端](../frontend/src/lib/diagnostics.ts)按版本、类别和错误码去重上报。管理台按提示词版本统计调用量、成功率、延迟和成本。补预发布告警送达与实际模型账单核对。 |
| 容量、一致性与故障演练 | 待验证 | 核算每千次搜索、推荐、对话的 CPU、内存和模型成本。压测并发提交、重复投递、缓存一致性、实例退出和扩缩容。在预发布环境演练 Rank 或模型服务中断，复盘错误码、降级、告警与恢复时间。 |
| 数据生命周期 | 待验证 | 已实现分项期限、本人导出、清除历史、注销去标识化、定时任务和本地预览。临时库到期删除已验证。补部署环境的清理周期和备份核验。 |
| 镜像与依赖 | 待验证 | Rank、Pilot、网关、前端 Dockerfile 已固定基础镜像摘要，[校验脚本](../scripts/pin_images.py)已接入 CI。补镜像构建、SBOM 和发布产物归档验证。 |
| 回归门禁 | 待验证 | 普通提交继续运行回归。仅搜索策略晋级要求签名的独立双人标注和[质量检查](../AisleRank/src/aislerank/evaluation/promotion.py)。待完成人工评分后在远端 CI 验证晋级结果。 |
| 协作与决策记录 | 待验证 | 已补 Issue、PR、RFC、ADR、发布及故障复盘模板。下次发布后归档预发布和回切记录。 |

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
