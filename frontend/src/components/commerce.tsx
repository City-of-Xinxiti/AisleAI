import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, errorMessage } from "@/lib/api";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import "./commerce.css";

type Account = {
  role: string;
  id?: string;
  email?: string;
  favorites?: string[];
  cart?: string[];
};
type Campaign = {
  ad_id: string;
  bid: number;
  daily: number;
  hourly: number;
  cap: number;
  id: string;
  name: string;
  status: string;
  title: string;
  item: string;
  impressions: number;
  clicks: number;
  spend: number;
  target: Record<string, unknown>;
};
type Row = Record<string, string | number | null>;
type Retention = {
  days: Record<string, number>;
  counts: Record<string, number>;
};
function send<T>(path: string, data: unknown = {}, method = "POST") {
  return api<T>("rank", "/v1/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(data),
  });
}
function download(name: string, data: string) {
  const url = URL.createObjectURL(
    new Blob([data], {
      type: name.endsWith("csv")
        ? "text/csv;charset=utf-8"
        : "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function AccountGate({
  children,
}: {
  children: (user: Account) => ReactNode;
}) {
  const [user, setUser] = useState<Account>();
  useEffect(() => {
    let live = true;
    function sync(e: StorageEvent) {
      if (e.key === "aisle-account-change") location.reload();
    }
    window.addEventListener("storage", sync);
    api<Account>("rank", "/v1/auth/me")
      .then((u) => {
        if (live) setUser(u);
      })
      .catch(() => {
        if (live) setUser({ role: "local" });
      });
    return () => {
      live = false;
      window.removeEventListener("storage", sync);
    };
  }, []);
  if (!user) return null;
  if (location.pathname === "/admin")
    return ["admin", "advertiser"].includes(user.role) ? (
      <Admin user={user} />
    ) : (
      <main className="commerce">
        <a href="/">返回购物首页</a>
        <p>请使用管理员或广告主账号登录。</p>
        <AccountMenu user={user} />
      </main>
    );
  return children(user);
}
export type { Account };
export function AccountMenu({ user }: { user: Account }) {
  const [open, show] = useState(false),
    [register, toggle] = useState(false),
    [error, setError] = useState("");
  if (user.role === "local") return null;
  async function auth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const merge = f.has("merge");
      const { id } = await send<{ id: string }>(
        "auth/" + (register ? "register" : "login"),
        {
          email: f.get("email"),
          password: f.get("password"),
          merge,
          favorites: merge
            ? JSON.parse(localStorage.getItem("aisle-liked") ?? "[]")
            : [],
        },
      );
      if (merge) {
        const chats = sessionStorage.getItem("aisle-chats");
        if (chats && !sessionStorage.getItem("aisle-chats-" + id))
          sessionStorage.setItem("aisle-chats-" + id, chats);
        sessionStorage.removeItem("aisle-chats");
        localStorage.removeItem("aisle-liked");
      }
      localStorage.setItem("aisle-account-change", crypto.randomUUID());
      location.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  async function action(path: string) {
    try {
      if (path === "export") {
        download(
          "aisle.json",
          JSON.stringify(await api("rank", "/v1/users/export"), null, 2),
        );
        return;
      }
      if (
        path !== "logout" &&
        !confirm(
          path === "account"
            ? "确认注销账号并清除个人数据？"
            : "确认清除对话、购物偏好和浏览记录？",
        )
      )
        return;
      if (path === "logout") await send("auth/logout");
      else await send("users/" + path, {}, "DELETE");
      sessionStorage.removeItem("aisle-chats-" + user.id);
      localStorage.setItem("aisle-account-change", crypto.randomUUID());
      location.assign("/");
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <>
      <button onClick={() => show(true)}>
        {user.id ? "我的账号" : "登录"}
      </button>
      <Dialog open={open} onOpenChange={show}>
        <DialogContent>
          <DialogTitle>
            {user.email ?? (register ? "创建账号" : "登录")}
          </DialogTitle>
          <div className="commerce account-panel">
            {user.id ? (
              <>
                {["admin", "advertiser"].includes(user.role) && (
                  <a href="/admin">进入管理台</a>
                )}
                <button onClick={() => action("export")}>导出我的数据</button>
                <button onClick={() => action("history")}>清除历史</button>
                <button onClick={() => action("logout")}>退出登录</button>
                <button className="remove" onClick={() => action("account")}>
                  注销账号
                </button>
              </>
            ) : (
              <form onSubmit={auth}>
                <label>
                  邮箱
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    name="email"
                  />
                </label>
                <label>
                  密码
                  <input
                    type="password"
                    minLength={10}
                    maxLength={128}
                    autoComplete={
                      register ? "new-password" : "current-password"
                    }
                    required
                    name="password"
                    placeholder="至少 10 位"
                  />
                </label>
                <label>
                  <input type="checkbox" name="merge" />{" "}
                  合并访客收藏、对话和偏好
                </label>
                <button className="primary">
                  {register ? "注册" : "登录"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggle(!register);
                    setError("");
                  }}
                >
                  {register ? "已有账号，去登录" : "使用邮箱注册"}
                </button>
              </form>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const labels: Record<string, string> = {
  ci_low: "95% 区间下限",
  ci_high: "95% 区间上限",
  control_orders: "留出组成交人数",
  treated_orders: "实验组成交人数",
  served: "实际策略",
  variant: "分配组",
  orders: "订单",
  prompt_version: "提示版本",
  mean_ms: "平均耗时（毫秒）",
  tool: "工具",
  status: "状态",
  actor: "访客标识",
  request_id: "请求编号",
  duration: "耗时（毫秒）",
  attempts: "尝试次数",
  remaining: "本轮剩余",
  ts: "时间",
  kind: "错误类型",
  code: "错误代码",
  campaign: "计划 ID",
  views: "曝光",
  clicks: "点击",
  points: "模拟积分",
  pctr: "预估点击率",
  pcvr: "预估转化率",
  last_cents: "末次归因（美分）",
  multi_cents: "多触点归因（美分）",
  cpa: "每次转化积分",
  simulated_roi: "模拟 ROI",
  experiment: "实验",
  controls: "留出人数",
  treated: "实验人数",
  incremental_cvr: "转化率增量",
  cvr: "成交转化率",
  cents_per_user: "人均成交额（美分）",
  unfilled: "空广告位",
  fallbacks: "异常回退",
  metric: "指标",
  value: "结果",
  day: "日期",
  surface: "场景",
  version: "版本",
  category: "数据集",
  mode: "广告模式",
  requests: "请求",
  users: "人数",
  coverage: "结果覆盖率",
  success: "成功率",
  ctr: "点击率",
  depth: "人均点击",
  cart_rate: "点击后加购率",
  organic_clicks: "自然点击",
  fill: "填充率",
  ad_views: "广告曝光",
  ad_clicks: "有效点击",
  simulated_cpc_total: "点击计费消耗",
  simulated_total: "总模拟消耗",
  p95_ms: "P95 毫秒",
  cost: "模型 token",
};
function Report({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p>所选时段暂无数据。</p>;
  const keys = Object.keys(rows[0]);
  function csv() {
    const escape = (v: Row[string]) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""') +
      '"';
    download(
      "metrics.csv",
      "\ufeff" +
        [keys, ...rows.map((r) => keys.map((k) => r[k]))]
          .map((line) => line.map(escape).join(","))
          .join("\r\n"),
    );
  }
  const max = Math.max(...rows.map((r) => Number(r.requests)));
  return (
    <>
      <button onClick={csv}>导出 CSV</button>
      <div className="report">
        <table>
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k}>{labels[k] ?? k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {keys.map((k) => (
                  <td key={k}>
                    {k === "requests" && (
                      <meter min={0} max={max} value={Number(r[k])} />
                    )}{" "}
                    {r[k] ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
const actions: Record<string, string> = {
  approve: "通过",
  reject: "驳回",
  submit: "提交审核",
  pause: "暂停",
  resume: "恢复",
  end: "结束",
};
const statuses: Record<string, string> = {
  pending: "待审核",
  draft: "草稿",
  active: "已启用",
  paused: "已暂停",
  ended: "已结束",
  rejected: "已驳回",
};
function Admin({ user }: { user: Account }) {
  const admin = user.role === "admin";
  const [users, setUsers] = useState<Account[]>([]),
    [campaigns, setCampaigns] = useState<Campaign[]>([]),
    [report, setReport] = useState<Row[]>([]),
    [ads, setAds] = useState<{ credit: Row[]; lift: Row[] }>({
      credit: [],
      lift: [],
    }),
    [experiments, setExperiments] = useState<Row[]>([]),
    [diagnostics, setDiagnostics] = useState<{
      errors: Row[];
      prompts: Row[];
      tools: Row[];
    }>({ errors: [], prompts: [], tools: [] }),
    [audit, setAudit] = useState<Row[]>([]),
    [auditQuery, setAuditQuery] = useState(""),
    [offset, setOffset] = useState(0),
    [offline, setOffline] = useState<Row[]>([]),
    [retention, setRetention] = useState<Retention>();
  const [error, setError] = useState(""),
    [filters, filter] = useState(""),
    [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    function load<T>(path: string, update: (result: T) => void) {
      api<T>("rank", "/v1/" + path)
        .then((r) => {
          if (live) update(r);
        })
        .catch((err) => {
          if (live) setError(errorMessage(err));
        });
    }
    load<Campaign[]>("ads/campaigns", setCampaigns);
    if (admin) {
      load<Account[]>("admin/users", setUsers);
      load<Row[]>("analytics/summary?" + filters, setReport);
      load<Row[]>("analytics/offline?" + filters, setOffline);
      const dates = new URLSearchParams(filters);
      dates.delete("version");
      dates.delete("category");
      load<{ credit: Row[]; lift: Row[] }>("analytics/ads?" + dates, setAds);
      load<Row[]>("analytics/experiments?" + dates, setExperiments);
      load<typeof diagnostics>(
        "analytics/diagnostics?" + dates,
        setDiagnostics,
      );
      load<Row[]>(
        "admin/tool-audits?offset=" + offset + "&" + auditQuery,
        setAudit,
      );
      load<Retention>("admin/retention", setRetention);
    }
    return () => {
      live = false;
    };
  }, [admin, revision, filters, offset, auditQuery]);
  async function update(path: string, data: unknown = {}) {
    try {
      await send(path, data);
      refresh((n) => n + 1);
      setError("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const data: Record<string, unknown> = { draft: f.has("draft") };
    for (const [k, v] of f)
      if (v && k !== "draft")
        data[k] =
          k === "keywords"
            ? String(v)
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean)
            : ["starts", "ends"].includes(k)
              ? Math.floor(Date.parse(String(v)) / 1000)
              : ["bid", "daily", "hourly", "cap", "low", "high"].includes(k)
                ? Number(v)
                : v;
    void update("ads/campaigns", data);
  }
  return (
    <main className="commerce console">
      <header>
        <a href="/">← 购物首页</a>
        <AccountMenu user={user} />
      </header>
      <h1>{admin ? "运营概览" : "广告管理"}</h1>
      {error && <p role="alert">{error}</p>}
      {admin && (
        <section>
          <h2>每日表现</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = new URLSearchParams();
              new FormData(e.currentTarget).forEach((v, k) => {
                if (v) q.set(k, String(v));
              });
              filter(q.toString());
              refresh((n) => n + 1);
            }}
          >
            <label>
              开始
              <input name="start" type="date" />
            </label>
            <label>
              结束
              <input name="end" type="date" />
            </label>
            <label>
              版本
              <input name="version" />
            </label>
            <label>
              数据集
              <input name="category" />
            </label>
            <button className="primary">查询</button>
          </form>
          <p>
            搜索和推荐统计十分钟内的互动。对话成功率统计回复，任务完成率见离线评测。
          </p>
          <Report rows={report} />
          <h2>离线评测</h2>
          <Report rows={offline} />
          <h2>广告归因与增量</h2>
          <p>
            按日期汇总所有计划。点击归因窗口为 24
            小时，模拟收益按每积分一美分计算。
          </p>
          <Report rows={ads.credit} />
          <Report rows={ads.lift} />
          {ads.lift.some((row) => row.ci_low === null) && (
            <p>两组都需要满 24 小时的访客样本。</p>
          )}
          <h2>实验分组与实际曝光</h2>
          <Report rows={experiments} />
          <h2>页面错误</h2>
          <Report rows={diagnostics.errors} />
          <h2>提示版本与调用</h2>
          <Report rows={diagnostics.prompts} />
          <h2>工具调用</h2>
          <Report rows={diagnostics.tools} />
          <details>
            <summary>查看调用记录</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const q = new URLSearchParams();
                new FormData(e.currentTarget).forEach((v, k) => {
                  if (v) q.set(k, String(v));
                });
                setOffset(0);
                setAuditQuery(q.toString());
              }}
            >
              <label>
                工具
                <input name="tool" />
              </label>
              <label>
                状态
                <input name="status" />
              </label>
              <label>
                访客标识
                <input name="actor" />
              </label>
              <label>
                请求编号
                <input name="request_id" />
              </label>
              <button>筛选记录</button>
            </form>
            <Report rows={audit} />
            <button disabled={!offset} onClick={() => setOffset(offset - 25)}>
              上一页
            </button>
            <button
              disabled={audit.length < 25}
              onClick={() => setOffset(offset + 25)}
            >
              下一页
            </button>
          </details>
        </section>
      )}
      <section>
        <h2>广告计划</h2>
        <details>
          <summary>新建计划</summary>
          <form onSubmit={create}>
            <label>
              计费方式
              <select name="billing">
                <option value="cpc">CPC · 按点击</option>
                <option value="ocpm">oCPM · 按曝光优化转化</option>
              </select>
            </label>
            {Object.entries({
              name: "计划名称",
              product_id: "商品 ID",
              keywords: "关键词（逗号分隔）",
              category: "类目",
              brand: "品牌",
              currency: "币种",
              low: "最低价",
              high: "最高价",
              bid: "出价（点击或目标转化积分）",
              hourly: "每小时预算",
              daily: "每日预算",
              cap: "每人每日次数",
              starts: "开始投放",
              ends: "结束投放",
            }).map(([k, v]) => (
              <label key={k}>
                {v}
                <input
                  name={k}
                  required={[
                    "name",
                    "product_id",
                    "bid",
                    "daily",
                    "hourly",
                  ].includes(k)}
                  type={
                    ["starts", "ends"].includes(k)
                      ? "datetime-local"
                      : [
                            "low",
                            "high",
                            "bid",
                            "daily",
                            "hourly",
                            "cap",
                          ].includes(k)
                        ? "number"
                        : "text"
                  }
                  step={["low", "high"].includes(k) ? "any" : undefined}
                  defaultValue={
                    k === "currency" ? "USD" : k === "cap" ? 3 : undefined
                  }
                />
              </label>
            ))}
            <label>
              <input type="checkbox" name="draft" /> 存为草稿
            </label>
            <button className="primary">保存计划</button>
          </form>
        </details>
        {campaigns.map((c) => (
          <article key={c.id}>
            <strong>
              {c.name} · {statuses[c.status]}
            </strong>
            <p>
              {c.title} · {c.item}
            </p>
            <p>
              曝光 {c.impressions}　点击 {c.clicks}　模拟消耗 {c.spend}
            </p>
            <details>
              <summary>定向条件</summary>
              <p>
                计划 ID {c.id}　创意 ID {c.ad_id}
              </p>
              <p>
                出价 {c.bid}　小时预算 {c.hourly}　日预算 {c.daily}　每日频次{" "}
                {c.cap}
              </p>
              {Object.entries(c.target).map(([k, v]) => (
                <span key={k}>
                  {k} {String(v ?? "")}　
                </span>
              ))}
            </details>
            {(c.status === "pending" && admin
              ? ["approve", "reject"]
              : c.status === "draft"
                ? ["submit"]
                : c.status === "active"
                  ? ["pause", "end"]
                  : c.status === "paused"
                    ? ["resume"]
                    : []
            ).map((a) => (
              <button
                key={a}
                onClick={() => update("ads/campaigns/" + c.id + "/" + a)}
              >
                {actions[a]}
              </button>
            ))}
          </article>
        ))}
      </section>
      {admin && (
        <section>
          <h2>账号权限</h2>
          {users.map((u) => (
            <article key={u.id}>
              {u.email}　
              {u.role === "admin" ? (
                "管理员"
              ) : (
                <button
                  onClick={() =>
                    update(
                      "admin/users/" +
                        u.id +
                        "/" +
                        (u.role === "advertiser" ? "shopper" : "advertiser"),
                    )
                  }
                >
                  {u.role === "advertiser" ? "关闭广告权限" : "开通广告权限"}
                </button>
              )}
            </article>
          ))}
        </section>
      )}
      {retention && (
        <section>
          <h2>数据保留天数</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void update(
                "admin/retention",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
            }}
          >
            {Object.entries(retention.days).map(([k, v]) => (
              <label key={k}>
                {k}
                <input
                  type="number"
                  name={k}
                  min={1}
                  max={3650}
                  defaultValue={v}
                  required
                />
              </label>
            ))}
            <button>保存期限并预览</button>
          </form>
          <p>到期待清理</p>
          {Object.entries(retention.counts).map(([k, v]) => (
            <span key={k}>
              {k} {v}　
            </span>
          ))}
        </section>
      )}
    </main>
  );
}
