import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Banknote,
  LayoutDashboard,
  PieChart,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Upload,
  WalletCards
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AccountDailyGains } from "./components/AccountDailyGains";
import { AccountTabs } from "./components/AccountTabs";
import { AllocationChart } from "./components/AllocationChart";
import { BackendErrorState } from "./components/BackendErrorState";
import { CheckingActivityPanel } from "./components/CheckingActivityPanel";
import { EmptyPortfolioState } from "./components/EmptyPortfolioState";
import { HoldingsTable } from "./components/HoldingsTable";
import { ImportPanel } from "./components/ImportPanel";
import { LoadingPanel } from "./components/LoadingPanel";
import { MetricCard } from "./components/MetricCard";
import { PerformanceChart } from "./components/PerformanceChart";
import { SecurityDetailPanel } from "./components/SecurityDetailPanel";
import { TransactionsTable } from "./components/TransactionsTable";
import { ActivityPeriodFilter } from "./components/ActivityPeriodFilter";
import { formatAccountLabel, investmentAccounts } from "./lib/accounts";
import {
  formatActivityPeriodRange,
  formatMonthLabel,
  getActivityPeriodRange,
  type ActivityMonthOption,
  type ActivityPeriod
} from "./lib/activityPeriods";
import {
  fetchActivityMonths,
  fetchCheckingStatements,
  fetchDashboardBatch,
  fetchTransactions,
  getErrorMessage
} from "./lib/api";
import { emptyDashboard } from "./lib/emptyState";
import { resolveImportFeedback, runLaunchCsvImport } from "./lib/launchImport";
import {
  ALL_INVESTMENTS_KEY,
  createPortfolioCache,
  dashboardCacheKey,
  filterInvestmentTransactions,
  type PortfolioCache
} from "./lib/portfolioCache";
import { formatDate, formatMoney, formatPercent } from "./lib/format";
import type { PortfolioDashboard, Transaction, Holding, CheckingStatement } from "./types/portfolio";

type View = "overview" | "holdings" | "activity";

const views: { id: View; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "holdings", label: "Holdings", icon: PieChart },
  { id: "activity", label: "Activity", icon: Activity }
];

export default function App() {
  const [dashboard, setDashboard] = useState<PortfolioDashboard>(emptyDashboard);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [activeView, setActiveView] = useState<View>("overview");
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedHolding, setSelectedHolding] = useState<Holding | null>(null);
  const [activityPeriod, setActivityPeriod] = useState<ActivityPeriod>("monthly");
  const [availableActivityMonths, setAvailableActivityMonths] = useState<ActivityMonthOption[]>([]);
  const [selectedActivityMonth, setSelectedActivityMonth] = useState<string | null>(null);
  const [checkingStatements, setCheckingStatements] = useState<CheckingStatement[]>([]);
  const [selectedCheckingStatementId, setSelectedCheckingStatementId] = useState<string | null>(null);
  const [portfolioCache, setPortfolioCache] = useState<PortfolioCache | null>(null);
  const bootstrapStarted = useRef(false);
  const skipInitialActivityRefresh = useRef(true);

  const applyAccountView = useCallback((accountId: string | null, cache: PortfolioCache) => {
    const key = dashboardCacheKey(accountId);
    const nextDashboard = cache.dashboards.get(key) ?? emptyDashboard;
    const nextTransactions = cache.transactions.get(key) ?? [];
    setDashboard(nextDashboard);
    setTransactions(nextTransactions);
  }, []);

  const activityDateRange = useMemo(() => {
    if (activityPeriod === "monthly") {
      return null;
    }
    return getActivityPeriodRange(activityPeriod, new Date(), selectedActivityMonth);
  }, [activityPeriod, selectedActivityMonth]);

  const loadAllPortfolioData = useCallback(
    async (accountId: string | null = selectedAccountId) => {
      const transactionFilters =
        activityPeriod === "monthly"
          ? { limit: 10000 }
          : activityDateRange
            ? {
                startDate: activityDateRange.startDate,
                endDate: activityDateRange.endDate,
                limit: 10000
              }
            : { limit: 10000 };

      const batch = await fetchDashboardBatch();
      const transactionResults = await Promise.all([
        fetchTransactions(null, transactionFilters),
        ...batch.accounts.map((account) => fetchTransactions(account.id, transactionFilters))
      ]);

      const transactionsByKey: Record<string, Transaction[]> = {
        [ALL_INVESTMENTS_KEY]: filterInvestmentTransactions(transactionResults[0], batch.accounts)
      };
      batch.accounts.forEach((account, index) => {
        transactionsByKey[account.id] = transactionResults[index + 1];
      });

      const cache = createPortfolioCache(batch, transactionsByKey);
      setPortfolioCache(cache);

      const investments = investmentAccounts(batch.accounts);
      const resolvedAccountId =
        accountId ??
        (investments.length === 1 ? investments[0]?.id ?? null : null);
      if (resolvedAccountId !== accountId) {
        setSelectedAccountId(resolvedAccountId);
      }
      applyAccountView(resolvedAccountId, cache);
    },
    [activityDateRange, activityPeriod, applyAccountView, selectedAccountId]
  );

  const reloadTransactionsForCurrentView = useCallback(async () => {
    if (!portfolioCache) {
      return;
    }

    const transactionFilters =
      activityPeriod === "monthly"
        ? { limit: 10000 }
        : activityDateRange
          ? {
              startDate: activityDateRange.startDate,
              endDate: activityDateRange.endDate,
              limit: 10000
            }
          : { limit: 10000 };

    const key = dashboardCacheKey(selectedAccountId);
    if (key === ALL_INVESTMENTS_KEY) {
      const allTransactions = await fetchTransactions(null, transactionFilters);
      const filtered = filterInvestmentTransactions(allTransactions, portfolioCache.accounts);
      portfolioCache.transactions.set(key, filtered);
      setTransactions(filtered);
      return;
    }

    if (!selectedAccountId) {
      return;
    }

    const accountTransactions = await fetchTransactions(selectedAccountId, transactionFilters);
    portfolioCache.transactions.set(selectedAccountId, accountTransactions);
    setTransactions(accountTransactions);
  }, [activityDateRange, activityPeriod, portfolioCache, selectedAccountId]);

  const activityPeriodLabel = useMemo(() => {
    if (activityPeriod === "monthly" && selectedActivityMonth) {
      return formatMonthLabel(selectedActivityMonth);
    }
    return activityDateRange ? formatActivityPeriodRange(activityDateRange) : "";
  }, [activityDateRange, activityPeriod, selectedActivityMonth]);

  const detailTransactions = useMemo(() => {
    if (activityPeriod === "monthly" && selectedActivityMonth) {
      return transactions.filter((transaction) =>
        transaction.trade_date.startsWith(selectedActivityMonth)
      );
    }
    return transactions;
  }, [activityPeriod, selectedActivityMonth, transactions]);

  const refresh = useCallback(
    async (accountId: string | null = selectedAccountId) => {
      setLoading(true);
      try {
        await loadAllPortfolioData(accountId);
        setError(null);
      } catch (loadError) {
        if (!portfolioCache) {
          setDashboard(emptyDashboard);
          setTransactions([]);
        }
        setError(getErrorMessage(loadError));
      } finally {
        setLoading(false);
      }
    },
    [loadAllPortfolioData, portfolioCache, selectedAccountId]
  );

  const reimportAndRefresh = useCallback(
    async (accountId: string | null = selectedAccountId, noticeVerb = "Re-imported") => {
      setLoading(true);
      setLaunchNotice("Re-importing from watch folder...");
      let importFeedback: { error: string | null; notice: string | null } = {
        error: null,
        notice: null
      };

      try {
        const importResult = await runLaunchCsvImport();
        importFeedback = await resolveImportFeedback(importResult, noticeVerb);
      } catch (importError) {
        importFeedback = { error: getErrorMessage(importError), notice: null };
      }

      try {
        await loadAllPortfolioData(accountId);
        if (importFeedback.error) {
          setError(importFeedback.error);
          setLaunchNotice(null);
        } else {
          setError(null);
          setLaunchNotice(importFeedback.notice);
        }
      } catch (loadError) {
        setDashboard(emptyDashboard);
        setTransactions([]);
        setError(importFeedback.error ?? getErrorMessage(loadError));
        setLaunchNotice(null);
      } finally {
        setLoading(false);
      }
    },
    [loadAllPortfolioData, selectedAccountId]
  );

  const handleAccountChange = useCallback(
    (accountId: string | null) => {
      setSelectedAccountId(accountId);
      if (portfolioCache) {
        applyAccountView(accountId, portfolioCache);
      }
    },
    [applyAccountView, portfolioCache]
  );

  useEffect(() => {
    if (activityPeriod !== "monthly") {
      setAvailableActivityMonths([]);
      setSelectedActivityMonth(null);
      return;
    }

    let cancelled = false;
    void fetchActivityMonths(selectedAccountId)
      .then((months) => {
        if (cancelled) {
          return;
        }
        setAvailableActivityMonths(months);
        setSelectedActivityMonth((current) =>
          current && months.some((month) => month.id === current) ? current : months[0]?.id ?? null
        );
      })
      .catch(() => {
        if (!cancelled) {
          setAvailableActivityMonths([]);
          setSelectedActivityMonth(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activityPeriod, selectedAccountId]);

  useEffect(() => {
    const account = selectedAccountId
      ? dashboard.accounts.find((item) => item.id === selectedAccountId)
      : null;
    if (account?.account_type !== "checking") {
      setCheckingStatements([]);
      setSelectedCheckingStatementId(null);
      return;
    }

    let cancelled = false;
    void fetchCheckingStatements(selectedAccountId)
      .then((statements) => {
        if (cancelled) {
          return;
        }
        setCheckingStatements(statements);
        setSelectedCheckingStatementId((current) =>
          current && statements.some((statement) => statement.id === current) ? current : null
        );
      })
      .catch(() => {
        if (!cancelled) {
          setCheckingStatements([]);
          setSelectedCheckingStatementId(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [dashboard.accounts, selectedAccountId]);

  useEffect(() => {
    if (skipInitialActivityRefresh.current) {
      skipInitialActivityRefresh.current = false;
      return;
    }
    if (!portfolioCache) {
      return;
    }
    void reloadTransactionsForCurrentView();
  }, [activityDateRange, activityPeriod, portfolioCache, reloadTransactionsForCurrentView]);

  useEffect(() => {
    if (bootstrapStarted.current) {
      return;
    }
    bootstrapStarted.current = true;

    void (async () => {
      setLoading(true);
      let importFeedback: { error: string | null; notice: string | null } = {
        error: null,
        notice: null
      };

      try {
        const importResult = await runLaunchCsvImport();
        importFeedback = await resolveImportFeedback(importResult, "Auto-imported");
      } catch (importError) {
        importFeedback = { error: getErrorMessage(importError), notice: null };
      }

      try {
        await loadAllPortfolioData(null);
        if (importFeedback.error) {
          setError(importFeedback.error);
        } else {
          setError(null);
          if (importFeedback.notice) {
            setLaunchNotice(importFeedback.notice);
          }
        }
      } catch (loadError) {
        setPortfolioCache(null);
        setDashboard(emptyDashboard);
        setTransactions([]);
        setError(importFeedback.error ?? getErrorMessage(loadError));
      } finally {
        setLoading(false);
      }
    })();
  }, [loadAllPortfolioData]);

  useEffect(() => {
    if (selectedAccountId && !dashboard.accounts.some((account) => account.id === selectedAccountId)) {
      setSelectedAccountId(null);
    }
  }, [dashboard.accounts, selectedAccountId]);

  useEffect(() => {
    const account = selectedAccountId
      ? dashboard.accounts.find((item) => item.id === selectedAccountId)
      : null;
    if (account?.account_type === "checking" && activeView === "holdings") {
      setActiveView("overview");
    }
  }, [activeView, dashboard.accounts, selectedAccountId]);

  const gainTone = dashboard.total_unrealized_gain_loss.amount >= 0 ? "text-primary-700" : "text-red-700";
  const dailyGainTone = dashboard.total_daily_gain_loss.amount >= 0 ? "text-primary-700" : "text-red-700";
  const lastUpdated = useMemo(() => formatDate(dashboard.last_updated_at), [dashboard.last_updated_at]);
  const selectedAccountLabel = useMemo(() => {
    if (!selectedAccountId) {
      return null;
    }
    const account = dashboard.accounts.find((item) => item.id === selectedAccountId);
    return account ? formatAccountLabel(account) : null;
  }, [dashboard.accounts, selectedAccountId]);

  const metricsDetail = selectedAccountLabel ?? "All investment accounts";
  const tabAccounts = portfolioCache?.accounts ?? dashboard.accounts;
  const selectedAccount = selectedAccountId
    ? dashboard.accounts.find((account) => account.id === selectedAccountId) ?? null
    : null;
  const isCheckingView = selectedAccount?.account_type === "checking";
  const visibleViews = isCheckingView ? views.filter((view) => view.id !== "holdings") : views;
  const hasRealAccounts = !loading && (portfolioCache?.accounts.length ?? dashboard.accounts.length) > 0;
  const showBackendError = !loading && Boolean(error) && !hasRealAccounts;
  const showEmptyImportState = !loading && !error && !hasRealAccounts;
  const loadingMessage = launchNotice?.startsWith("Re-importing")
    ? "Re-importing CSV files and refreshing portfolio..."
    : "Loading portfolio data...";

  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-200 bg-ink-50/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-3 py-4">
          <div className="flex min-w-0 items-center gap-4">
            <div
              className="flex h-11 w-11 items-center justify-center border border-primary-500/30 bg-ink-100 text-primary-500 rounded-sm"
            >
              <WalletCards size={23} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold text-ink-900">Portfolio Tracker</h1>
              <p className="truncate text-sm text-ink-500">Real account tracking workspace</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button className="icon-button" onClick={() => setImportOpen(true)} title="Import CSV">
              <Upload size={18} aria-hidden="true" />
            </button>
            <button
              className="icon-button"
              onClick={() => void reimportAndRefresh()}
              disabled={loading}
              title={loading ? "Re-importing from watch folder..." : "Re-import from watch folder"}
            >
              <RefreshCw size={18} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-3 py-6">
        {!loading ? (
          <AccountTabs
            accounts={tabAccounts}
            selectedAccountId={selectedAccountId}
            onChange={handleAccountChange}
          />
        ) : null}

        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          {!loading && hasRealAccounts ? (
            <nav className="flex gap-1 border border-ink-200 bg-panel p-1">
              {visibleViews.map((view) => {
                const Icon = view.icon;
                const active = activeView === view.id;
                return (
                  <button
                    key={view.id}
                    className={`flex h-10 items-center gap-2 px-4 text-sm font-semibold transition ${
                      active ? "ui-active" : "text-ink-600 hover:bg-primary-50 hover:text-primary-500"
                    }`}
                    
                    onClick={() => setActiveView(view.id)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    {view.label}
                  </button>
                );
              })}
            </nav>
          ) : (
            <div className="h-10" aria-hidden="true" />
          )}
          <div className="text-sm text-ink-500">
            {loading ? "Loading..." : `Updated ${lastUpdated}`}
          </div>
        </div>

        {launchNotice && !loading ? (
          <div className="mb-5 border border-primary-500/25 bg-primary-50 px-4 py-3 text-sm text-primary-800" >
            {launchNotice}
          </div>
        ) : null}

        {error && !loading && hasRealAccounts ? (
          <div className="mb-5 border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300" >
            {error}
          </div>
        ) : null}

        {loading ? (
          <LoadingPanel message={loadingMessage} />
        ) : showBackendError ? (
          <BackendErrorState message={error ?? "The backend is not reachable."} onRetry={() => void refresh()} />
        ) : showEmptyImportState ? (
          <EmptyPortfolioState onImport={() => setImportOpen(true)} />
        ) : (
          <>
            <ActivityPeriodFilter
              period={activityPeriod}
              onChange={setActivityPeriod}
              selectedMonth={selectedActivityMonth}
              disabled={loading}
            />

            {activeView === "overview" ? (
              <div className="space-y-5">
                {isCheckingView ? (
                  <CheckingActivityPanel
                    transactions={transactions}
                    accountLabel={selectedAccountLabel}
                    currentBalance={dashboard.cash_value.amount}
                    periodLabel={activityPeriodLabel}
                    activityPeriod={activityPeriod}
                    selectedMonth={selectedActivityMonth}
                    onSelectMonth={setSelectedActivityMonth}
                    statements={checkingStatements}
                    selectedStatementId={selectedCheckingStatementId}
                    onSelectStatement={setSelectedCheckingStatementId}
                  />
                ) : (
                  <>
                    <section className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-5">
                      <MetricCard
                        label="Market Value"
                        value={formatMoney(dashboard.total_market_value)}
                        detail={metricsDetail}
                        icon={WalletCards}
                        tone="green"
                      />
                      <MetricCard
                        label="Today's Gain"
                        value={
                          <span className={dailyGainTone}>{formatMoney(dashboard.total_daily_gain_loss)}</span>
                        }
                        detail={formatPercent(dashboard.total_daily_gain_loss_percent)}
                        icon={TrendingUp}
                        tone="blue"
                      />
                      <MetricCard
                        label="Unrealized Gain"
                        value={<span className={gainTone}>{formatMoney(dashboard.total_unrealized_gain_loss)}</span>}
                        detail={formatPercent(dashboard.total_unrealized_gain_loss_percent)}
                        icon={ArrowUpRight}
                        tone="blue"
                      />
                      <MetricCard
                        label="Cost Basis"
                        value={formatMoney(dashboard.total_cost_basis)}
                        detail="Open positions"
                        icon={Banknote}
                        tone="slate"
                      />
                      <MetricCard
                        label="Cash"
                        value={formatMoney(dashboard.cash_value)}
                        detail="Core and money market"
                        icon={ShieldCheck}
                        tone="amber"
                      />
                    </section>

                    {!selectedAccountId && dashboard.account_daily_gains.length > 0 ? (
                      <AccountDailyGains gains={dashboard.account_daily_gains} />
                    ) : null}

                    <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(360px,0.9fr)] gap-5">
                      <PerformanceChart points={dashboard.performance} accountLabel={selectedAccountLabel} />
                      <AllocationChart allocation={dashboard.allocation} />
                    </div>

                    <HoldingsTable holdings={dashboard.holdings} onSelectHolding={setSelectedHolding} />
                  </>
                )}
              </div>
            ) : null}

            {activeView === "holdings" && !isCheckingView ? (
              <HoldingsTable holdings={dashboard.holdings} onSelectHolding={setSelectedHolding} />
            ) : null}
            {activeView === "activity" ? (
              isCheckingView ? (
                <CheckingActivityPanel
                  transactions={transactions}
                  accountLabel={selectedAccountLabel}
                  currentBalance={dashboard.cash_value.amount}
                  periodLabel={activityPeriodLabel}
                  activityPeriod={activityPeriod}
                  selectedMonth={selectedActivityMonth}
                  onSelectMonth={setSelectedActivityMonth}
                  statements={checkingStatements}
                  selectedStatementId={selectedCheckingStatementId}
                  onSelectStatement={setSelectedCheckingStatementId}
                />
              ) : (
                <TransactionsTable transactions={detailTransactions} />
              )
            ) : null}
          </>
        )}
      </main>

      <ImportPanel
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => refresh(selectedAccountId)}
      />

      <SecurityDetailPanel holding={selectedHolding} onClose={() => setSelectedHolding(null)} />
    </div>
  );
}
