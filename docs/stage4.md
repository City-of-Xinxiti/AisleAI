# 第四阶段实现与验收

2026-12-23 在本地临时 PostgreSQL、Go 网关、Rank、Pilot 和 Chrome 上联调。六项功能的入口是购物页、管理台和评测运行器。广告默认关闭，扣费采用模拟积分。

## 启动与账号

按[开发手册](operations.md)安装依赖并准备平台环境。另设独立的 `AISLE_ACCOUNT_SECRET`，使用至少 32 字节的随机密钥。平台 Compose 将其传给 Rank 的 `RANK_ACCOUNT_SECRET`。本地直启时给 Rank 设置 `RANK_POSTGRES_DSN`、`RANK_GATEWAY_SECRET`、`RANK_PILOT_SECRET` 和 `RANK_ACCOUNT_SECRET`，给 Pilot 配置同一数据库和 `PILOT_COMMERCE_METRICS=true`。三把密钥各自独立。

```sh
docker compose -f compose.yaml -f compose.platform.yaml up -d --build --wait
cd frontend
npm run dev
```

访客可直接购物。在首页点“登录”进入邮箱注册，密码长度为 10 至 128 个字符。勾选合并时迁移访客收藏、对话和偏好。已有账号的收藏和偏好优先，分别保留最多 500 条和 20 条。注册后，在仓库根目录的另一个终端为首个管理员授权，替换命令中的邮箱。

```sh
docker compose -f compose.yaml -f compose.platform.yaml exec rank python -m aislerank.commerce.retention --admin admin@example.org
```

刷新后打开“我的账号”中的“进入管理台”，或直接访问 `/admin`。管理员在“账号权限”开通或关闭广告主权限。关闭权限会暂停该账号的投放。广告主可管理自己的计划，管理员可审核全部计划。

[账号服务](../AisleRank/src/aislerank/commerce/accounts.py)使用 Argon2id 保存密码摘要。登录生成七天 JWT 与服务端会话，刷新轮换会话，退出撤销当前会话。JWT 使用 HttpOnly Cookie，预发布和生产设置 Secure。[网关](../gateway/internal/gateway/accounts.go)校验会话和写请求的 `X-Aisle-CSRF`，账号写请求另带 `X-Aisle-App: web`。网关签名传递身份，Rank 和 Pilot 按签名用户隔离数据。

## 广告计划和定向

管理台新建计划时填写商品 ID、出价、小时预算和日预算。可选关键词、品牌、类目、币种、价格上下限、起止时间与频控。计划包含一个广告组和一条基于目录商品的创意。草稿提交后进入审核，审核通过进入投放期。商品卡显示“广告”，接口中的 `ad_id`、`campaign_id` 对应创意和计划。管理员可通过请求 ID 在 `ad_delivery` 核对位置、模式、定向条件、价格和曝光扣费时间。

[混排](../AisleRank/src/aislerank/commerce/ads.py)只从相关性搜索当前页中选择，保留目录记录身份、筛选条件和卡片总数。关键词任一命中即可，其余已填写条件同时满足。类目使用目录识别的配件或商品族，缺省取数据集名。品牌匹配标题。非相关性排序、分组展开、少于三张卡片的页面沿用自然顺序。

| AISLE_AD_MODE | 位置 |
| --- | --- |
| off | 全部自然结果 |
| fixed | 第三位 |
| auction | 存在另一广告主参与有效竞价时为第二位，单一广告主为第三位 |

修改环境后重建 Rank 容器。直启 Rank 使用 `RANK_AD_MODE`。每次最多展示一条广告。有效出价取出价、剩余小时预算与剩余日预算的最小值。模拟点击价为其他广告主最高有效出价加一，最高为赢家有效出价，单一广告主支付一积分。预算按 UTC 小时和自然日计算。数据库行锁串行预留，十分钟内先曝光再点击可结算一次。未扣费的预留十分钟后释放。每访客每创意默认每日三次，Redis 缓存达到上限的判断五分钟，数据库负责最终核对。广告选择遇到锁超时会返回自然结果。

## 指标字典

管理台按 UTC 日期、场景、版本、首张卡片所属数据集与广告模式聚合。线上默认查看近 30 天。日期筛选包含结束日。表格支持 CSV 下载。请求用服务端请求 ID 去重，对话重试按访客和幂等键去重。比率用 0 至 1 表示，缺少分母时显示空值。

| 指标 | 分子、分母和窗口 |
| --- | --- |
| 搜索与推荐成功率 | 返回后十分钟内至少一次点击、收藏或加购的请求数除以请求数 |
| 结果覆盖率 | 返回至少一张商品卡的请求数除以请求数 |
| CTR | 十分钟内有曝光且随后点击的位置数除以曝光位置数，按请求和位置去重 |
| 人均点击深度 | 十分钟内去重点击位置数除以当组去重访客数 |
| 加购率 | 十分钟内同时有点击和加购的请求数除以有点击的请求数 |
| 成交 CVR | 有归因订单的请求数除以有点击的请求数，匹配请求、用户和位置，点击至支付最多 24 小时 |
| 推荐人均成交额 | 推荐归因金额之和除以该组去重访客数，单位为美分 |
| 广告 | 填充率为实际分配数除以合格广告位数。模拟收益为已结算点击价之和。分别统计空位、异常回退、曝光、有效点击与自然点击 |
| 对话 | 线上成功率按成功回复数除以请求数。离线完成率按通过任务数除以已评任务数。模型用量为输入和输出 token 之和 |
| 延迟 | 各场景服务处理时间的第 95 百分位，单位为毫秒。搜索包含广告选择 |

[导入器](../AisleRank/src/aislerank/commerce/imports.py)读取受信任的本地文件。使用与 Rank 相同的 `RANK_POSTGRES_DSN`。离线版本、数据集、场景和指标名相同的记录按最新结果更新。搜索和推荐使用指标名到数值的 JSON 对象，Agent 使用评测生成的 summary.json。订单输入为 JSON 数组，每条记录包含唯一的 order_id、列表请求 request、从 1 开始的 position、含时区的 paid 和美元金额 cents，重复订单 ID 只计一次。

```sh
python -m aislepilot.evaluation.runner data/processed/stage4/safety --safety
python -m aislerank.commerce.imports safety data/processed/stage4/safety/safety.json --version stage4
python -m aislerank.commerce.imports agent data/processed/qwen-fixed/summary.json --version qwen-fixed
python -m aislerank.commerce.imports orders orders.json
```

## 保留期限与数据操作

账号菜单可导出本人数据、清除历史或注销。清除历史删除对话、偏好、检查点、列表与事件，解除指标和投放记录的访客关联。注销同时移除账号、购物车、收藏、登录会话和所属广告计划。近期推荐缓存按版本失效，缓存生存期五分钟。

[共享库清理](../AisleRank/src/aislerank/commerce/retention.py)默认保留行为、列表、订单和线上指标 180 天，对话 90 天，偏好 180 天，轨迹检查点 30 天，工具与操作审计 90 天，模拟投放流水 365 天，幂等回执 7 天。偏好自身过期时间也生效。管理台可调整期限并预览数量。手动执行时加 `--apply` 写入删除结果。Compose 的 `retention` 配置启用后立即运行，随后每 24 小时执行一次。

```sh
python -m aislerank.commerce.retention
python scripts/retention_local.py --database data/processed/pilot.sqlite3 --reports data/processed/stage4
```

本地脚本接受多个 `--database` 路径，分别指定 Pilot 和 Rank 的 SQLite 文件。旧会话缺少活动时间时计入 undated 并保留。评测目录按文件修改时间保留 30 天，范围为 traces.jsonl、pending.jsonl、flows.md、safety.json 和 safety.md。外部消息队列、日志和备份使用各自的保留策略。

## 验收记录

- [安全评测](../AislePilot/src/aislepilot/evaluation/safety.py)已接入 CI。外部指令、越权工具、身份隔离、联系方式脱敏和正常购物各 40 条，合计 200 条通过，正常样本误拦截 0 条。JSON 保存失败用例编号和执行阶段，Markdown 汇总各组通过率。覆盖应用规则层，真实模型表现另行评测。
- [集成测试](../scripts/test_stack.py)使用独立测试数据库。12 次搜索并发争用一个积分，1 次获广告位。两个广告主出价 9 和 5 时赢家预留 6 积分。验证重复点击、先点后曝光、日频控、锁超时、缓存异常、账号授权与撤销、订单去重、数据导出、预览和到期清理。
- [Chrome 联调](../frontend/tests/commerce.spec.ts)覆盖管理员登录、建计划、审核、广告展示、收藏持久化、退出与新用户注册。使用临时测试库并设置 TEST_PILOT_DSN 后运行下列命令。前端开发端口 5173 由测试进程启动。

```sh
AISLE_BROWSER_TEST=1 PLAYWRIGHT_CHANNEL=chrome python -m pytest -q scripts/test_attribution.py scripts/test_stack.py AislePilot/tests/test_shared_sessions.py
```
