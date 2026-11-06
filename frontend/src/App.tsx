import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Banknote,
  Check,
  CircleHelp,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  TrendingUp,
  X,
  UserRound,
  WalletCards
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AccountDailyGains } from "./components/AccountDailyGains";
import { AccountDetailsPanel } from "./components/AccountDetailsPanel";
import { AccountTabs } from "./components/AccountTabs";
import { BackendErrorState } from "./components/BackendErrorState";
import { CheckingActivityPanel } from "./components/CheckingActivityPanel";
import { CheckingReconciliationPanel } from "./components/CheckingReconciliationPanel";
import { DataExportButton } from "./components/DataExportButton";
import { EmptyPortfolioState } from "./components/EmptyPortfolioState";
import { FidelityAccessPanel } from "./components/FidelityAccessPanel";
import { ImportPanel } from "./components/ImportPanel";
import { LoadingPanel } from "./components/LoadingPanel";
import { MetricCard } from "./components/MetricCard";
import { HoldingsTable } from "./components/HoldingsTable";
import { PerformanceChart } from "./components/PerformanceChart";
import { TransactionsTable } from "./components/TransactionsTable";
import { ActivityPeriodFilter } from "./components/ActivityPeriodFilter";
import { accountSourceLabel, formatAccountLabel, investmentAccounts, overviewAccounts, sortAccounts } from "./lib/accounts";
import {
  formatActivityPeriodRange,
  formatMonthLabel,
  getActivityPeriodRange,
  currentQuarterKey,
  currentYearKey,
  todayDateKey,
  formatLocalDate,
  type ActivityDateRange,
  type ActivityMonthOption,
  type ActivityPeriod,
  type PerformancePeriod
} from "./lib/activityPeriods";
import {
  authRequired,
  completeCognitoRedirect,
  getIdentityToken,
  getSignedInEmail,
  getStoredIdToken,
  logoutWithCognito,
  loginWithCognito,
  signupWithCognito
} from "./lib/auth";
import { PublicLanding } from "./components/PublicLanding";
import { LegalPage } from "./components/LegalPage";
import { EmeraldMark } from "./components/EmeraldMark";
import { EmeraldAIChat } from "./components/EmeraldAIChat";
import {
  fetchActivityMonths,
  fetchCheckingStatements,
  fetchDashboardBatch,
  setIdentityTokenProvider,
  fetchImportInbox,
  fetchTransactions,
  deleteAccount,
  deleteOwnerData,
  updateTransactionCategory,
  analyzePortfolio,
  requestDataExport,
  createBillingCheckout,
  fetchBillingSubscription,
  getErrorMessage
} from "./lib/api";
import { emptyDashboard } from "./lib/emptyState";
import { supportsFolderImports } from "./lib/workspaceMode";
import { portfolioLoadState } from "./lib/portfolioLoadState";
import { resolveImportFeedback, runLaunchCsvImport } from "./lib/launchImport";
import {
  ALL_INVESTMENTS_KEY,
  createPortfolioCache,
  dashboardCacheKey,
  filterInvestmentTransactions,
  type PortfolioCache
} from "./lib/portfolioCache";
import { formatDate, formatMoney, formatPercent, signedToneClass } from "./lib/format";
import type { PortfolioAIAnalysis, PortfolioDashboard, Transaction, CheckingStatement } from "./types/portfolio";
import { subscriptionPlans } from "./lib/plans";

type View = "overview" | "holdings" | "activity";
type AccountSection = "details" | "privacy" | "subscription";
const SELECTED_ACCOUNT_STORAGE_KEY = "midas.selectedAccountId";

const views: { id: View; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "holdings", label: "Holdings", icon: WalletCards },
  { id: "activity", label: "Activity", icon: Activity }
];

export default function App() {
  const [dashboard, setDashboard] = useState<PortfolioDashboard>(emptyDashboard);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [activeView, setActiveView] = useState<View>("overview");
  const [performancePeriod, setPerformancePeriod] = useState<PerformancePeriod>("1m");
  const [overviewSelected, setOverviewSelected] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return window.sessionStorage.getItem(SELECTED_ACCOUNT_STORAGE_KEY);
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [connectAccountsOpen, setConnectAccountsOpen] = useState(false);
  const [activityPeriod, setActivityPeriod] = useState<ActivityPeriod>("monthly");
  const [availableActivityMonths, setAvailableActivityMonths] = useState<ActivityMonthOption[]>([]);
  const [selectedActivityMonth, setSelectedActivityMonth] = useState<string | null>(null);
  const [selectedActivityDate, setSelectedActivityDate] = useState<string | null>(null);
  const [selectedActivityQuarter, setSelectedActivityQuarter] = useState<string | null>(null);
  const [selectedActivityYear, setSelectedActivityYear] = useState<string | null>(null);
  const [customStartDate, setCustomStartDate] = useState(() => {
    const start = new Date();
    start.setDate(start.getDate() - 30);
    return formatLocalDate(start);
  });
  const [customEndDate, setCustomEndDate] = useState(() => todayDateKey());
  const [checkingStatements, setCheckingStatements] = useState<CheckingStatement[]>([]);
  const [selectedCheckingStatementId, setSelectedCheckingStatementId] = useState<string | null>(null);
  const [portfolioCache, setPortfolioCache] = useState<PortfolioCache | null>(null);
  const requiresAuth = authRequired();
  const folderImports = supportsFolderImports();
  const [signedIn, setSignedIn] = useState(() => !requiresAuth || Boolean(getStoredIdToken()));
  const [authChecking, setAuthChecking] = useState(() => requiresAuth);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accountWindowOpen, setAccountWindowOpen] = useState(false);
  const [accountSidebarOpen, setAccountSidebarOpen] = useState(true);
  const [accountSection, setAccountSection] = useState<AccountSection>("details");
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [billingInterval, setBillingInterval] = useState<"month" | "year">("month");
  const [subscriptionPlan, setSubscriptionPlan] = useState<"basic" | "plus" | "pro">("basic");
  const [dataExportBusy, setDataExportBusy] = useState(false);
  const [aiAnalyses, setAiAnalyses] = useState<Record<string, PortfolioAIAnalysis>>({});
  const bootstrapStarted = useRef(false);
  const skipInitialActivityRefresh = useRef(true);
  const latestWatchedImportId = useRef<string | null>(null);

  const handleDataExport = useCallback(async () => {
    setDataExportBusy(true);
    setAccountNotice(null);
    try {
      const exportResult = await requestDataExport();
      const link = document.createElement("a");
      link.href = exportResult.download_url;
      link.download = "emerald-portfolio-export.zip";
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      const sourceNote = exportResult.source_files_included === 1
        ? "1 original source file"
        : `${exportResult.source_files_included} original source files`;
      setAccountNotice(`Your export is ready. The download link expires in ${Math.round(exportResult.expires_in_seconds / 60)} minutes and includes ${sourceNote}.`);
    } catch (error) {
      setAccountNotice(getErrorMessage(error));
    } finally {
      setDataExportBusy(false);
    }
  }, []);

  const handleBillingCheckout = useCallback(async (planId: "plus" | "pro") => {
    setAccountNotice(null);
    try {
      const checkout = await createBillingCheckout(planId, billingInterval);
      window.location.assign(checkout.url);
    } catch (error) {
      setAccountNotice(getErrorMessage(error));
    }
  }, [billingInterval]);

  useEffect(() => {
    if (!requiresAuth) return;
    setIdentityTokenProvider(() => getIdentityToken());
  }, [requiresAuth]);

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
    const customRange: ActivityDateRange | null = customStartDate && customEndDate
      ? { startDate: customStartDate, endDate: customEndDate }
      : null;
    return getActivityPeriodRange(
      activityPeriod,
      new Date(),
      selectedActivityMonth,
      selectedActivityDate,
      selectedActivityQuarter,
      selectedActivityYear,
      customRange
    );
  }, [activityPeriod, customEndDate, customStartDate, selectedActivityDate, selectedActivityMonth, selectedActivityQuarter, selectedActivityYear]);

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
        ...batch.accounts.map((account) => fetchTransactions(
          account.id, account.account_type === "checking" ? { limit: 10000 } : transactionFilters
        ))
      ]);

      const transactionsByKey: Record<string, Transaction[]> = {
        [ALL_INVESTMENTS_KEY]: filterInvestmentTransactions(transactionResults[0], batch.accounts)
      };
      batch.accounts.forEach((account, index) => {
        transactionsByKey[account.id] = transactionResults[index + 1];
      });

      const cache = createPortfolioCache(batch, transactionsByKey);
      setPortfolioCache(cache);

      const preferredAccountId = accountId && batch.accounts.some((account) => account.id === accountId)
        ? accountId
        : null;
      const resolvedAccountId = preferredAccountId ?? sortAccounts(batch.accounts)[0]?.id ?? null;
      if (resolvedAccountId !== selectedAccountId) {
        setSelectedAccountId(resolvedAccountId);
      }
      if (typeof window !== "undefined") {
        if (resolvedAccountId) {
          window.sessionStorage.setItem(SELECTED_ACCOUNT_STORAGE_KEY, resolvedAccountId);
        } else {
          window.sessionStorage.removeItem(SELECTED_ACCOUNT_STORAGE_KEY);
        }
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

    const account = portfolioCache.accounts.find((item) => item.id === selectedAccountId);
    const accountTransactions = await fetchTransactions(
      selectedAccountId, account?.account_type === "checking" ? { limit: 10000 } : transactionFilters
    );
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

  const categorizeTransaction = useCallback(
    async (transactionId: string, category: string) => {
      const update = await updateTransactionCategory(transactionId, category);
      await loadAllPortfolioData(selectedAccountId);
      setError(null);
      setLaunchNotice(
        `${update.updated_transactions} ${update.updated_transactions === 1 ? "transaction" : "transactions"} updated for ${update.merchant}.`
      );
      return update;
    },
    [loadAllPortfolioData, selectedAccountId]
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
        const subscription = await fetchBillingSubscription();
        setSubscriptionPlan(subscription.plan_id);
      } catch {
        // Fail closed: Plaid access remains unavailable until billing status is known.
        setSubscriptionPlan("basic");
      }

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
      setOverviewSelected(false);
      if (portfolioCache?.accounts.find((account) => account.id === accountId)?.account_type === "checking") {
        setActiveView("overview");
      }
      setSelectedCheckingStatementId(null);
      setSelectedActivityMonth(null);
      setSelectedAccountId(accountId);
      if (typeof window !== "undefined") {
        if (accountId) {
          window.sessionStorage.setItem(SELECTED_ACCOUNT_STORAGE_KEY, accountId);
        } else {
          window.sessionStorage.removeItem(SELECTED_ACCOUNT_STORAGE_KEY);
        }
      }
      if (portfolioCache) {
        applyAccountView(accountId, portfolioCache);
      }
    },
    [applyAccountView, portfolioCache]
  );

  const handleOverviewChange = useCallback(() => {
    setOverviewSelected(true);
    setActiveView("overview");
    setSelectedCheckingStatementId(null);
    setSelectedActivityMonth(null);
    setSelectedAccountId(null);
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(SELECTED_ACCOUNT_STORAGE_KEY);
    }
    if (portfolioCache) {
      applyAccountView(null, portfolioCache);
    }
  }, [applyAccountView, portfolioCache]);

  const handleStatementChange = (statementId: string | null) => {
    setSelectedCheckingStatementId(statementId);
    const statement = checkingStatements.find((item) => item.id === statementId);
    setSelectedActivityMonth(statement?.period_end.slice(0, 7) ?? null);
    setActivityPeriod("monthly");
  };

  const handleActivityPeriodChange = (period: ActivityPeriod) => {
    setSelectedCheckingStatementId(null);
    setSelectedActivityMonth(null);
      setSelectedActivityDate(period === "daily" || period === "weekly" ? todayDateKey() : null);
      setSelectedActivityQuarter(period === "quarterly" ? currentQuarterKey() : null);
      setSelectedActivityYear(period === "yearly" ? currentYearKey() : null);
    setActivityPeriod(period);
  };

  const customRange = useMemo<ActivityDateRange | null>(() => (
    customStartDate && customEndDate
      ? { startDate: customStartDate, endDate: customEndDate }
      : null
  ), [customEndDate, customStartDate]);

  const handleActivityMonthChange = (month: string | null) => {
    setSelectedActivityMonth(month);
    const matchingStatement = month
      ? checkingStatements.find((statement) => statement.period_end.startsWith(month))
      : null;
    setSelectedCheckingStatementId(matchingStatement?.id ?? null);
  };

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
          current && months.some((month) => month.id === current)
            ? current
            : null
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
  }, [activityPeriod, dashboard.accounts, portfolioCache, selectedAccountId]);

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
      setAuthError(null);
      try {
        if (requiresAuth) {
          setAuthChecking(true);
          const ok = await completeCognitoRedirect();
          setSignedIn(ok);
          setAuthChecking(false);
          if (!ok) {
            setLoading(false);
            setImportOpen(false);
            return;
          }
        } else {
          setAuthChecking(false);
          setSignedIn(true);
        }
      } catch (redirectError) {
        setSignedIn(false);
        setAuthChecking(false);
        setAuthError(getErrorMessage(redirectError));
        setLoading(false);
        setImportOpen(false);
        return;
      }

      try {
        const subscription = await fetchBillingSubscription();
        setSubscriptionPlan(subscription.plan_id);
      } catch {
        // Fail closed: Plaid access remains unavailable until billing status is known.
        setSubscriptionPlan("basic");
      }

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
        await loadAllPortfolioData(selectedAccountId);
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
  }, [loadAllPortfolioData, requiresAuth]);

  useEffect(() => {
    if (!signedIn || !folderImports) return;

    let cancelled = false;
    let refreshing = false;

    async function checkForAutomaticImports() {
      try {
        const inbox = await fetchImportInbox();
        if (cancelled) return;
        const latestImported = inbox.items
          .filter((item) => item.status === "imported")
          .sort((left, right) => (right.imported_at ?? "").localeCompare(left.imported_at ?? ""))[0];
        if (latestWatchedImportId.current === null) {
          latestWatchedImportId.current = latestImported?.id ?? "";
          return;
        }
        if (!latestImported) return;
        if (latestWatchedImportId.current !== latestImported.id && !refreshing) {
          latestWatchedImportId.current = latestImported.id;
          refreshing = true;
          await loadAllPortfolioData(selectedAccountId);
          if (!cancelled) {
            setLaunchNotice(`Auto-imported ${latestImported.file_name} from your watch folder.`);
          }
        }
      } catch {
        // Regular API loading surfaces backend errors; watcher polling stays quiet.
      } finally {
        refreshing = false;
      }
    }

    void checkForAutomaticImports();
    const timer = window.setInterval(() => void checkForAutomaticImports(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [folderImports, loadAllPortfolioData, selectedAccountId, signedIn]);

  useEffect(() => {
    if (selectedAccountId && !dashboard.accounts.some((account) => account.id === selectedAccountId)) {
      setSelectedAccountId(null);
    }
  }, [dashboard.accounts, selectedAccountId]);

  const gainTone = signedToneClass(dashboard.total_unrealized_gain_loss.amount);
  const dailyGainTone = signedToneClass(dashboard.total_daily_gain_loss.amount);
  const lastUpdated = useMemo(() => formatDate(dashboard.last_updated_at), [dashboard.last_updated_at]);
  const selectedAccountLabel = useMemo(() => {
    if (!selectedAccountId) {
      return null;
    }
    const account = dashboard.accounts.find((item) => item.id === selectedAccountId);
    return account ? formatAccountLabel(account) : null;
  }, [dashboard.accounts, selectedAccountId]);

  const tabAccounts = portfolioCache?.accounts ?? dashboard.accounts;
  const plaidAccountCount = tabAccounts.filter((account) => accountSourceLabel(account.provider) === "Plaid").length;
  const plaidAccountLimit = subscriptionPlan === "plus" ? 2 : subscriptionPlan === "pro" ? 6 : null;
  const overviewAccountList = overviewAccounts(tabAccounts);
  useEffect(() => {
    if (overviewSelected) return;
    if (!tabAccounts.length || investmentAccounts(tabAccounts).length > 1) {
      return;
    }
    const storedAccountId = typeof window !== "undefined"
      ? window.sessionStorage.getItem(SELECTED_ACCOUNT_STORAGE_KEY)
      : null;
    const candidate = selectedAccountId ?? storedAccountId;
    const candidateAccount = candidate
      ? tabAccounts.find((account) => account.id === candidate) ?? null
      : null;
    const resolvedAccountId = candidateAccount && (candidateAccount.account_type !== "checking" || investmentAccounts(tabAccounts).length === 0)
      ? candidateAccount.id
      : investmentAccounts(tabAccounts)[0]?.id ?? sortAccounts(tabAccounts)[0]?.id ?? null;
    if (resolvedAccountId !== selectedAccountId) {
      setSelectedAccountId(resolvedAccountId);
    }
    if (typeof window !== "undefined" && resolvedAccountId) {
      window.sessionStorage.setItem(SELECTED_ACCOUNT_STORAGE_KEY, resolvedAccountId);
    }
  }, [overviewSelected, selectedAccountId, tabAccounts]);
  const selectedAccount = selectedAccountId
    ? dashboard.accounts.find((account) => account.id === selectedAccountId) ?? null
    : null;
  const handleDeleteAccount = useCallback(async () => {
    if (!selectedAccountId || !selectedAccount) return;
    const accountLabel = selectedAccountLabel ?? selectedAccount.name;
    if (!window.confirm(`Delete ${accountLabel}? This removes its imported or linked data from Emerald.`)) {
      return;
    }

    setLoading(true);
    try {
      await deleteAccount(selectedAccountId);
      setOverviewSelected(true);
      setLaunchNotice(`${accountLabel} was removed.`);
      setError(null);
      await loadAllPortfolioData(null);
    } catch (deleteError) {
      setError(getErrorMessage(deleteError));
      setLaunchNotice(null);
    } finally {
      setLoading(false);
    }
  }, [loadAllPortfolioData, selectedAccount, selectedAccountId, selectedAccountLabel]);
  const cashOnlyManualAccount = selectedAccount?.provider === "institution_csv"
    && dashboard.holdings.length > 0
    && dashboard.holdings.every((holding) => ["cash", "money_market"].includes(holding.security_type));
  const accountIsChecking = selectedAccount?.account_type === "checking" || cashOnlyManualAccount;
  const isCheckingView = accountIsChecking;
  const cashAccountCount = overviewAccountList.filter((account) => account.account_type === "checking").length;
  const investedHoldings = dashboard.holdings.filter(
    (holding) => !["cash", "money_market"].includes(holding.security_type)
  );
  const investmentMoney = {
    amount: selectedAccount?.account_type === "checking"
      ? 0
      : overviewSelected
        ? dashboard.total_market_value.amount
        : investedHoldings.reduce((total, holding) => total + holding.market_value.amount, 0),
    currency: dashboard.total_market_value.currency
  };
  const checkingCashValue = overviewAccountList
    .filter((account) => account.account_type === "checking")
    .reduce((total, account) => total + (account.balance_current?.amount ?? 0), 0);
  const checkingCashMoney = {
    amount: overviewSelected
      ? checkingCashValue
      : selectedAccount?.account_type === "checking" ? dashboard.cash_value.amount : 0,
    currency: dashboard.total_market_value.currency
  };
  const creditCardBalance = overviewAccountList
    .filter((account) => ["credit", "credit_card"].includes(account.account_type))
    .reduce((total, account) => total + (account.balance_current?.amount ?? 0), 0);
  const totalBalanceMoney = {
    amount: dashboard.total_market_value.amount + (overviewSelected ? checkingCashValue : 0),
    currency: dashboard.total_market_value.currency
  };
  const visibleViews = isCheckingView ? views.filter((view) => view.id === "overview") : views;
  const hasRealAccounts = !loading && (portfolioCache?.accounts.length ?? dashboard.accounts.length) > 0;
  const loadState = portfolioLoadState(loading, portfolioCache?.accounts.length ?? dashboard.accounts.length, error);
  const showBackendError = loadState === "error";
  const showEmptyImportState = loadState === "empty";
  const loadingMessage = launchNotice?.startsWith("Re-importing")
    ? "Checking the import folder and refreshing portfolio..."
    : "Loading portfolio data...";
  const aiScopeKey = selectedAccountId ?? "all";
  const generateAIAnalysis = useCallback(async () => {
    const cached = aiAnalyses[aiScopeKey];
    if (cached) return cached;
    const result = await analyzePortfolio(selectedAccountId);
    setAiAnalyses((current) => ({ ...current, [aiScopeKey]: result }));
    return result;
  }, [aiAnalyses, aiScopeKey, selectedAccountId]);

  const publicPath = window.location.pathname.replace(/\/$/, "") as "/terms" | "/privacy" | "/cookies" | "";
  if (["/terms", "/privacy", "/cookies"].includes(publicPath)) {
    return <LegalPage kind={publicPath.slice(1) as "terms" | "privacy" | "cookies"} />;
  }

  if (requiresAuth && (authChecking || !signedIn)) {
    if (authChecking) {
      return (
        <div className="flex min-h-screen items-center justify-center">
          <LoadingPanel message="Checking your session..." />
        </div>
      );
    }
    return (
      <PublicLanding
        onSignIn={() => {
          void loginWithCognito();
        }}
        onSignUp={() => {
          void signupWithCognito();
        }}
      />
    );
  }

  const periodSelector = (
    <ActivityPeriodFilter
      period={activityPeriod}
      onChange={handleActivityPeriodChange}
      disabled={loading}
      customStartDate={customStartDate}
      customEndDate={customEndDate}
      onCustomStartDateChange={setCustomStartDate}
      onCustomEndDateChange={setCustomEndDate}
    />
  );

  const reconciliationPanel = isCheckingView ? (
    <CheckingReconciliationPanel
      transactions={transactions}
      activityPeriod={activityPeriod}
      selectedMonth={selectedActivityMonth}
      availableMonths={availableActivityMonths}
      onSelectMonth={handleActivityMonthChange}
      selectedDate={selectedActivityDate}
      onSelectDate={setSelectedActivityDate}
      selectedQuarter={selectedActivityQuarter}
      onSelectQuarter={setSelectedActivityQuarter}
      selectedYear={selectedActivityYear}
      onSelectYear={setSelectedActivityYear}
      statements={checkingStatements}
      selectedStatementId={selectedCheckingStatementId}
      onSelectStatement={handleStatementChange}
    />
  ) : null;

  const checkingOverviewPanel = isCheckingView ? (
    <CheckingActivityPanel
      transactions={transactions}
      currentBalance={dashboard.cash_value.amount}
      periodLabel={activityPeriodLabel}
      activityPeriod={activityPeriod}
      selectedMonth={selectedActivityMonth}
      onSelectMonth={setSelectedActivityMonth}
      selectedDate={selectedActivityDate}
      onSelectDate={setSelectedActivityDate}
      selectedQuarter={selectedActivityQuarter}
      onSelectQuarter={setSelectedActivityQuarter}
      selectedYear={selectedActivityYear}
      onSelectYear={setSelectedActivityYear}
      statements={checkingStatements}
      selectedStatementId={selectedCheckingStatementId}
      onSelectStatement={handleStatementChange}
      periodSelector={periodSelector}
      showTransactions={false}
      showAnalysis={true}
      showSpendingChart={false}
      onCategorizeTransaction={categorizeTransaction}
      customRange={customRange}
    />
  ) : null;

  const checkingTransactionsPanel = isCheckingView ? (
    <CheckingActivityPanel
      transactions={transactions}
      currentBalance={dashboard.cash_value.amount}
      periodLabel={activityPeriodLabel}
      activityPeriod={activityPeriod}
      selectedMonth={selectedActivityMonth}
      onSelectMonth={setSelectedActivityMonth}
      selectedDate={selectedActivityDate}
      onSelectDate={setSelectedActivityDate}
      selectedQuarter={selectedActivityQuarter}
      onSelectQuarter={setSelectedActivityQuarter}
      selectedYear={selectedActivityYear}
      onSelectYear={setSelectedActivityYear}
      statements={checkingStatements}
      selectedStatementId={selectedCheckingStatementId}
      onSelectStatement={handleStatementChange}
      periodSelector={periodSelector}
      showTransactions={true}
      showAnalysis={false}
      customRange={customRange}
    />
  ) : null;

  return (
    <div className="midas-workspace min-h-screen">
      <header className="midas-header border-b border-ink-200 bg-ink-50/95 backdrop-blur">
        <div className="flex w-full items-center justify-between gap-5 px-4 py-4">
          <div className="flex min-w-0 items-center gap-4">
            <EmeraldMark compact />
            <div className="min-w-0">
              <h1 className="midas-header-wordmark truncate text-ink-900">
                Emerald
                <span
                  className={`midas-plan-badge midas-plan-badge-${subscriptionPlan}`}
                  aria-label={`Current plan: ${subscriptionPlan}`}
                >
                  {subscriptionPlan}
                </span>
              </h1>
              <p className="midas-header-caption truncate text-ink-500">Your personal portfolio workspace</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="secondary-button header-plans-button"
              onClick={() => {
                setAccountNotice(null);
                setAccountSection("subscription");
                setAccountWindowOpen(true);
              }}
              title="View plans"
            >
              <WalletCards size={17} aria-hidden="true" />
              <span>View plans</span>
            </button>
            <DataExportButton
              accounts={tabAccounts}
              selectedAccountId={selectedAccountId}
              dashboard={dashboard}
              portfolioCache={portfolioCache}
              analysis={aiAnalyses[aiScopeKey] ?? null}
              onGenerateAnalysis={generateAIAnalysis}
              disabled={loading || !hasRealAccounts || overviewSelected || !selectedAccountId}
              onNotice={(message) => {
                setError(null);
                setLaunchNotice(message);
              }}
              onError={(message) => {
                setLaunchNotice(null);
                setError(message);
              }}
            />
            <button
              className="icon-button"
              onClick={() => void (folderImports ? reimportAndRefresh() : refresh())}
              disabled={loading}
              title={folderImports ? (loading ? "Re-importing from watch folder..." : "Re-import from watch folder") : "Refresh portfolio"}
            >
              <RefreshCw size={18} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
            </button>
            <div className="relative z-[70]">
                <button
                  className="icon-button"
                  onClick={() => {
                    setAccountSection("details");
                    setAccountNotice(null);
                    setAccountWindowOpen(true);
                  }}
                  title="Account settings"
                  aria-label="Open account settings"
                >
                  <Settings size={20} aria-hidden="true" />
                </button>
            </div>
          </div>
        </div>
      </header>

      {!loading ? (
        <aside
          className={`app-account-sidebar ${accountSidebarOpen ? "is-open" : "is-collapsed"}`}
          aria-label="Portfolio accounts"
        >
          <div className="app-account-sidebar-top">
            <p className="account-filter-eyebrow">Portfolio view</p>
            <button
              type="button"
              className={`app-account-sidebar-overview account-tab ${overviewSelected ? "ui-active" : ""}`}
              aria-current={overviewSelected ? "page" : undefined}
              onClick={handleOverviewChange}
            >
              <LayoutDashboard size={17} aria-hidden="true" />
              <span>Overview</span>
            </button>
            <div className="app-account-sidebar-toggle-row">
              <button
                type="button"
                className="app-account-sidebar-toggle"
                aria-expanded={accountSidebarOpen}
                aria-controls="uploaded-accounts-list"
                onClick={() => setAccountSidebarOpen((open) => !open)}
              >
                <span className="app-account-sidebar-toggle-label">Accounts</span>
              </button>
              <button
                type="button"
                className="app-account-sidebar-add"
                aria-label="Link a new account"
                title="Link a new account"
                onClick={() => setConnectAccountsOpen(true)}
              >
                <Plus size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
          {accountSidebarOpen ? (
            <div id="uploaded-accounts-list" className="app-account-sidebar-list">
              <AccountTabs
                accounts={tabAccounts}
                selectedAccountId={selectedAccountId}
                onChange={handleAccountChange}
              />
            </div>
          ) : null}
        </aside>
      ) : null}

      {accountWindowOpen ? (
        <div className="account-modal-backdrop" role="presentation" onClick={() => setAccountWindowOpen(false)}>
          <section
            className="account-settings-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-window-title"
            onClick={(event) => event.stopPropagation()}
          >
            <aside className="account-settings-sidebar">
              <div className="account-sidebar-profile">
                <div className="min-w-0">
                  <p>Account</p>
                  <span>{getSignedInEmail() ?? "Signed-in account"}</span>
                </div>
              </div>
              <nav className="account-sidebar-nav" aria-label="Account settings sections">
                <button type="button" className={accountSection === "details" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountSection("details"); }}>
                  <UserRound size={17} aria-hidden="true" /> Account Details
                </button>
                <button type="button" className={accountSection === "privacy" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountSection("privacy"); }}>
                  <CircleHelp size={17} aria-hidden="true" /> Data &amp; Privacy
                </button>
                <button type="button" className={accountSection === "subscription" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountSection("subscription"); }}>
                  <WalletCards size={17} aria-hidden="true" /> Manage Subscription
                </button>
              </nav>
              <button type="button" className="account-sidebar-signout" onClick={() => logoutWithCognito()}>
                <ArrowUpRight size={17} aria-hidden="true" /> Sign out
              </button>
            </aside>
            <div className="account-settings-content">
              <div className="account-settings-titlebar">
                <div>
                  <p className="account-modal-eyebrow">Emerald account</p>
                  <h2 id="account-window-title">
                    {accountSection === "details" ? "Account Details" : accountSection === "privacy" ? "Data & Privacy" : "Manage Subscription"}
                  </h2>
                </div>
                <button type="button" className="icon-button" onClick={() => setAccountWindowOpen(false)} aria-label="Close account window">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              {accountNotice ? <p className="account-inline-notice" role="status">{accountNotice}</p> : null}

              {accountSection === "details" ? (
                <AccountDetailsPanel
                  email={getSignedInEmail()}
                  authEnabled={requiresAuth}
                  onBeforeDelete={requiresAuth ? deleteOwnerData : undefined}
                  onDeleted={() => window.location.assign("/")}
                />
              ) : accountSection === "privacy" ? (
                <div className="account-details-content">
                  <section className="account-detail-section">
                    <h3>Data &amp; Privacy</h3>
                    <p className="account-section-copy">Your imported statements, holdings, and transactions are kept with your account and protected by authenticated access.</p>
                    <div className="account-detail-row">
                      <span>Portfolio data</span>
                      <small>Stored for your account only</small>
                    </div>
                    <div className="account-detail-row">
                      <span>Source statements</span>
                      <small>Available in your private import library</small>
                    </div>
                    <button type="button" className="secondary-button" onClick={handleDataExport} disabled={dataExportBusy}>
                      {dataExportBusy ? "Preparing export…" : "Request data export"}
                    </button>
                    <div className="account-ai-disclosure">
                      <strong>Emerald AI disclosures</strong>
                      <p>Emerald AI may process limited portfolio facts from your imported data to provide general educational explanations. It is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary, and does not provide personalized recommendations to buy, sell, or hold securities. Review its limitations before relying on any output.</p>
                    </div>
                  </section>
                </div>
              ) : (
                <div className="subscription-content">
                  <p className="account-section-copy subscription-intro-copy">Start with the essentials, then add more room for accounts, history, and insight as your financial picture grows.</p>
                  <div className="billing-interval-toggle" role="group" aria-label="Billing interval">
                    <button type="button" className={billingInterval === "month" ? "active" : ""} onClick={() => setBillingInterval("month")}>Monthly</button>
                    <button type="button" className={billingInterval === "year" ? "active" : ""} onClick={() => setBillingInterval("year")}>Annual <span>Save 2 months</span></button>
                  </div>
                  <div className="subscription-grid">
                    {subscriptionPlans.map((plan) => (
                      <article key={plan.id} className={`subscription-tier${plan.featured ? " subscription-tier-featured" : ""}`}>
                        <div>
                          <p className="subscription-tier-label">{plan.name}</p>
                          <p className="subscription-price">{billingInterval === "year" ? plan.annualPrice : plan.price} <small>/ {billingInterval === "year" ? "year" : "month"}</small></p>
                          <p className="subscription-annual-price">or {plan.annualPrice} / year</p>
                          <p className="subscription-description">{plan.description}</p>
                        </div>
                        <ul>
                          {plan.features.map((feature) => (
                            <li key={feature}><Check size={15} aria-hidden="true" /> {feature}</li>
                          ))}
                        </ul>
                        {plan.id === subscriptionPlan ? (
                          <span className="subscription-current">Current plan</span>
                        ) : plan.id === "basic" ? (
                          <span className="subscription-current">Included</span>
                        ) : (
                          <button type="button" className={`${plan.featured ? "secondary-button" : "command-button"} subscription-action`} onClick={() => { if (plan.id !== "basic") void handleBillingCheckout(plan.id); }}>
                            Choose {plan.name}
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                  <p className="subscription-footnote">Annual plans save the equivalent of two months. Plaid account linking is available on Plus and Pro plans.</p>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}

      <main className={`app-main px-3 py-6 ${isCheckingView ? "checking-page-main" : ""} ${accountSidebarOpen ? "account-sidebar-open" : "account-sidebar-collapsed"}`}>
        {!loading && hasRealAccounts ? (
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-ink-200/50 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-primary-400">
                  {overviewSelected ? "Consolidated Portfolio" : selectedAccount?.institution_name ?? "Account"}
                </span>
                {selectedAccount?.account_type ? (
                  <span className="rounded bg-primary-50 px-2 py-0.5 text-[11px] font-semibold capitalize text-primary-400">
                    {selectedAccount.account_type.replace("_", " ")}
                  </span>
                ) : null}
              </div>
              <h2 className="mt-1 font-serif text-2xl font-bold text-ink-900 sm:text-3xl">
                {overviewSelected
                  ? "Portfolio Overview"
                  : selectedAccountLabel ?? "Account Overview"}
              </h2>
              <p className="mt-0.5 text-xs text-ink-500 sm:text-sm">
                {overviewSelected
                  ? `Consolidated holdings, performance, and cash across ${overviewAccountList.length} linked accounts`
                  : `Snapshot of holdings, cash reserves, and value history for this account`}
              </p>
            </div>
          </div>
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
                      active ? "ui-active" : "text-ink-900 hover:bg-primary-50 hover:text-primary-500"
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
          <div className="flex flex-col items-end gap-2 text-sm text-ink-500">
            {!overviewSelected && selectedAccount ? (
              <button type="button" className="danger-button" onClick={() => void handleDeleteAccount()}>
                <Trash2 size={15} aria-hidden="true" />
                Remove account
              </button>
            ) : null}
            <span>{loading ? "Loading..." : lastUpdated === "Pending" ? "Update pending" : `Updated ${lastUpdated}`}</span>
          </div>
        </div>

        {launchNotice && !loading ? (
          <div className="mb-5 border border-primary-500/25 bg-primary-50 px-4 py-3 text-sm text-primary-800">
            {launchNotice}
          </div>
        ) : null}

        {error && !loading && hasRealAccounts ? (
          <div className="mb-5 border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
            {error}
          </div>
        ) : null}

        {isCheckingView && !loading ? (
          <section
            className="checking-balance midas-current-balance mb-6"
            aria-label={`Current balance ${formatMoney(dashboard.cash_value.amount)}`}
          >
            <div className="midas-current-balance-label">Current balance</div>
            <div className="midas-current-balance-value">{formatMoney(dashboard.cash_value.amount)}</div>
          </section>
        ) : null}

        {connectAccountsOpen && !loading ? (
          <div
            className="account-modal-backdrop"
            role="presentation"
            onClick={() => setConnectAccountsOpen(false)}
          >
            <section
              className="account-modal account-linking-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="account-linking-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div id="account-linking-title" className="sr-only">Link a financial account</div>
              <FidelityAccessPanel
                plaidAccessEnabled={subscriptionPlan !== "basic"}
                plaidAccountCount={plaidAccountCount}
                plaidAccountLimit={plaidAccountLimit}
                onUpgrade={() => {
                  setConnectAccountsOpen(false);
                  setAccountNotice(null);
                  setAccountSection("subscription");
                  setAccountWindowOpen(true);
                }}
                onClose={() => setConnectAccountsOpen(false)}
                onManualImport={() => {
                  setConnectAccountsOpen(false);
                  setImportOpen(true);
                }}
                onSynced={async () => {
                  setConnectAccountsOpen(false);
                  await refresh(selectedAccountId);
                }}
              />
            </section>
          </div>
        ) : null}

        {loading ? (
          <LoadingPanel message={loadingMessage} />
        ) : showBackendError ? (
          <BackendErrorState message={error ?? "The backend is not reachable."} onRetry={() => void refresh()} />
        ) : showEmptyImportState ? (
          <div className="space-y-5">
            <EmptyPortfolioState
              onImport={() => setImportOpen(true)}
              onConnect={() => setConnectAccountsOpen(true)}
            />
          </div>
        ) : (
          <div className={`account-workspace ${isCheckingView ? "checking-page-layout" : ""}`}>
            <div className="account-workspace-content">
              <div className={isCheckingView ? "checking-activity-layout" : undefined}>
                {activeView === "overview" ? (
                  isCheckingView ? checkingOverviewPanel : (
                    <div className="space-y-5">
                      <>
                        <section
                          className={`portfolio-summary ${overviewSelected ? "portfolio-summary-four" : accountIsChecking ? "portfolio-summary-two" : "portfolio-summary-three"} surface`}
                          aria-label="Portfolio overview"
                        >
                          <MetricCard
                            label="Total Balance"
                            value={formatMoney(totalBalanceMoney)}
                            detail={overviewSelected ? "Investments, investment cash, and checking cash" : "Investments and cash in this account"}
                            icon={WalletCards}
                            tone="green"
                          />
                          <MetricCard
                            label={accountIsChecking ? "Cash Balance" : "Investments"}
                            value={formatMoney(accountIsChecking ? dashboard.total_market_value : investmentMoney)}
                            detail={accountIsChecking
                              ? "Checking account balance"
                              : overviewSelected
                                ? `${dashboard.holdings.length} holdings · investment cash included`
                                : `${investedHoldings.length} holdings · cash shown separately`}
                            icon={accountIsChecking ? ShieldCheck : TrendingUp}
                            tone={accountIsChecking ? "amber" : "blue"}
                          />
                          {overviewSelected || !accountIsChecking ? (
                            <MetricCard
                              label={
                                overviewSelected
                                  ? cashAccountCount > 0
                                    ? "Cash & Checking"
                                    : "Cash Reserves"
                                  : "Cash Holdings"
                              }
                              value={formatMoney(
                                overviewSelected
                                  ? {
                                      amount: dashboard.cash_value.amount + checkingCashValue,
                                      currency: dashboard.total_market_value.currency
                                    }
                                  : dashboard.cash_value
                              )}
                              detail={
                                overviewSelected
                                  ? cashAccountCount > 0
                                    ? `${formatMoney(dashboard.cash_value)} brokerage cash · ${formatMoney(checkingCashMoney)} checking`
                                    : "Brokerage cash and money-market reserves across accounts"
                                  : "Cash and money-market positions in this account"
                              }
                              icon={ShieldCheck}
                              tone="amber"
                            />
                          ) : null}
                          {overviewSelected ? (
                            <MetricCard
                              label="Credit Card Balance"
                              value={formatMoney({ amount: creditCardBalance, currency: dashboard.total_market_value.currency })}
                              detail="Excluded from portfolio value history"
                              icon={Banknote}
                              tone="slate"
                            />
                          ) : null}
                        </section>

                        <PerformanceChart
                          points={dashboard.performance}
                          period={performancePeriod}
                          onPeriodChange={setPerformancePeriod}
                          showSeriesSelector={overviewSelected}
                        />

                        <section className="portfolio-summary portfolio-summary-three surface" aria-label="Portfolio performance details">
                          <MetricCard
                            label="Today's Gain"
                            value={<span className={dailyGainTone}>{formatMoney(dashboard.total_daily_gain_loss)}</span>}
                            detail={<span className={signedToneClass(dashboard.total_daily_gain_loss_percent)}>{formatPercent(dashboard.total_daily_gain_loss_percent)}</span>}
                            icon={TrendingUp}
                            tone="blue"
                          />
                          <MetricCard
                            label="Unrealized Gain"
                            value={<span className={gainTone}>{formatMoney(dashboard.total_unrealized_gain_loss)}</span>}
                            detail={<span className={signedToneClass(dashboard.total_unrealized_gain_loss_percent)}>{formatPercent(dashboard.total_unrealized_gain_loss_percent)}</span>}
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
                        </section>

                        {!selectedAccountId && dashboard.account_daily_gains.length > 0 ? (
                          <AccountDailyGains gains={dashboard.account_daily_gains} />
                        ) : null}

                      </>
                    </div>
                  )
                ) : null}

                {activeView === "holdings" ? (
                  isCheckingView ? (
                    <section className="surface p-6" aria-labelledby="checking-holdings-title">
                      <h2 id="checking-holdings-title" className="text-base font-semibold text-ink-900">Holdings</h2>
                      <p className="mt-2 text-sm text-ink-500">Checking accounts do not contain investment holdings.</p>
                    </section>
                  ) : (
                    <HoldingsTable holdings={dashboard.holdings} />
                  )
                ) : null}

                {activeView === "activity" ? (
                  isCheckingView ? (
                    checkingTransactionsPanel
                  ) : (
                    <TransactionsTable transactions={detailTransactions} />
                  )
                ) : null}
              </div>
            </div>
            {isCheckingView && !loading ? (
              <aside className="account-reconciliation-column" aria-label="Statement reconciliation">
                {reconciliationPanel}
              </aside>
            ) : null}
          </div>
        )}
      </main>

      <ImportPanel
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => refresh(selectedAccountId)}
      />

      <EmeraldAIChat key={aiScopeKey} accountId={selectedAccountId} plan={subscriptionPlan} disabled={loading || !hasRealAccounts} />
    </div>
  );
}
