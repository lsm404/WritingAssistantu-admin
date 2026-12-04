"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, RefreshCw, ShieldCheck, Ticket, Zap } from "lucide-react";

type LicenseStatus = "available" | "activated" | "disabled";

type LicenseRecord = {
  id: string;
  code: string;
  status: LicenseStatus;
  machineId: string | null;
  rawMachineId: string | null;
  activatedAt: string | null;
  lastUsedAt: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

type LicenseStats = {
  total: number;
  available: number;
  activated: number;
  disabled: number;
};

type Pagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type StatusFilter = "all" | LicenseStatus;

type LicenseQuery = {
  status: StatusFilter;
  search: string;
  page: number;
  pageSize: number;
};

const emptyStats: LicenseStats = { total: 0, available: 0, activated: 0, disabled: 0 };

const statusMeta: Record<LicenseStatus, { label: string; badge: string; dot: string }> = {
  available: {
    label: "可用",
    badge: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    dot: "bg-emerald-500",
  },
  activated: {
    label: "已激活",
    badge: "bg-sky-50 text-sky-700 ring-sky-200",
    dot: "bg-sky-500",
  },
  disabled: {
    label: "已停用",
    badge: "bg-rose-50 text-rose-700 ring-rose-200",
    dot: "bg-rose-500",
  },
};

const errorMessages: Record<string, string> = {
  UNAUTHORIZED: "登录已过期，请重新登录。",
  FORBIDDEN: "当前账号没有权限执行该操作。",
  UPSTREAM_UNREACHABLE: "后端服务暂不可用，请稍后再试。",
  SUISHOUZHUAN_INVALID_CODE: "激活码格式不正确。",
  SUISHOUZHUAN_LICENSE_NOT_FOUND: "激活码不存在。",
  SUISHOUZHUAN_LICENSE_DISABLED: "该激活码已被停用。",
  SUISHOUZHUAN_LICENSE_ALREADY_BOUND: "该激活码已绑定其他设备。",
  INVALID_STATUS: "状态参数不正确。",
  INTERNAL_SERVER_ERROR: "操作失败，请稍后再试。",
};

function getToken() {
  return typeof window === "undefined" ? "" : (window.localStorage.getItem("openclaw-admin-token") ?? "");
}

function authHeader() {
  return { Authorization: `Bearer ${getToken()}` };
}

function formatDate(value: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function mapError(rawCode: unknown) {
  const code = String(rawCode ?? "").trim();
  if (!code) return null;
  if (errorMessages[code]) return errorMessages[code];
  // The BFF proxy returns ready-to-display Chinese messages for upstream failures.
  if (/[一-龥]/.test(code)) return code;
  return `操作失败（${code}）`;
}

function pageItems(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }

  const items: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) {
    items.push("ellipsis");
  }
  for (let value = start; value <= end; value += 1) {
    items.push(value);
  }
  if (end < total - 1) {
    items.push("ellipsis");
  }
  items.push(total);
  return items;
}

async function requestLicenses(query: LicenseQuery) {
  const params = new URLSearchParams({
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.status !== "all") {
    params.set("status", query.status);
  }
  if (query.search) {
    params.set("search", query.search);
  }

  const res = await fetch(`/api/v1/admin/suishouzhuan/licenses?${params.toString()}`, {
    headers: authHeader(),
    cache: "no-store",
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    licenses?: LicenseRecord[];
    stats?: LicenseStats;
    pagination?: Pagination;
  };

  if (!res.ok) {
    throw new Error(mapError(data.error) ?? "获取随手转卡密失败");
  }

  return data;
}

export function SuiShouZhuanLicensesPanel() {
  const [licenses, setLicenses] = useState<LicenseRecord[]>([]);
  const [stats, setStats] = useState<LicenseStats>(emptyStats);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [refreshKey, setRefreshKey] = useState(0);

  const [generating, setGenerating] = useState(false);
  const [generateCount, setGenerateCount] = useState(10);
  const [prefix, setPrefix] = useState("SSZ");
  const [note, setNote] = useState("");

  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);

  const appliedSearchRef = useRef("");

  // Debounce the search box, then jump back to the first page.
  useEffect(() => {
    const next = searchInput.trim();
    const timer = window.setTimeout(() => {
      if (next === appliedSearchRef.current) return;
      appliedSearchRef.current = next;
      setSearch(next);
      setPage(1);
      setLoading(true);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await requestLicenses({ status: statusFilter, search, page, pageSize });
        if (cancelled) return;

        const nextPagination: Pagination =
          data.pagination ?? { page, pageSize, total: 0, totalPages: 1 };
        setLicenses(data.licenses ?? []);
        setStats(data.stats ?? emptyStats);
        setPagination(nextPagination);
        setError("");

        // The current page can disappear after a filter change or a delete elsewhere.
        if (page > nextPagination.totalPages) {
          setLoading(true);
          setPage(nextPagination.totalPages);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "网络请求失败，请检查后端服务是否启动。");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, search, page, pageSize, refreshKey]);

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/v1/admin/suishouzhuan/licenses/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          count: generateCount,
          prefix: prefix.trim() || "SSZ",
          note: note.trim() || null,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        created?: LicenseRecord[];
      };

      if (!res.ok) {
        setError(mapError(data.error) ?? "生成随手转卡密失败");
        return;
      }

      const createdCount = data.created?.length ?? generateCount;
      setSuccessMsg(`已生成 ${createdCount} 个随手转激活码`);
      setNote("");
      setLoading(true);
      setPage(1);
      setRefreshKey((key) => key + 1);
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setGenerating(false);
    }
  }

  async function handleStatusChange(record: LicenseRecord, next: LicenseStatus) {
    if (busyCode) return;

    const confirmText =
      next === "disabled"
        ? `停用后「${record.code}」将无法再激活；联网的客户端下次启动时会提示授权已停用。确定停用？`
        : record.status === "activated"
          ? `解绑后「${record.code}」会重新变为可用，原设备下次联网启动时将失效。确定解绑？`
          : `恢复后「${record.code}」会重新变为可用，确定？`;
    if (!window.confirm(confirmText)) return;

    setBusyCode(record.code);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/v1/admin/suishouzhuan/licenses/status", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ code: record.code, status: next }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(mapError(data.error) ?? "更新卡密状态失败");
        return;
      }

      setSuccessMsg(next === "disabled" ? `已停用 ${record.code}` : `已恢复 ${record.code}`);
      setLoading(true);
      setRefreshKey((key) => key + 1);
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setBusyCode(null);
    }
  }

  async function handleCopy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      window.setTimeout(() => setCopiedValue(null), 1500);
    } catch {
      setError("复制失败，请手动选中内容复制。");
    }
  }

  function goToPage(next: number) {
    if (loading) return;
    const clamped = Math.max(1, Math.min(next, pagination.totalPages));
    if (clamped === page) return;
    setLoading(true);
    setPage(clamped);
  }

  return (
    <div className="space-y-6">
      <section className="rounded-[28px] border border-stone-200 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.06)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.28em] text-amber-600">
              SuiShouZhuan License Center
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">随手转卡密管理</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              生成、查看和停用随手转桌面端的激活码。卡密一码一机绑定，同一台电脑重复激活会重新下发凭证；解绑后可在新电脑上使用。客户端启动时会联网校验一次授权状态，离线时按本地凭证继续使用。
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRefreshKey((key) => key + 1);
            }}
            className="flex items-center gap-2 self-start rounded-full border border-stone-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-stone-400 hover:bg-stone-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            刷新数据
          </button>
        </div>

        {error && (
          <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">
            {successMsg}
          </div>
        )}
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-[24px] border border-stone-200 bg-gradient-to-br from-indigo-500/10 to-stone-50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">卡密总数</p>
            <Ticket className="h-5 w-5 text-indigo-500" />
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">{loading ? "-" : stats.total}</p>
        </div>

        <div className="rounded-[24px] border border-stone-200 bg-gradient-to-br from-emerald-500/10 to-stone-50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">可用</p>
            <ShieldCheck className="h-5 w-5 text-emerald-500" />
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">{loading ? "-" : stats.available}</p>
        </div>

        <div className="rounded-[24px] border border-stone-200 bg-gradient-to-br from-sky-500/10 to-stone-50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">已激活</p>
            <Zap className="h-5 w-5 text-sky-500" />
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">{loading ? "-" : stats.activated}</p>
        </div>

        <div className="rounded-[24px] border border-stone-200 bg-gradient-to-br from-rose-500/10 to-stone-50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">已停用</p>
            <Clock className="h-5 w-5 text-rose-400" />
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-950">{loading ? "-" : stats.disabled}</p>
        </div>
      </section>

      <section className="rounded-[28px] border border-stone-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-500">生成数量</span>
              <select
                value={generateCount}
                onChange={(event) => setGenerateCount(Number(event.target.value))}
                disabled={generating}
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-amber-400"
              >
                {[5, 10, 20, 50, 100].map((num) => (
                  <option key={num} value={num}>
                    {num} 个
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-500">前缀</span>
              <input
                type="text"
                value={prefix}
                onChange={(event) => setPrefix(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                disabled={generating}
                maxLength={8}
                placeholder="SSZ"
                className="w-24 rounded-xl border border-stone-300 px-3 py-2 font-mono text-sm font-medium uppercase outline-none focus:border-amber-400"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-500">备注（可选）</span>
              <input
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                disabled={generating}
                maxLength={80}
                placeholder="例如：淘宝批次 12 月"
                className="w-52 rounded-xl border border-stone-300 px-3 py-2 text-sm outline-none focus:border-amber-400"
              />
            </label>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              className="flex items-center gap-2 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-6 py-2 text-sm font-semibold text-white shadow-md transition hover:from-amber-600 hover:to-orange-600 disabled:pointer-events-none disabled:opacity-50"
            >
              <Zap className="h-4 w-4" />
              {generating ? "正在生成..." : "生成激活码"}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-500">状态筛选</span>
              <select
                value={statusFilter}
                onChange={(event) => {
                  setLoading(true);
                  setPage(1);
                  setStatusFilter(event.target.value as StatusFilter);
                }}
                className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-amber-400"
              >
                <option value="all">全部状态</option>
                <option value="available">可用</option>
                <option value="activated">已激活</option>
                <option value="disabled">已停用</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-slate-500">搜索</span>
              <input
                type="text"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="卡密 / 设备标识 / 备注"
                className="w-64 rounded-xl border border-stone-300 px-3 py-2 text-sm outline-none focus:border-amber-400"
              />
            </label>
          </div>
        </div>

        <div className="mt-6 overflow-x-auto rounded-2xl border border-stone-200">
          <table className="min-w-full divide-y divide-stone-200 text-left text-sm">
            <thead className="bg-stone-50 text-slate-500">
              <tr>
                <th className="px-5 py-3.5 font-semibold">激活码</th>
                <th className="px-5 py-3.5 font-semibold">状态</th>
                <th className="px-5 py-3.5 font-semibold">设备标识</th>
                <th className="px-5 py-3.5 font-semibold">激活时间</th>
                <th className="whitespace-nowrap px-5 py-3.5 font-semibold">最近使用时间</th>
                <th className="px-5 py-3.5 font-semibold">备注</th>
                <th className="px-5 py-3.5 text-right font-semibold">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    正在加载随手转卡密...
                  </td>
                </tr>
              ) : licenses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    {search || statusFilter !== "all" ? "没有符合条件的卡密" : "还没有卡密，先生成一批吧。"}
                  </td>
                </tr>
              ) : (
                licenses.map((item) => {
                  const meta = statusMeta[item.status];
                  const busy = busyCode === item.code;
                  return (
                    <tr key={item.id} className="transition hover:bg-slate-50/55">
                      <td className="px-5 py-4">
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.code)}
                          className="flex items-center gap-2 font-mono font-bold tracking-wider text-slate-900 transition hover:text-amber-600"
                          title="点击复制卡密"
                        >
                          {item.code}
                          {copiedValue === item.code ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-slate-300" />
                          )}
                        </button>
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${meta.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        {item.rawMachineId ? (
                          <button
                            type="button"
                            onClick={() => void handleCopy(item.rawMachineId!)}
                            className="flex max-w-[280px] items-center gap-2 break-all text-left font-mono text-xs text-slate-600 transition hover:text-amber-600"
                            title="点击复制原始设备标识"
                          >
                            {item.rawMachineId}
                            {copiedValue === item.rawMachineId ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                            )}
                          </button>
                        ) : item.machineId ? (
                          <span
                            className="inline-flex rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-slate-500"
                            title="升级前的激活记录只保存了哈希指纹，无法还原原始设备标识"
                          >
                            升级前记录
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-5 py-4 text-slate-600">{formatDate(item.activatedAt)}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatDate(item.lastUsedAt)}</td>
                      <td className="max-w-[220px] px-5 py-4 text-slate-600">
                        <span className="line-clamp-2" title={item.note ?? undefined}>
                          {item.note || "-"}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-2">
                          {item.status === "disabled" ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStatusChange(item, "available")}
                              className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                            >
                              恢复可用
                            </button>
                          ) : (
                            <>
                              {item.status === "activated" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleStatusChange(item, "available")}
                                  className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-stone-50 disabled:opacity-50"
                                >
                                  解绑
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleStatusChange(item, "disabled")}
                                className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                              >
                                停用
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-stone-100 pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <span>共 {pagination.total} 条</span>
            <label className="flex items-center gap-2">
              每页
              <select
                value={pageSize}
                onChange={(event) => {
                  setLoading(true);
                  setPage(1);
                  setPageSize(Number(event.target.value));
                }}
                disabled={loading}
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-sm outline-none focus:border-amber-400"
              >
                {[20, 50, 100].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              条
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => goToPage(page - 1)}
              disabled={loading || page <= 1}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-stone-50 disabled:opacity-40"
            >
              上一页
            </button>

            {pageItems(page, pagination.totalPages).map((item, index) =>
              item === "ellipsis" ? (
                <span key={`ellipsis-${index}`} className="px-1.5 text-slate-400">
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => goToPage(item)}
                  disabled={loading}
                  className={`min-w-[32px] rounded-lg border px-2.5 py-1.5 text-sm font-semibold transition ${
                    item === page
                      ? "border-slate-950 bg-slate-950 text-white"
                      : "border-stone-300 bg-white text-slate-700 hover:bg-stone-50"
                  } disabled:opacity-40`}
                >
                  {item}
                </button>
              ),
            )}

            <button
              type="button"
              onClick={() => goToPage(page + 1)}
              disabled={loading || page >= pagination.totalPages}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-stone-50 disabled:opacity-40"
            >
              下一页
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
