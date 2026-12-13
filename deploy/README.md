# 发布与部署

当前实现前端的企业式发布基础：PR 检查、容器构建、镜像仓库、测试/正式环境、健康检查和回滚。后端尚未创建，暂不部署后端。

```text
feature 分支 → PR → Frontend checks → 审核合并 main
                                      ↓
                       手动 Publish frontend image
                                      ↓
                     检查 → 构建 → 容器冒烟 → GHCR
                                      ↓ 镜像 digest
                         Deploy frontend → staging
                                      ↓ 人工验收
                    同一个 digest → production 环境审批
                                      ↓
                       健康检查 → 上线 / 尝试恢复旧版
```

## 已有配置

| 文件 | 用途 |
| --- | --- |
| `.github/workflows/frontend-ci.yml` | PR、main 推送时执行 Lint、类型检查、构建、部署脚本测试和容器冒烟检查 |
| `.github/workflows/frontend-publish.yml` | 从 main 手动构建并发布已冒烟验证的镜像到 GHCR |
| `.github/workflows/frontend-deploy.yml` | 手动选择环境和 digest，通过 SSH 部署或回滚 |
| `frontend/Dockerfile` | Node 构建，Nginx 非 root 运行静态文件 |
| `frontend/nginx.conf` | SPA 回退、HTML 不缓存、带哈希资源长期缓存、健康检查 |
| `deploy/frontend/compose.yaml` | 前端运行配置，端口仅绑定服务器本机，日志轮转 |
| `deploy/frontend/deploy.sh` | 部署锁、拉取镜像、等待健康、记录版本、失败恢复和手动回滚 |

发布和部署工作流仅允许选择 main。现在只发布 `linux/amd64` 镜像，服务器应使用 x86_64 Linux。

## 首次接入

这些文件提交到 GitHub 后才会成为可运行的工作流；当前没有创建服务器、修改远端仓库设置或执行实际发布。

1. 在 GitHub 为 main 配置分支规则：要求 PR、审核和 `Frontend checks` 通过。限制绕过规则的权限。不要在 PR 尚未检查时直接推 main。
2. 创建 `staging`、`production` 两个 GitHub Environments，将允许部署的分支限制为 main。为 production 配置 Required reviewers，按团队情况禁止自己审批。**YAML 中的 environment 名称不会自动开启审批**；部分私有仓库套餐不支持 Required reviewers，需先确认仓库套餐，或接入已有审批平台，不能把手动运行工作流视为独立审核。
3. 为两个环境分别填写下表的 Variables 和 Secrets，测试环境优先使用独立服务器；使用同一服务器时，这套配置只提供 Compose 项目、状态目录和端口的逻辑隔离。
4. 准备 x86_64 Linux 服务器，安装 Docker Engine、Compose v2（须支持 `up --wait --wait-timeout`）、Bash 和 util-linux/flock。部署账号能够调用 Docker。
5. 给部署账号创建可写的 `/opt/aisleai/staging`、`/opt/aisleai/production` 目录；独立服务器只需要对应环境目录。将部署公钥放入该账号的 `authorized_keys`。
6. 若 GHCR 包私有，在服务器以**实际部署账号**执行 `docker login ghcr.io`，使用有对应包读取权限的账号和只读 `read:packages` 凭证；CI 推送使用内置 GITHUB_TOKEN，服务器拉取使用独立凭证。
7. 配置域名及 HTTPS 入口，反向代理到下述本机端口。DNS、证书与入口配置需要根据服务器和域名补齐；当前 Compose 不会自动提供公网 HTTPS。

| GitHub Environment 设置 | 类型 | 内容 |
| --- | --- | --- |
| `DEPLOY_HOST` | Variable | 服务器 IPv4 或 DNS 名称 |
| `DEPLOY_USER` | Variable | SSH 部署账号 |
| `DEPLOY_PORT` | Variable | SSH 端口，默认 22 |
| `DEPLOY_SSH_KEY` | Secret | 部署专用 SSH 私钥 |
| `DEPLOY_KNOWN_HOSTS` | Secret | 从可信渠道核验的服务器 SSH 主机公钥记录；非 22 端口使用 `[host]:port` 格式 |

GitHub Actions 的 SSH 连接启用严格主机公钥校验，不会自动信任运行时扫描到的主机。

| 环境 | Compose 项目 | 状态目录 | 服务器监听地址 |
| --- | --- | --- | --- |
| staging | `aisleai-staging` | `/opt/aisleai/staging` | `127.0.0.1:8081` |
| production | `aisleai-production` | `/opt/aisleai/production` | `127.0.0.1:8080` |

前端的 `/api/` 由 Nginx 转发至宿主机 `8090` 的 Go 网关，再由 Go 调用 Rank/Pilot。网关与 Python 服务需要独立部署；当前工作流仍只发布前端。宿主机运行网关时，应将 `GATEWAY_ADDR` 设置为容器可访问的监听地址，并限制部署网络中的访问。详见 [Go 网关说明](../gateway/README.md)。

前端以后通过同源 `/api/` 访问后端，在入口代理层做转发；目前该路径明确返回 503。不要把 LLM 密钥放进 `VITE_*`，这些值会进入浏览器。当前没有环境专属构建参数，测试和正式环境可使用完全相同的镜像。

## 发一个版本

1. 提交 PR，等待 `Frontend checks` 通过，审核后合并到 main。
2. 在 Actions 手动运行 **Publish frontend image**，选择 main。工作流再次检查源代码、构建镜像并冒烟验证，然后推送**刚刚验证过的同一个镜像**。运行摘要会给出 `sha256:...` 和完整镜像引用。
3. 手动运行 **Deploy frontend**：environment 选 staging，operation 选 deploy，digest 填上述摘要。部署脚本等待容器健康，失败则保留原版本记录并尝试恢复运行中的旧版。
4. 打开测试域名验收页面、静态资源、刷新行为；后续接入后端后，还要验收真实业务接口。记录本次 publish 运行链接、镜像 digest 和验收结果。
5. 再运行 **Deploy frontend**：environment 选 production，使用**相同 digest**。生产环境审核人核对 staging 验收记录后批准。当前同一 digest 的晋级由审核人核对，尚无自动验收证明校验。
6. 正式环境验收通过后，给镜像标签所指向的**确切代码提交**打 `v0.1.0` 等 Git Tag，并创建 GitHub Release。说明中记录代码 SHA、镜像 digest、部署运行链接和变更内容。不要用发版时 main 的最新提交替代该版本的实际提交。

镜像标签包含完整代码 SHA、运行 ID 和尝试次数，用于定位构建；部署始终使用 digest。不要通过覆盖 `latest` 决定线上运行版本。保留当前和上一版引用的镜像，不要配置会删除这些镜像的仓库清理规则。

## 回滚与故障

手动运行 **Deploy frontend**，选择目标环境，operation 选 rollback，digest 留空。脚本恢复该环境上一次成功部署保存的镜像及 Compose 配置，成功后将刚替换的版本保存为 previous。首次部署尚无 previous 时会直接报错。

也可以在服务器执行（路径中的运行编号替换为一次已上传的编号）：

```bash
bash /opt/aisleai/production/incoming/RUN_ID-ATTEMPT/deploy.sh production rollback
```

每个环境保留 `active.env`、`active.compose.yaml`、`previous.env`、`previous.compose.yaml` 和 `history.log`。查看当前状态：

```bash
cd /opt/aisleai/production
docker compose -p aisleai-production --env-file active.env -f active.compose.yaml ps
docker compose -p aisleai-production --env-file active.env -f active.compose.yaml logs --tail 100
cat history.log
```

拉取失败时不会更换容器；新容器健康检查失败时尝试恢复 active；恢复失败则工作流报错，需要人工排查。首次上线失败会清理失败的候选服务。SSH 中断或进程被强制终止时，需检查服务器实际容器与 active 记录是否一致，再决定恢复操作。

这是单实例替换部署，可能有短暂中断，暂不承诺零停机。健康检查只覆盖 Nginx 存活，CI 冒烟检查补充验证页面可访问；公网 HTTPS 和后端链路仍需环境验收。以后引入数据库迁移时，要单独设计迁移兼容性，不能直接将容器回滚当作数据回滚。

## 验证

```bash
bash -n deploy/frontend/deploy.sh
bash deploy/frontend/test-deploy.sh
docker build -t aisleai-frontend:local frontend
docker run --rm --add-host host.docker.internal:host-gateway -p 127.0.0.1:8080:8080 aisleai-frontend:local
```

脚本测试使用 Docker 替身，覆盖无历史版本、非法镜像、拉取失败、健康失败恢复、成功发版、手动回滚及 Linux 文件锁；不替代真实容器或服务器验收。CI 会额外构建并启动真实容器。

参考：[GitHub 部署环境及保护规则](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)、[Docker GitHub Actions](https://docs.docker.com/build/ci/github-actions/)。
