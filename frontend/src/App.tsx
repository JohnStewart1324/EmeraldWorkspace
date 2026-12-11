import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Banknote,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  LayoutDashboard,
  Menu,
  PiggyBank,
  Plus,
  Repeat2,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Moon,
  Trash2,
  TrendingUp,
  X,
  UserRound,
  WalletCards
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AccountDailyGains } from "./components/AccountDailyGains";
import { AccountDetailsPanel } from "./components/AccountDetailsPanel";
import { DividendIncomePanel } from "./components/DividendIncomePanel";
import { AccountTabs } from "./components/AccountTabs";
import { BackendErrorState } from "./components/BackendErrorState";
import { CheckingActivityPanel } from "./components/CheckingActivityPanel";
import { CheckingReconciliationPanel } from "./components/CheckingReconciliationPanel";
import { SubscriptionsPanel, clearSubscriptionsCache } from "./components/SubscriptionsPanel";
import { DataExportButton } from "./components/DataExportButton";
import { PlanUsageSummary } from "./components/PlanUsageSummary";
import { SiteFooter } from "./components/SiteFooter";
import { useEdgeSwipes } from "./lib/useEdgeSwipes";
import { useMinimumVisibleMessage } from "./lib/minimumVisible";
import { shouldShowPlaidRefreshStatus } from "./lib/plaidRefreshStatus";
import { ConsentGate, ConsentHistory } from "./components/ConsentGate";
import { WelcomeSurvey } from "./components/WelcomeSurvey";
// The welcome questions after sign-up are paused; set to true to show them again.
const SHOW_WELCOME_QUESTIONS = false;
import { SavingsPanel } from "./components/SavingsPanel";
import { EmptyPortfolioState } from "./components/EmptyPortfolioState";
import { FidelityAccessPanel } from "./components/FidelityAccessPanel";
import { ImportPanel } from "./components/ImportPanel";
import { LoadingPanel } from "./components/LoadingPanel";
import { MetricCard } from "./components/MetricCard";
import { HoldingsTable } from "./components/HoldingsTable";
import { BudgetingPanel, getBudgetForAI } from "./components/BudgetingPanel";
import { FirePanel } from "./components/FirePanel";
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
  forceRefreshIdentityToken,
  getIdentityToken,
  getSignedInEmail,
  getSignInSessionKey,
  getSignedInUserId,
  getStoredIdToken,
  logoutWithCognito,
  customSignInEnabled,
  googleSignInEnabled,
  loginWithCognito,
  loginWithGoogle,
  signupWithCognito
} from "./lib/auth";
import { LANDING_PATH, PublicLanding } from "./components/PublicLanding";
import { AuthScreen, type AuthMode } from "./components/AuthScreen";
import { ActivityDateSelector } from "./components/ActivityDateSelector";
import { runningAsInstalledApp, watchForNewVersion } from "./lib/installApp";
import { rememberPasskeyEmail } from "./lib/passkeys";
import { LegalPage } from "./components/LegalPage";
import { SeoPage } from "./components/SeoPage";
import { seoPageFor } from "./lib/seoPages";
import { SecurityPolicyPage } from "./components/SecurityPolicyPage";
import { EmeraldMark } from "./components/EmeraldMark";
import { EmeraldAIChat } from "./components/EmeraldAIChat";
import { AdminAnalyticsPage } from "./components/AdminAnalyticsPage";
import {
  fetchActivityMonths,
  fetchCheckingStatements,
  fetchDashboardBatch,
  setAuthExpiredHandler,
  setIdentityTokenProvider,
  setIdentityTokenRefresher,
  fetchImportInbox,
  fetchTransactions,
  deleteAccount,
  deleteOwnerData,
  updateTransactionCategory,
  analyzePortfolio,
  requestDataExport,
  createBillingCheckout,
  createBillingPortal,
  fetchAdminStatus,
  recordLogin,
  fetchBillingSubscription,
  syncFidelity,
  getFidelitySyncStatus,
  getErrorMessage,
  type BillingSubscription,
  type PlanUsage
} from "./lib/api";
import { billingStatusText } from "./lib/billingStatus";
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
import type { Account, PortfolioAIAnalysis, PortfolioDashboard, Transaction, CheckingStatement, SyncSummary } from "./types/portfolio";
import { annualMonthlyEquivalent, annualSavings, bestAnnualDiscountPercent, subscriptionPlans, TRIAL_DAYS } from "./lib/plans";
import { ANDROID_EXTERNAL_PAYMENTS, inAndroidApp } from "./lib/androidApp";
import { takePlansRequest } from "./lib/plansLink";
import { ExternalPaymentNotice } from "./components/ExternalPaymentNotice";
import { UnsubscribePage } from "./components/UnsubscribePage";
import { DELETE_ACCOUNT_PATH, DeleteAccountPage } from "./components/DeleteAccountPage";
import { sourceForSignUp, trackAnalyticsEvent, trackPageView } from "./lib/analytics";
import { adScriptsLoaded, queueConversion, rememberCheckoutPlan, WELCOME_PATH } from "./lib/adTracking";
import { activityWindowStartDate } from "./lib/activityPeriods";
import { DEMO_EMAIL_LABEL, isDemoMode } from "./lib/demoMode";

type View = "overview" | "budgeting" | "holdings" | "activity" | "fire" | "subscriptions";
type AccountSection = "details" | "privacy" | "subscription" | "interface";
const SELECTED_ACCOUNT_STORAGE_KEY = "midas.selectedAccountId";
// /demo runs the app on sample data with no sign-in (see lib/demoApi.ts).
const DEMO = isDemoMode();
const accountEmail = () => (DEMO ? DEMO_EMAIL_LABEL : getSignedInEmail());
/** Signing out of the demo just returns to the home page. */
const signOut = () => { if (DEMO) window.location.assign("/"); else logoutWithCognito(); };
const THEME_MODE_STORAGE_KEY = "midas.themeMode";
const LIVE_QUOTE_REFRESH_MS = 60_000;
const PLAID_REFRESH_REQUEST_KEY = "midas.plaid-investments-refresh-requested";
// Set for one page load right after a fresh sign-in, so Plaid data is refreshed then.
const JUST_SIGNED_IN_KEY = "emerald.just-signed-in";

async function waitForFidelitySync(jobId: string): Promise<SyncSummary> {
  for (let attempt = 0; attempt < 36; attempt += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 5000));
    const summary = await getFidelitySyncStatus(jobId);
    if (summary.status === "completed" || summary.status === "failed") return summary;
  }
  return {
    accounts: 0,
    securities: 0,
    holdings: 0,
    transactions: 0,
    warning: "The brokerage refresh is still running. Please check again shortly.",
    refresh_requested: true,
    consent_required_connections: [],
    job_id: jobId,
    status: "running"
  };
}

/** Remember, for the next page load only, that the person has just signed in. */
function markJustSignedIn() {
  try {
    window.sessionStorage.setItem(JUST_SIGNED_IN_KEY, "1");
  } catch {
    // Storage blocked: the daily refresh still keeps Plaid data current.
  }
}

/** Which of Emerald's own sign-in screens the current URL asks for, if they're enabled. */
function authModeFromPath(): AuthMode | null {
  if (!customSignInEnabled()) return null;
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path === "/sign-in") return "signIn";
  if (path === "/sign-up") return "signUp";
  return null;
}

function loadsRecurringHistory(accountType: string | null | undefined) {
  const normalizedType = (accountType ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
  return ["checking", "savings", "money_market", "credit", "credit_card"].includes(normalizedType);
}

function isCashEquivalentHolding(holding: { symbol: string; security_type: string }) {
  const symbol = holding.symbol.replace(/\*+$/, "").trim().toUpperCase();
  const securityType = holding.security_type.trim().toLowerCase().replace(/-/g, "_");
  return ["SPAXX", "FDRXX", "FCASH", "CORE", "CASH", "VMFXX", "SPRXX", "VMMXX", "FZDXX"].includes(symbol)
    || ["cash", "money_market"].includes(securityType);
}

function easternClock(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute"))
  };
}

/** Weekdays 9:25am to 4:30pm Eastern, with a margin around the US trading session. */
function usMarketMayBeOpen(now = new Date()) {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(now);
  if (weekday === "Sat" || weekday === "Sun") return false;
  const { minutes } = easternClock(now);
  return minutes >= 9 * 60 + 25 && minutes <= 16 * 60 + 30;
}

const views: { id: View; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "budgeting", label: "Budgeting", icon: PiggyBank },
  { id: "holdings", label: "Holdings", icon: WalletCards },
  { id: "activity", label: "Activity", icon: Activity }
  ,{ id: "fire", label: "FIRE", icon: ArrowUpRight }
  ,{ id: "subscriptions", label: "Subscriptions", icon: Repeat2 }
];

export default function App() {
  useEffect(() => { trackPageView(); }, []);
  useEffect(() => {
    if (!DEMO) return;
    document.title = "Live Demo — Emerald Workspace";
    document.body.classList.add("is-demo");
  }, []);
  const [dashboard, setDashboard] = useState<PortfolioDashboard>(emptyDashboard);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [activeView, setActiveView] = useState<View>("overview");
  const [performancePeriod, setPerformancePeriod] = useState<PerformancePeriod>("1m");
  const [overviewSelected, setOverviewSelected] = useState(true);
  // A full page refresh always starts from the consolidated Overview. Account
  // selection is an in-session navigation choice, not a refresh restore point.
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  // In-progress Plaid refresh status, shown in the header row (no layout shift).
  const [plaidStatus, setPlaidStatus] = useState<string | null>(null);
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
  const [comparisonStatements, setComparisonStatements] = useState<CheckingStatement[]>([]);
  const [comparisonMonthsByAccount, setComparisonMonthsByAccount] = useState<Record<string, string[]>>({});
  const [selectedCheckingStatementId, setSelectedCheckingStatementId] = useState<string | null>(null);
  const [portfolioCache, setPortfolioCache] = useState<PortfolioCache | null>(null);
  // The minute-by-minute price refresh replaces these objects even when no
  // account changed. Effects that load months, statements and transactions key
  // on this summary instead, so they only reload when accounts really change.
  const portfolioCacheRef = useRef(portfolioCache);
  portfolioCacheRef.current = portfolioCache;
  const hasPortfolioCache = portfolioCache !== null;
  const accountsKey = useMemo(
    () => (portfolioCache?.accounts ?? dashboard.accounts)
      .map((account) => `${account.id}:${account.account_type}:${account.updated_at ?? ""}`)
      .join("|"),
    [dashboard.accounts, portfolioCache]
  );
  const requiresAuth = authRequired() && !DEMO;
  const folderImports = supportsFolderImports();
  const [signedIn, setSignedIn] = useState(() => !requiresAuth || Boolean(getStoredIdToken()));
  const [authChecking, setAuthChecking] = useState(() => requiresAuth);
  const [authError, setAuthError] = useState<string | null>(null);
  // A newer build went live while this tab was open: reload straight away when
  // signed out; when signed in, offer a reload instead of interrupting.
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;
  // Remember the last email that signed in (password, Face ID or Google) so
  // "Sign in with Face ID" works next time without typing it.
  useEffect(() => {
    if (!signedIn || DEMO) return;
    const email = getSignedInEmail();
    if (email) rememberPasskeyEmail(email);
  }, [signedIn]);
  useEffect(
    () =>
      watchForNewVersion(() => {
        if (signedInRef.current) setUpdateAvailable(true);
        else window.location.reload();
      }),
    []
  );
  // Emerald's own sign-in screens live at /sign-in and /sign-up.
  const [authMode, setAuthMode] = useState<AuthMode | null>(() => authModeFromPath());
  useEffect(() => {
    const sync = () => setAuthMode(authModeFromPath());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const openAuth = (mode: AuthMode) => {
    const path = mode === "signIn" ? "/sign-in" : "/sign-up";
    // Ad scripts never run on sign-in screens: load them fresh, without the scripts.
    if (adScriptsLoaded()) {
      window.location.assign(path);
      return;
    }
    window.history.pushState({}, "", path);
    setAuthMode(mode);
  };
  // Count each time the sign-up screen opens, so the admin panel can show sign-ups started by source.
  useEffect(() => {
    if (authMode === "signUp") trackAnalyticsEvent("sign_up_started");
  }, [authMode]);
  const [accountWindowOpen, setAccountWindowOpen] = useState(false);
  const [accountSidebarOpen, setAccountSidebarOpen] = useState(true);
  // Phones show the account sidebar as a slide-out menu instead of a fixed column.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [accountSection, setAccountSection] = useState<AccountSection>("details");
  // Phones: show the section list first, then drill into a section (iOS Settings style).
  const [accountShowMenu, setAccountShowMenu] = useState(true);
  const [themeMode, setThemeMode] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "light";
    return window.localStorage.getItem(THEME_MODE_STORAGE_KEY) === "dark" ? "dark" : "light";
  });
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  // Record a login once per browser tab, so the admin page can show when each
  // user last signed in and how many signed in today.
  useEffect(() => {
    if (!signedIn || authChecking || !requiresAuth) return;
    const key = "emerald.login-recorded";
    const signIn = getSignInSessionKey() ?? "signed-in";
    try {
      if (window.sessionStorage.getItem(key) === signIn) return;
      window.sessionStorage.setItem(key, signIn);
    } catch {
      // Storage blocked: record anyway.
    }
    // A first-ever sign-in is a new account; the server credits it to this source.
    void recordLogin(sourceForSignUp()).catch(() => undefined);
  }, [authChecking, requiresAuth, signedIn]);
  // Admin tools follow the server's ANALYTICS_ADMIN_EMAILS setting.
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (!signedIn) {
      setIsAdmin(false);
      return;
    }
    let cancelled = false;
    fetchAdminStatus()
      .then((admin) => { if (!cancelled) setIsAdmin(admin); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    return () => { cancelled = true; };
  }, [signedIn]);
  const [billingInterval, setBillingInterval] = useState<"month" | "year">("month");
  const [subscriptionPlan, setSubscriptionPlan] = useState<"basic" | "plus" | "pro">("basic");
  const [planUsage, setPlanUsage] = useState<PlanUsage | null>(null);
  // Trial offer, trial end or renewal date, and whether Manage billing is available.
  const [billingDetails, setBillingDetails] = useState<BillingSubscription | null>(null);
  const [billingPortalBusy, setBillingPortalBusy] = useState(false);
  const [dataExportBusy, setDataExportBusy] = useState(false);
  const [aiAnalyses, setAiAnalyses] = useState<Record<string, PortfolioAIAnalysis>>({});
  const [plaidConsentConnections, setPlaidConsentConnections] = useState<SyncSummary["consent_required_connections"]>([]);
  const bootstrapStarted = useRef(false);
  const skipInitialActivityRefresh = useRef(true);
  // Each transaction load takes a number; only the newest may update the screen,
  // so a slow response for an earlier period never replaces the one clicked last.
  const transactionRequestId = useRef(0);
  const latestWatchedImportId = useRef<string | null>(null);
  const liveQuoteRefreshStartedAt = useRef(0);
  const isPublicSurface = requiresAuth && (authChecking || !signedIn);

  useLayoutEffect(() => {
    const appliedTheme = isPublicSurface ? "light" : themeMode;
    document.documentElement.dataset.theme = appliedTheme;
    document.body.dataset.theme = appliedTheme;
    if (!isPublicSurface) window.localStorage.setItem(THEME_MODE_STORAGE_KEY, themeMode);
  }, [isPublicSurface, themeMode]);

  const handleDataExport = useCallback(async () => {
    if (DEMO) return;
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
      trackAnalyticsEvent("report_exported");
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
      const checkout = await createBillingCheckout(planId, billingInterval, inAndroidApp() ? "android_app" : "web");
      rememberCheckoutPlan(planId, billingInterval, Boolean(checkout.trial));
      window.location.assign(checkout.url);
    } catch (error) {
      setAccountNotice(getErrorMessage(error));
    }
  }, [billingInterval]);

  // Stripe's billing portal: cancel (including during a free trial), change card, see invoices.
  const handleBillingPortal = useCallback(async () => {
    setAccountNotice(null);
    setBillingPortalBusy(true);
    try {
      const portal = await createBillingPortal();
      window.location.assign(portal.url);
    } catch (error) {
      setAccountNotice(getErrorMessage(error));
      setBillingPortalBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!requiresAuth) return;
    setIdentityTokenProvider(() => getIdentityToken());
    setIdentityTokenRefresher(() => forceRefreshIdentityToken());
    setAuthExpiredHandler(() => setSignedIn(false));
    return () => {
      setIdentityTokenRefresher(null);
      setAuthExpiredHandler(null);
    };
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
      // Imports, refreshes and deletions change charges; re-read them next time.
      clearSubscriptionsCache();
      const transactionFilters =
        activityPeriod === "monthly"
          ? { startDate: activityWindowStartDate(), endDate: todayDateKey(), limit: 10000 }
          : activityDateRange
            ? {
                startDate: activityDateRange.startDate,
                endDate: activityDateRange.endDate,
                limit: 10000
              }
            : { limit: 10000 };

      // Supersedes any period reload still in flight.
      transactionRequestId.current += 1;
      const batch = await fetchDashboardBatch();
      const transactionResults = await Promise.all([
        fetchTransactions(null, transactionFilters),
        ...batch.accounts.map((account) => fetchTransactions(
          account.id, loadsRecurringHistory(account.account_type) ? { limit: 10000 } : transactionFilters
        ))
      ]);
      // If a period is clicked meanwhile, the new cache re-runs the period reload
      // effect, which then loads the latest choice.

      const transactionsByKey: Record<string, Transaction[]> = {
        [ALL_INVESTMENTS_KEY]: filterInvestmentTransactions(transactionResults[0], batch.accounts)
      };
      batch.accounts.forEach((account, index) => {
        transactionsByKey[account.id] = transactionResults[index + 1];
      });

      const cache = createPortfolioCache(batch, transactionsByKey);
      setPortfolioCache(cache);

      const overviewRequest = accountId === null;
      const preferredAccountId = accountId && batch.accounts.some((account) => account.id === accountId)
        ? accountId
        : null;
      const resolvedAccountId = overviewRequest
        ? null
        : preferredAccountId ?? sortAccounts(batch.accounts)[0]?.id ?? null;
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
    const portfolioCache = portfolioCacheRef.current;
    if (!portfolioCache) {
      return;
    }

    const transactionFilters =
      activityPeriod === "monthly"
        ? { startDate: activityWindowStartDate(), endDate: todayDateKey(), limit: 10000 }
        : activityDateRange
          ? {
              startDate: activityDateRange.startDate,
              endDate: activityDateRange.endDate,
              limit: 10000
            }
          : { limit: 10000 };

    const requestId = ++transactionRequestId.current;
    const isLatest = () => requestId === transactionRequestId.current;
    const key = dashboardCacheKey(selectedAccountId);
    if (key === ALL_INVESTMENTS_KEY) {
      const allTransactions = await fetchTransactions(null, transactionFilters);
      if (!isLatest()) return;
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
      selectedAccountId, loadsRecurringHistory(account?.account_type) ? { limit: 10000 } : transactionFilters
    );
    if (!isLatest()) return;
    portfolioCache.transactions.set(selectedAccountId, accountTransactions);
    setTransactions(accountTransactions);
  }, [activityDateRange, activityPeriod, selectedAccountId]);

  const activityPeriodLabel = useMemo(() => {
    if (activityPeriod === "monthly" && selectedActivityMonth) {
      return formatMonthLabel(selectedActivityMonth);
    }
    return activityDateRange ? formatActivityPeriodRange(activityDateRange) : "";
  }, [activityDateRange, activityPeriod, selectedActivityMonth]);

  // The investment Activity table has no month picker, so it always shows the
  // account's full history; the selected month only drives checking views.
  const detailTransactions = useMemo(() => (
    selectedAccountId
      ? transactions.filter((transaction) => transaction.account_id === selectedAccountId)
      : transactions
  ), [selectedAccountId, transactions]);

  const selectedAccountTransactions = useMemo(
    () => selectedAccountId
      ? transactions.filter((transaction) => transaction.account_id === selectedAccountId)
      : transactions,
    [selectedAccountId, transactions]
  );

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

  const refreshFromPlaid = useCallback(async (options: { quiet?: boolean } = {}) => {
    setPlaidStatus("Requesting the latest investment values from Plaid…");
    try {
      // A manual refresh satisfies the same daily/post-close refresh window
      // used by the automatic freshness check. Mark it before the portfolio
      // reload so the cache update cannot immediately start another refresh.
      const nowEastern = easternClock();
      const afterMarketClose = nowEastern.minutes >= 16 * 60 + 30;
      window.localStorage.setItem(
        PLAID_REFRESH_REQUEST_KEY,
        `${nowEastern.dateKey}:${afterMarketClose ? "post-close" : "daily"}`
      );
      let summary = await syncFidelity(true);
      if (summary.job_id && summary.status !== "completed") {
        setPlaidStatus("Plaid is updating your holdings. This can take up to two minutes…");
        summary = await waitForFidelitySync(summary.job_id);
      }
      if (summary.consent_required_connections.length > 0) {
        setPlaidConsentConnections(summary.consent_required_connections);
        setConnectAccountsOpen(true);
        setLaunchNotice("Plaid needs updated investment access before it can retrieve the latest values.");
        return;
      }
      await refresh(selectedAccountId);
      // Automatic refreshes finish silently unless Plaid reported a problem;
      // the manual refresh button still confirms success.
      if (summary.warning || !options.quiet) setLaunchNotice(summary.warning || "Latest holdings loaded from Plaid.");
    } catch (refreshError) {
      window.localStorage.removeItem(PLAID_REFRESH_REQUEST_KEY);
      // The automatic refresh after sign-in fails quietly (for example on a plan
      // without Plaid); the refresh button still reports problems.
      if (!options.quiet) setError(getErrorMessage(refreshError));
    } finally {
      setPlaidStatus(null);
    }
  }, [refresh, selectedAccountId]);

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

      // Runs alongside the portfolio load instead of delaying it. Fail closed:
      // Plaid access remains unavailable until billing status is known.
      void fetchBillingSubscription()
        .then((subscription) => {
          setSubscriptionPlan(subscription.effective_plan_id ?? subscription.plan_id);
          setBillingDetails(subscription);
        })
        .catch(() => setSubscriptionPlan("basic"));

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
      const nextAccountType = portfolioCache?.accounts.find((account) => account.id === accountId)?.account_type?.toLowerCase().replace(/[ -]+/g, "_");
      if (["checking", "savings", "money_market", "credit", "credit_card", "mortgage", "student_loan", "auto_loan", "commercial_loan", "consumer_loan", "home_equity_loan", "line_of_credit", "commercial_line_of_credit", "home_equity"].includes(nextAccountType ?? "")) {
        // FIRE is shared across accounts, so stay on it; other tabs fall back to Overview.
        setActiveView((current) => (current === "fire" ? "fire" : "overview"));
      }
      setSelectedCheckingStatementId(null);
      setSelectedActivityMonth(null);
      setSelectedAccountId(accountId);
      // A newly chosen account opens at the top of its page.
      window.scrollTo({ top: 0, behavior: "auto" });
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

  // Phones: drag the accounts panel open from the left edge (and closed again),
  // and drag a settings category off from the left edge to go back. Both follow
  // the finger.
  useEdgeSwipes({
    enabled: signedIn,
    navOpen: mobileNavOpen,
    setNavOpen: setMobileNavOpen,
    settingsCanGoBack: accountWindowOpen && !accountShowMenu,
    onSettingsBack: () => setAccountShowMenu(true),
    settingsCanClose: accountWindowOpen && accountShowMenu,
    onSettingsClose: () => setAccountWindowOpen(false)
  });

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileNavOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const handleOverviewChange = useCallback(() => {
    setOverviewSelected(true);
    setActiveView("overview");
    setSelectedCheckingStatementId(null);
    setSelectedActivityMonth(null);
    setSelectedAccountId(null);
    window.scrollTo({ top: 0, behavior: "auto" });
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
    // Like day, quarter and year, Monthly starts on the current month (or the
    // latest month with activity) rather than "All".
    if (period === "monthly") {
      const currentMonth = todayDateKey().slice(0, 7);
      const month = availableActivityMonths.some((option) => option.id === currentMonth)
        ? currentMonth
        : availableActivityMonths[0]?.id ?? null;
      if (month) handleActivityMonthChange(month);
    }
  };

  const customRange = useMemo<ActivityDateRange | null>(() => (
    customStartDate && customEndDate
      ? { startDate: customStartDate, endDate: customEndDate }
      : null
  ), [customEndDate, customStartDate]);

  const handleActivityMonthChange = (month: string | null) => {
    setSelectedActivityMonth(month);
    if (!isCreditCardView) {
      const matchingStatement = month
        ? checkingStatements.find((statement) => statement.period_end.startsWith(month))
        : null;
      setSelectedCheckingStatementId(matchingStatement?.id ?? null);
    } else {
      setSelectedCheckingStatementId(null);
    }
  };

  // The month list stays loaded whatever period is chosen, so switching back to
  // Monthly opens on a month at once instead of briefly showing every month.
  useEffect(() => {
    // Signed-out visitors (the home page) have no activity to load.
    if (!signedIn || authChecking) return;
    let cancelled = false;
    void fetchActivityMonths(selectedAccountId)
      .then((months) => {
        if (!cancelled) setAvailableActivityMonths(months);
      })
      .catch(() => {
        if (!cancelled) setAvailableActivityMonths([]);
      });
    return () => {
      cancelled = true;
    };
  }, [accountsKey, authChecking, selectedAccountId, signedIn]);

  // "Monthly" always means one calendar month: keep a valid choice, otherwise
  // open on the current month (or the latest with activity) rather than
  // silently totalling every month together. Other periods have no month.
  useEffect(() => {
    if (activityPeriod !== "monthly") {
      setSelectedActivityMonth(null);
      return;
    }
    if (availableActivityMonths.length === 0) return;
    setSelectedActivityMonth((current) => {
      if (current && availableActivityMonths.some((month) => month.id === current)) return current;
      const currentMonth = todayDateKey().slice(0, 7);
      return availableActivityMonths.some((month) => month.id === currentMonth)
        ? currentMonth
        : availableActivityMonths[0]?.id ?? null;
    });
  }, [activityPeriod, availableActivityMonths]);

  useEffect(() => {
    const account = selectedAccountId
      ? dashboard.accounts.find((item) => item.id === selectedAccountId)
      : null;
    const normalizedType = account?.account_type?.trim().toLowerCase().replace(/[ -]+/g, "_");
    if (!["checking", "savings", "money_market", "credit", "credit_card", "mortgage", "student_loan", "auto_loan", "commercial_loan", "consumer_loan", "home_equity_loan", "line_of_credit", "commercial_line_of_credit", "home_equity"].includes(normalizedType ?? "")) {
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
          current && statements.some((statement) => statement.id === current)
            ? current
            : null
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when accounts change
  }, [accountsKey, selectedAccountId]);

  useEffect(() => {
    const accounts = (portfolioCacheRef.current?.accounts ?? dashboard.accounts).filter((account) => {
      const type = account.account_type.trim().toLowerCase().replace(/[ -]+/g, "_");
      return ["checking", "savings", "money_market", "credit", "credit_card"].includes(type);
    });
    if (!accounts.length) {
      setComparisonStatements([]);
      setComparisonMonthsByAccount({});
      return;
    }
    let cancelled = false;
    void Promise.all(accounts.map(async (account) => {
      const [statements, months] = await Promise.all([
        fetchCheckingStatements(account.id).catch(() => []),
        fetchActivityMonths(account.id).catch(() => [])
      ]);
      return { accountId: account.id, statements, months: months.map((month) => month.id) };
    }))
      .then((results) => {
        if (cancelled) return;
        setComparisonStatements(results.flatMap((result) => result.statements));
        setComparisonMonthsByAccount(Object.fromEntries(results.map((result) => [result.accountId, result.months])));
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when accounts change
  }, [accountsKey]);

  useEffect(() => {
    if (skipInitialActivityRefresh.current) {
      skipInitialActivityRefresh.current = false;
      return;
    }
    if (!hasPortfolioCache) {
      return;
    }
    void reloadTransactionsForCurrentView();
  }, [accountsKey, activityDateRange, activityPeriod, hasPortfolioCache, reloadTransactionsForCurrentView]);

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
          const returningFromSignIn = new URLSearchParams(window.location.search).has("code");
          const ok = await completeCognitoRedirect();
          if (ok && returningFromSignIn) markJustSignedIn();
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

      // Runs alongside the portfolio load instead of delaying it. Fail closed:
      // Plaid access remains unavailable until billing status is known.
      void fetchBillingSubscription()
        .then((subscription) => {
          setSubscriptionPlan(subscription.effective_plan_id ?? subscription.plan_id);
          setBillingDetails(subscription);
        })
        .catch(() => setSubscriptionPlan("basic"));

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
          setLaunchNotice(importFeedback.notice);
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
    if (!signedIn || !portfolioCache) return;

    const currentCache = portfolioCache;
    let cancelled = false;
    let refreshing = false;

    async function refreshLiveQuotes() {
      if (refreshing) return;
      refreshing = true;
      liveQuoteRefreshStartedAt.current = Date.now();
      try {
        const batch = await fetchDashboardBatch();
        if (cancelled) return;

        const nextCache: PortfolioCache = {
          accounts: batch.accounts,
          dashboards: new Map(Object.entries(batch.dashboards)),
          transactions: currentCache.transactions
        };
        setPortfolioCache(nextCache);
        setDashboard(
          nextCache.dashboards.get(dashboardCacheKey(selectedAccountId)) ?? emptyDashboard
        );
      } catch {
        // Live quote refresh is best effort; keep the last valid dashboard visible.
      } finally {
        refreshing = false;
      }
    }

    // Refresh immediately so a newly opened page does not keep showing the
    // previous day's snapshot until the first interval fires. The ref avoids
    // re-triggering this immediately when the refreshed cache updates state.
    if (Date.now() - liveQuoteRefreshStartedAt.current >= 30_000) {
      void refreshLiveQuotes();
    }
    // Prices only move while the market is open, and nobody sees a hidden tab:
    // skip those refreshes, then catch up once when the tab is shown again.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && usMarketMayBeOpen()) void refreshLiveQuotes();
    }, LIVE_QUOTE_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - liveQuoteRefreshStartedAt.current >= LIVE_QUOTE_REFRESH_MS) {
        void refreshLiveQuotes();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [portfolioCache, selectedAccountId, signedIn]);

  // Right after signing in, pull the latest data Plaid holds for linked
  // accounts. Runs before the daily check below and marks today's refresh
  // window, so the two never run together.
  useEffect(() => {
    if (!signedIn || !portfolioCache) return;
    let justSignedIn = false;
    try {
      justSignedIn = window.sessionStorage.getItem(JUST_SIGNED_IN_KEY) === "1";
      window.sessionStorage.removeItem(JUST_SIGNED_IN_KEY);
    } catch {
      justSignedIn = false;
    }
    if (!justSignedIn) return;
    const hasPlaidAccounts = [...portfolioCache.dashboards.values()].some((candidate) =>
      candidate.accounts.some((account) => accountSourceLabel(account.provider) === "Plaid")
    );
    if (hasPlaidAccounts) void refreshFromPlaid({ quiet: true });
  }, [portfolioCache, refreshFromPlaid, signedIn]);

  useEffect(() => {
    if (!signedIn || !portfolioCache) return;

    const today = todayDateKey();
    const nowEastern = easternClock();
    const afterMarketClose = nowEastern.minutes >= 16 * 60 + 30;
    const hasStaleInvestments = [...portfolioCache.dashboards.values()].some((candidate) =>
      candidate.holdings.some((holding) => !isCashEquivalentHolding(holding))
      && candidate.last_updated_at
      && !candidate.last_updated_at.startsWith(today)
    );
    const hasPreCloseSnapshot = afterMarketClose && [...portfolioCache.dashboards.values()].some((candidate) => {
      if (!candidate.last_updated_at || !candidate.holdings.some((holding) => !isCashEquivalentHolding(holding))) {
        return false;
      }
      const updatedEastern = easternClock(new Date(candidate.last_updated_at));
      return updatedEastern.dateKey === nowEastern.dateKey && updatedEastern.minutes < 16 * 60 + 30;
    });
    const refreshWindow = `${nowEastern.dateKey}:${afterMarketClose ? "post-close" : "daily"}`;
    if (
      (!hasStaleInvestments && !hasPreCloseSnapshot)
      || window.localStorage.getItem(PLAID_REFRESH_REQUEST_KEY) === refreshWindow
    ) {
      return;
    }

    window.localStorage.setItem(PLAID_REFRESH_REQUEST_KEY, refreshWindow);
    setPlaidStatus("Requesting the latest investment values from Plaid…");
    void syncFidelity(true)
      .then(async (summary) => {
        if (summary.job_id && summary.status !== "completed") {
          summary = await waitForFidelitySync(summary.job_id);
        }
        if (summary.consent_required_connections.length > 0) {
          setPlaidConsentConnections(summary.consent_required_connections);
          setConnectAccountsOpen(true);
          setLaunchNotice("Plaid needs updated investment access before it can retrieve the latest values.");
          return;
        }
        await refresh(selectedAccountId);
        if (summary.warning) setLaunchNotice(summary.warning);
      })
      .catch(() => {
        window.localStorage.removeItem(PLAID_REFRESH_REQUEST_KEY);
      })
      .finally(() => setPlaidStatus(null));
  }, [portfolioCache, refresh, selectedAccountId, signedIn]);

  useEffect(() => {
    if (selectedAccountId && !dashboard.accounts.some((account) => account.id === selectedAccountId)) {
      setSelectedAccountId(null);
    }
  }, [dashboard.accounts, selectedAccountId]);

  const dailyGainTone = signedToneClass(dashboard.total_daily_gain_loss.amount);
  const liveUnrealizedGain = dashboard.total_unrealized_gain_loss;
  const liveUnrealizedGainPercent = dashboard.total_unrealized_gain_loss_percent;
  const lastUpdated = useMemo(() => formatDate(dashboard.last_updated_at), [dashboard.last_updated_at]);
  const selectedAccountLabel = useMemo(() => {
    if (!selectedAccountId) {
      return null;
    }
    const account = dashboard.accounts.find((item) => item.id === selectedAccountId);
    return account ? formatAccountLabel(account) : null;
  }, [dashboard.accounts, selectedAccountId]);

  const tabAccounts = portfolioCache?.accounts ?? dashboard.accounts;
  const comparisonAccounts = useMemo(
    () => tabAccounts.filter((account) => {
      const type = account.account_type.trim().toLowerCase().replace(/[ -]+/g, "_");
      return ["checking", "savings", "money_market", "credit", "credit_card"].includes(type);
    }),
    [tabAccounts]
  );
  const comparisonTransactions = useMemo(
    () => comparisonAccounts.flatMap((account) => portfolioCache?.transactions.get(account.id) ?? []),
    [comparisonAccounts, portfolioCache]
  );
  const plaidAccountCount = tabAccounts.filter((account) => accountSourceLabel(account.provider) === "Plaid").length;
  const plaidAccountLimit = subscriptionPlan === "plus" ? 2 : subscriptionPlan === "pro" ? 6 : null;
  // Fresh usage counts ("3 of 5 imports this month") whenever the plans screen opens.
  useEffect(() => {
    if (!accountWindowOpen || accountSection !== "subscription" || !signedIn) return;
    let cancelled = false;
    void fetchBillingSubscription()
      .then((subscription) => {
        if (cancelled) return;
        setSubscriptionPlan(subscription.effective_plan_id ?? subscription.plan_id);
        setPlanUsage(subscription.usage ?? null);
        setBillingDetails(subscription);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [accountWindowOpen, accountSection, signedIn]);

  const openPlans = () => {
    setAccountNotice(null);
    setAccountSection("subscription");
    setAccountShowMenu(false);
    setAccountWindowOpen(true);
  };
  // A "Compare plans" link from a plan-limit email opens the plans screen once signed in.
  useEffect(() => {
    if (signedIn && !DEMO && takePlansRequest()) openPlans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);
  // In the Google Play app, payment happens on the website (see lib/androidApp.ts).
  const androidApp = inAndroidApp();
  const [externalPaymentPlan, setExternalPaymentPlan] = useState<"plus" | "pro" | null>(null);
  const overviewAccountList = overviewAccounts(tabAccounts);
  const investmentAccountIds = useMemo(
    () => new Set(investmentAccounts(overviewAccountList).map((account) => account.id)),
    [overviewAccountList]
  );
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
    // Respect any account the user chose (checking included). Only fall back,
    // preferring an investment account, when nothing valid is selected.
    const resolvedAccountId = candidateAccount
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
  const plaidStatusAllowed = shouldShowPlaidRefreshStatus({
    demo: DEMO,
    plan: subscriptionPlan,
    accounts: tabAccounts,
    selectedAccountId
  });
  const plaidStatusDisplay = useMinimumVisibleMessage(plaidStatusAllowed ? plaidStatus : null, 1000);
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
  const normalizedSelectedAccountType = (selectedAccount?.account_type ?? "")
    .trim()
    .toLowerCase()
    .replace(/[ -]+/g, "_");
  const isCreditCardView = ["credit", "credit_card"].includes(normalizedSelectedAccountType);
  const isLiabilityView = ["mortgage", "student_loan", "auto_loan", "commercial_loan", "consumer_loan", "home_equity_loan", "line_of_credit", "commercial_line_of_credit", "home_equity"].includes(normalizedSelectedAccountType);
  const accountIsChecking = !isCreditCardView && !isLiabilityView && (["checking", "savings", "money_market"].includes(normalizedSelectedAccountType) || cashOnlyManualAccount);
  const isActivityAccountView = accountIsChecking || isCreditCardView || isLiabilityView;
  // Savings and money-market accounts get their own view: no budgeting, subscriptions or spending categories.
  const isSavingsView = accountIsChecking && ["savings", "money_market"].includes(normalizedSelectedAccountType);
  // Subscriptions come from spending accounts: one checking/card account, or all of them on the overview.
  const subscriptionAccounts = useMemo(() => {
    const isSpending = (account: Account) => {
      const type = account.account_type.trim().toLowerCase().replace(/[ -]+/g, "_");
      return ["checking", "credit", "credit_card"].includes(type);
    };
    if (overviewSelected) return overviewAccountList.filter(isSpending);
    return selectedAccount && (accountIsChecking || isCreditCardView) ? [selectedAccount] : [];
  }, [overviewSelected, overviewAccountList, selectedAccount, accountIsChecking, isCreditCardView]);
  const canViewSubscriptions = subscriptionAccounts.length > 0;
  useEffect(() => {
    if (activeView === "subscriptions" && !canViewSubscriptions) setActiveView("overview");
  }, [activeView, canViewSubscriptions]);
  const isCheckingView = isActivityAccountView;
  const activityAccountKind = isCreditCardView ? "credit_card" : isLiabilityView ? "liability" : "checking";
  const investedHoldings = dashboard.holdings.filter(
    (holding) => !isCashEquivalentHolding(holding)
  );
  const holdingsByAccount = useMemo(() => {
    const groups = new Map<string, { accountName: string; holdings: typeof dashboard.holdings }>();
    dashboard.holdings
      .filter((holding) => investmentAccountIds.has(holding.account_id))
      .forEach((holding) => {
      const group = groups.get(holding.account_id);
      if (group) {
        group.holdings.push(holding);
      } else {
        groups.set(holding.account_id, {
          accountName: holding.account_name,
          holdings: [holding]
        });
      }
      });
    return [...groups.values()].sort((left, right) => left.accountName.localeCompare(right.accountName));
  }, [dashboard.holdings, investmentAccountIds]);
  const investmentAccountValue = useMemo(() => {
    const accountDashboards = portfolioCache?.dashboards;
    if (accountDashboards) {
      return [...investmentAccountIds].reduce(
        (total, accountId) => total + (accountDashboards.get(accountId)?.total_market_value.amount ?? 0),
        0
      );
    }
    return dashboard.holdings
      .filter((holding) => investmentAccountIds.has(holding.account_id))
      .reduce((total, holding) => total + holding.market_value.amount, 0);
  }, [dashboard.holdings, investmentAccountIds, portfolioCache]);
  const investmentMoney = {
    amount: selectedAccount?.account_type === "checking"
      ? 0
      : overviewSelected
        ? investmentAccountValue
        : investedHoldings.reduce((total, holding) => total + holding.market_value.amount, 0),
    currency: dashboard.total_market_value.currency
  };
  const checkingOnlyValue = overviewAccountList
    .filter((account) => account.account_type === "checking")
    .reduce((total, account) => total + (account.balance_current?.amount ?? 0), 0);
  const savingsAccountsOnOverview = overviewAccountList.filter((account) => ["savings", "money_market"].includes(account.account_type));
  const savingsValue = savingsAccountsOnOverview.reduce((total, account) => total + (account.balance_current?.amount ?? 0), 0);
  // Total cash for the portfolio total; checking and savings are shown as separate cards.
  const checkingCashValue = checkingOnlyValue + savingsValue;
  const creditCardBalance = overviewAccountList
    .filter((account) => ["credit", "credit_card"].includes(account.account_type))
    .reduce((total, account) => total + (account.balance_current?.amount ?? 0), 0);
  const totalBalanceMoney = {
    amount: dashboard.total_market_value.amount
      + (overviewSelected ? checkingCashValue : 0),
    currency: dashboard.total_market_value.currency
  };
  const visibleViews = isSavingsView
    ? views.filter((view) => view.id === "overview" || view.id === "fire")
    : isActivityAccountView
    ? views.filter((view) => view.id === "overview" || view.id === "budgeting" || view.id === "fire" || (view.id === "subscriptions" && canViewSubscriptions))
    : views.filter((view) => view.id !== "subscriptions" || (overviewSelected && canViewSubscriptions));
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
    const result = await analyzePortfolio(selectedAccountId, getBudgetForAI());
    setAiAnalyses((current) => ({ ...current, [aiScopeKey]: result }));
    return result;
  }, [aiAnalyses, aiScopeKey, selectedAccountId]);

  const publicPath = window.location.pathname.replace(/\/$/, "") as "/terms" | "/privacy" | "/cookies" | "/security" | "/admin/analytics" | typeof LANDING_PATH | "";
  const seoPage = seoPageFor(publicPath);
  if (seoPage) {
    return <SeoPage page={seoPage} />;
  }
  if (publicPath === "/security") {
    return <SecurityPolicyPage />;
  }
  if ((publicPath as string) === "/unsubscribe") {
    return <UnsubscribePage />;
  }
  if ((publicPath as string) === DELETE_ACCOUNT_PATH) {
    return <DeleteAccountPage />;
  }
  if (["/terms", "/privacy", "/cookies"].includes(publicPath)) {
    return <LegalPage kind={publicPath.slice(1) as "terms" | "privacy" | "cookies"} />;
  }

  // The brand link in the workspace header leads here, so signed-in users can see the landing page.
  if (publicPath === LANDING_PATH && !authChecking) {
    return (
      <PublicLanding
        onSignIn={() => { window.location.assign("/"); }}
        onSignUp={() => { window.location.assign("/"); }}
        onOpenApp={signedIn && !DEMO ? () => { window.location.assign("/"); } : undefined}
      />
    );
  }

  if (publicPath === "/admin/analytics" && !authChecking && signedIn) {
    return <AdminAnalyticsPage onBack={() => { window.location.assign("/"); }} />;
  }

  if (requiresAuth && (authChecking || !signedIn)) {
    if (authChecking) {
      return (
        <div className="flex min-h-screen items-center justify-center">
          <LoadingPanel message="Checking your session..." />
        </div>
      );
    }
    // The installed (home-screen) app has no landing page: it opens on sign-in.
    const installedApp = customSignInEnabled() && runningAsInstalledApp();
    // A failed sign-in (for example a Google error) opens sign-in with the reason shown.
    if (authMode || installedApp || (authError && customSignInEnabled())) {
      const mode = authMode ?? "signIn";
      return (
        <AuthScreen
          key={mode}
          initialMode={mode}
          initialError={authError}
          // Reload so the normal start-up path loads the new session and data.
          onSignedIn={({ newAccount }) => {
            markJustSignedIn();
            // A new account is reported to ad platforms from /welcome (only with consent).
            window.location.replace(newAccount && queueConversion({ kind: "sign_up" }) ? WELCOME_PATH : "/");
          }}
          onExit={installedApp ? undefined : () => {
            window.history.pushState({}, "", "/");
            setAuthMode(null);
          }}
        />
      );
    }
    return (
      <PublicLanding
        onSignIn={() => {
          if (customSignInEnabled()) openAuth("signIn");
          else void loginWithCognito();
        }}
        onSignUp={() => {
          if (customSignInEnabled()) openAuth("signUp");
          else void signupWithCognito();
        }}
        onGoogle={googleSignInEnabled() ? () => { void loginWithGoogle(); } : undefined}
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
      dateSelector={
        <ActivityDateSelector
          period={activityPeriod}
          selection={{
            availableMonths: availableActivityMonths,
            selectedMonth: selectedActivityMonth,
            onSelectMonth: handleActivityMonthChange,
            selectedDate: selectedActivityDate,
            onSelectDate: setSelectedActivityDate,
            selectedQuarter: selectedActivityQuarter,
            onSelectQuarter: setSelectedActivityQuarter,
            selectedYear: selectedActivityYear,
            onSelectYear: setSelectedActivityYear
          }}
        />
      }
      // On wide screens the statement panel beside the activity holds the picker.
      dateSelectorCompactOnly={(isCheckingView || isCreditCardView) && (!isSavingsView || checkingStatements.length > 0)}
    />
  );

  const reconciliationPanel = isCheckingView || isCreditCardView ? (
    <CheckingReconciliationPanel
      transactions={selectedAccountTransactions}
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
      accountKind={activityAccountKind}
      exactStatementPeriod={isCreditCardView}
    />
  ) : null;

  const checkingOverviewPanel = isCheckingView ? (
    <CheckingActivityPanel
      accountId={selectedAccountId}
      transactions={selectedAccountTransactions}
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
      accountId={selectedAccountId}
      transactions={selectedAccountTransactions}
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

  const currentAccountBalance = selectedAccount?.balance_current?.amount ?? dashboard.cash_value.amount;
  const liabilityDetails = selectedAccount?.liability_details?.details as {
    minimum_payment_amount?: number | string | null;
    next_payment_due_amount?: number | string | null;
    next_payment_due_date?: string | null;
    is_overdue?: boolean | null;
  } | undefined;

  const creditCardTransactionsPanel = isCreditCardView ? (
    <CheckingActivityPanel
      accountId={selectedAccountId}
      transactions={selectedAccountTransactions}
      currentBalance={Math.abs(currentAccountBalance)}
      periodLabel={activityPeriodLabel}
      activityPeriod={activityPeriod}
      selectedMonth={selectedActivityMonth}
      selectedDate={selectedActivityDate}
      selectedQuarter={selectedActivityQuarter}
      onSelectMonth={setSelectedActivityMonth}
      onSelectDate={setSelectedActivityDate}
      selectedYear={selectedActivityYear}
      onSelectQuarter={setSelectedActivityQuarter}
      onSelectYear={setSelectedActivityYear}
      statements={checkingStatements}
      selectedStatementId={selectedCheckingStatementId}
      onSelectStatement={handleStatementChange}
      periodSelector={periodSelector}
      customRange={customRange}
      showTransactions={true}
      showAnalysis={true}
      showSpendingChart={false}
      accountKind="credit_card"
      exactStatementPeriod={true}
      onCategorizeTransaction={categorizeTransaction}
    />
  ) : null;

  return (
    <div className={`midas-workspace min-h-screen ${themeMode === "light" ? "theme-light" : "theme-dark"}`}>
      <header className="midas-header border-b border-ink-200 bg-ink-50/95 backdrop-blur">
        <div className="relative flex w-full items-center justify-between gap-5 px-4 py-4">
          {DEMO ? (
            <div
              className="demo-header-pill"
              role="note"
              title="This demo uses fake sample data. Nothing you change is saved or seen by anyone else, and refreshing restarts it."
            >
              <span className="demo-header-pill-dot" aria-hidden="true" />
              <strong>Demo</strong>
              <span className="demo-header-pill-text">Fake sample data · resets on refresh</span>
            </div>
          ) : null}
          <div className="flex min-w-0 items-center gap-4">
            {!loading ? (
              <button
                type="button"
                className="mobile-nav-button"
                aria-label="Open accounts menu"
                aria-expanded={mobileNavOpen}
                aria-controls="portfolio-accounts-nav"
                onClick={() => setMobileNavOpen(true)}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
            ) : null}
            <a
              className="app-brand-link flex min-w-0 items-center gap-4"
              href={DEMO ? "/" : LANDING_PATH}
              aria-label="Emerald home page"
            >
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
            </a>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="secondary-button header-plans-button"
              onClick={openPlans}
              title="View plans"
            >
              <WalletCards size={17} aria-hidden="true" />
              <span>View plans</span>
            </button>
            {/* Exports are per account, so the button only appears on an individual account. */}
            {!overviewSelected ? <DataExportButton
              accounts={tabAccounts}
              selectedAccountId={selectedAccountId}
              dashboard={dashboard}
              portfolioCache={portfolioCache}
              analysis={aiAnalyses[aiScopeKey] ?? null}
              onGenerateAnalysis={generateAIAnalysis}
              plan={subscriptionPlan}
              demo={DEMO}
              onUpgrade={openPlans}
              disabled={loading || !hasRealAccounts || !selectedAccountId}
              onNotice={(message) => {
                setError(null);
                setLaunchNotice(message);
              }}
              onError={(message) => {
                setLaunchNotice(null);
                setError(message);
              }}
            /> : null}
            <button
              className="icon-button"
              onClick={() => void refreshFromPlaid()}
              disabled={loading}
              title="Refresh investment values from Plaid"
              aria-label="Refresh investment values from Plaid"
            >
              <RefreshCw size={18} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
            </button>
            <div className="relative z-[70]">
                <button
                  className="icon-button"
                  onClick={() => {
                    setAccountSection("details");
                    setAccountNotice(null);
                    setAccountShowMenu(true);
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
        {!loading && hasRealAccounts ? (
          <div className="portfolio-header-context flex items-center justify-between gap-5 border-t border-ink-200/50 px-4 py-2.5">
            <div className="min-w-0">
              <h2 className="truncate whitespace-nowrap font-serif text-2xl font-bold text-ink-900 sm:text-3xl">
                {overviewSelected ? "Portfolio Overview" : selectedAccountLabel ?? "Account"}
              </h2>
            </div>
            <nav className="header-primary-nav flex shrink-0 gap-1 p-1" aria-label="Primary portfolio navigation">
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
          </div>
        ) : null}
      </header>

      {!loading ? (
        <aside
          id="portfolio-accounts-nav"
          className={`app-account-sidebar ${accountSidebarOpen ? "is-open" : "is-collapsed"}${mobileNavOpen ? " is-mobile-open" : ""}`}
          aria-label="Portfolio accounts"
        >
          <button
            type="button"
            className="mobile-nav-close"
            aria-label="Close accounts menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <div className="app-account-sidebar-top">
            <p className="account-filter-eyebrow">Portfolio view</p>
            <button
              type="button"
              className={`app-account-sidebar-overview account-tab ${overviewSelected ? "ui-active" : ""}`}
              aria-current={overviewSelected ? "page" : undefined}
              onClick={() => { handleOverviewChange(); setMobileNavOpen(false); }}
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
                onClick={() => setAccountSidebarOpen(true)}
              >
                <span className="app-account-sidebar-toggle-label">Accounts</span>
              </button>
              <button
                type="button"
                className="app-account-sidebar-add"
                aria-label="Link a new account"
                title="Link a new account"
                onClick={() => { setConnectAccountsOpen(true); setMobileNavOpen(false); }}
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
                onChange={(accountId) => { handleAccountChange(accountId); setMobileNavOpen(false); }}
              />
            </div>
          ) : null}
          {isAdmin ? (
            <button
              type="button"
              className="app-admin-analytics-button"
              onClick={() => { window.location.assign("/admin/analytics"); }}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Admin analytics</span>
            </button>
          ) : null}
        </aside>
      ) : null}
      {mobileNavOpen ? (
        <div className="mobile-nav-backdrop" aria-hidden="true" onClick={() => setMobileNavOpen(false)} />
      ) : null}
      {signedIn && !DEMO ? <ConsentGate onSignOut={() => logoutWithCognito()} /> : null}
      {SHOW_WELCOME_QUESTIONS && signedIn && !DEMO ? <WelcomeSurvey /> : null}
      {DEMO ? (
        <div className="demo-banner" role="status">
          <span><strong>Demo</strong> <span className="demo-banner-detail">Fake sample data · Emerald AI is off · refreshing restarts the demo</span><span className="demo-banner-short">Fake data</span></span>
          <a className="demo-banner-primary" href="/sign-up"><span className="demo-banner-wide">Create a free account</span><span className="demo-banner-narrow">Sign up free</span></a>
          <a className="demo-banner-exit" href="/">Exit demo</a>
        </div>
      ) : null}
      {updateAvailable ? (
        <div className="update-banner" role="status">
          <span>A new version of Emerald is available.</span>
          <button type="button" onClick={() => window.location.reload()}>Reload</button>
          <button type="button" className="update-banner-dismiss" onClick={() => setUpdateAvailable(false)} aria-label="Dismiss">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {accountWindowOpen ? (
        <div className="account-modal-backdrop" role="presentation" onClick={() => setAccountWindowOpen(false)}>
          <section
            className={`account-settings-window ${accountShowMenu ? "show-menu" : "show-section"}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-window-title"
            onClick={(event) => event.stopPropagation()}
          >
            <aside className="account-settings-sidebar">
              <div className="account-mobile-header">
                <h2>Account</h2>
                <button type="button" onClick={() => setAccountWindowOpen(false)}>Done</button>
              </div>
              <div className="account-sidebar-profile">
                <div className="min-w-0">
                  <p>Account</p>
                  <span>{accountEmail() ?? "Signed-in account"}</span>
                </div>
              </div>
              <nav className="account-sidebar-nav" aria-label="Account settings sections">
                <button type="button" className={accountSection === "details" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountShowMenu(false); setAccountSection("details"); }}>
                  <UserRound size={17} aria-hidden="true" /> Account Details <ChevronRight className="account-nav-chevron" size={17} aria-hidden="true" />
                </button>
                <button type="button" className={accountSection === "privacy" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountShowMenu(false); setAccountSection("privacy"); }}>
                  <CircleHelp size={17} aria-hidden="true" /> Data &amp; Privacy <ChevronRight className="account-nav-chevron" size={17} aria-hidden="true" />
                </button>
                <button type="button" className={accountSection === "subscription" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountShowMenu(false); setAccountSection("subscription"); }}>
                  <WalletCards size={17} aria-hidden="true" /> Manage Subscription <ChevronRight className="account-nav-chevron" size={17} aria-hidden="true" />
                </button>
                <button type="button" className={accountSection === "interface" ? "active" : ""} onClick={() => { setAccountNotice(null); setAccountShowMenu(false); setAccountSection("interface"); }}>
                  {themeMode === "light" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />} User Interface <ChevronRight className="account-nav-chevron" size={17} aria-hidden="true" />
                </button>
              </nav>
              <button type="button" className="account-sidebar-signout" onClick={signOut}>
                <ArrowUpRight size={17} aria-hidden="true" /> {DEMO ? "Exit demo" : "Sign out"}
              </button>
            </aside>
            <div className="account-settings-content">
              <div className="account-settings-titlebar">
                <button type="button" className="account-mobile-back" onClick={() => setAccountShowMenu(true)}>
                  <ChevronLeft size={20} aria-hidden="true" /> Account
                </button>
                <div>
                  <p className="account-modal-eyebrow">Emerald account</p>
                  <h2 id="account-window-title">
                    {accountSection === "details" ? "Account Details" : accountSection === "privacy" ? "Data & Privacy" : accountSection === "subscription" ? "Manage Subscription" : "User Interface"}
                  </h2>
                </div>
                <button type="button" className="icon-button" onClick={() => setAccountWindowOpen(false)} aria-label="Close account window">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              {accountNotice ? <div className="account-inline-notice dismissible-notice" role="status"><span>{accountNotice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notification" onClick={() => setAccountNotice(null)}><X size={16} aria-hidden="true" /></button></div> : null}

              {accountSection === "details" && DEMO ? (
                <div className="account-details-content">
                  <section className="account-detail-section">
                    <h3>Demo account</h3>
                    <p className="account-section-copy">You're exploring Emerald with fictional sample data: a brokerage, a checking and a savings account. Nothing here is saved, Emerald AI is turned off, and sign-in, Face ID, linking and imports are available once you create a free account.</p>
                    <div className="account-detail-row">
                      <span>Data</span>
                      <strong className="account-status-text">Sample data · resets on reload</strong>
                    </div>
                    <div className="account-detail-row">
                      <span>Your own workspace</span>
                      <a className="secondary-button" href="/sign-up">Create a free account</a>
                    </div>
                  </section>
                </div>
              ) : accountSection === "details" ? (
                <AccountDetailsPanel
                  email={accountEmail()}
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
                    <button type="button" className="secondary-button" onClick={handleDataExport} disabled={dataExportBusy || DEMO}>
                      {dataExportBusy ? "Preparing export…" : "Request data export"}
                    </button>
                    {DEMO ? <p className="account-section-copy">Data exports are turned off in the demo.</p> : null}
                    <div className="consent-history-section">
                      <strong>Consent history</strong>
                      <p>What you have agreed to, which version, and when. Plaid connections record when access was granted or withdrawn.</p>
                      <ConsentHistory />
                    </div>
                    <div className="account-ai-disclosure">
                      <strong>Emerald AI disclosures</strong>
                      <p>Emerald AI may process limited portfolio facts from your imported data to provide general educational explanations. It is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary, and does not provide personalized recommendations to buy, sell, or hold securities. Review its limitations before relying on any output.</p>
                    </div>
                  </section>
                </div>
              ) : accountSection === "subscription" ? (
                <div className="subscription-content">
                  <p className="account-section-copy subscription-intro-copy">Start with the essentials, then add more room for accounts, imports, and insight as your financial picture grows.</p>
                  {androidApp && !ANDROID_EXTERNAL_PAYMENTS ? (
                    <p className="subscription-web-note" role="note">Plans can't be bought in the Android app yet. To upgrade, sign in at emeraldworkspace.com in your web browser. Your plan then applies here too.</p>
                  ) : null}
                  {/* Only on a paid plan in effect (Plus or Pro): trial end or renewal line, and Manage billing. */}
                  {subscriptionPlan !== "basic" && (billingStatusText(billingDetails) || billingDetails?.has_billing_portal) ? (
                    <div className="subscription-billing-status" role="status">
                      {billingStatusText(billingDetails) ? <p>{billingStatusText(billingDetails)}</p> : null}
                      {billingDetails?.has_billing_portal ? (
                        <button type="button" className="secondary-button" disabled={billingPortalBusy} onClick={() => void handleBillingPortal()}>
                          {billingPortalBusy ? "Opening..." : "Manage billing"}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {planUsage ? <PlanUsageSummary usage={planUsage} /> : null}
                  <div className="billing-interval-toggle" role="group" aria-label="Billing interval">
                    <button type="button" className={billingInterval === "month" ? "active" : ""} onClick={() => setBillingInterval("month")}>Monthly</button>
                    <button type="button" className={billingInterval === "year" ? "active" : ""} onClick={() => setBillingInterval("year")}>Annual <span>Save {bestAnnualDiscountPercent()}%</span></button>
                  </div>
                  <div className="subscription-grid">
                    {subscriptionPlans.map((plan) => (
                      <article key={plan.id} className={`subscription-tier${plan.featured ? " subscription-tier-featured" : ""}`}>
                        <div>
                          <p className="subscription-tier-label">{plan.name}</p>
                          <p className="subscription-price">{billingInterval === "year" ? plan.annualPrice : plan.price} <small>/ {billingInterval === "year" ? "year" : "month"}</small></p>
                          {billingInterval === "year" && plan.annualAmount > 0 ? (
                            <p className="subscription-annual-detail">
                              <span>{annualMonthlyEquivalent(plan)} / month, billed annually</span>
                              <strong>Save {annualSavings(plan)} a year</strong>
                            </p>
                          ) : null}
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
                        ) : androidApp && !ANDROID_EXTERNAL_PAYMENTS ? (
                          <span className="subscription-current">Available at emeraldworkspace.com</span>
                        ) : (
                          <button
                            type="button"
                            className={`${plan.featured ? "secondary-button" : "command-button"} subscription-action`}
                            onClick={() => {
                              if (plan.id === "basic") return;
                              if (androidApp) setExternalPaymentPlan(plan.id);
                              else void handleBillingCheckout(plan.id);
                            }}
                          >
                            {billingDetails?.trial_eligible ? `Start ${billingDetails.trial_days ?? TRIAL_DAYS}-day free trial` : `Choose ${plan.name}`}
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                  {billingDetails?.trial_eligible ? (
                    <p className="subscription-footnote subscription-trial-note">Plus and Pro start with a {billingDetails.trial_days ?? TRIAL_DAYS}-day free trial. A card is required at checkout and is charged when the trial ends, unless you cancel before then in Manage billing.</p>
                  ) : null}
                  <p className="subscription-footnote">Annual savings compare one annual payment with 12 monthly payments. Plaid account linking is available on Plus and Pro plans.</p>
                  {externalPaymentPlan ? (
                    <ExternalPaymentNotice
                      planName={subscriptionPlans.find((plan) => plan.id === externalPaymentPlan)?.name ?? "Plus"}
                      onCancel={() => setExternalPaymentPlan(null)}
                      onContinue={() => {
                        const planId = externalPaymentPlan;
                        setExternalPaymentPlan(null);
                        void handleBillingCheckout(planId);
                      }}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="account-details-content">
                  <section className="account-detail-section">
                    <h3>User Interface</h3>
                    <p className="account-section-copy">Choose how Emerald looks on this device. Your preference is saved automatically.</p>
                    <div className="interface-theme-toggle">
                      <div>
                        <strong>Lighting Theme</strong>
                        <small>Switch between light and dark</small>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={themeMode === "light"}
                        className="theme-switch"
                        onClick={() => setThemeMode(themeMode === "light" ? "dark" : "light")}
                      >
                        <span className="theme-switch-track" aria-hidden="true"><span /></span>
                        {themeMode === "light" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
                        <span>{themeMode === "light" ? "Light" : "Dark"}</span>
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}

      <main className={`app-main px-3 py-6 ${isCheckingView ? "checking-page-main" : ""} ${isCreditCardView ? "credit-card-page-main" : ""} ${accountSidebarOpen ? "account-sidebar-open" : "account-sidebar-collapsed"}`}>
        <div className={`account-status-row mb-3 text-sm text-ink-500 ${plaidStatusDisplay.visible ? "has-sync-status" : ""}`}>
          <span className="account-status-updated">{loading ? "Loading..." : lastUpdated === "Pending" ? "Update pending" : `Updated ${lastUpdated}`}</span>
          <span
            className={`account-sync-status ${plaidStatusDisplay.visible ? "is-visible" : ""}`}
            role="status"
            aria-live="polite"
            aria-hidden={plaidStatusDisplay.visible ? undefined : true}
          >
            <span className="account-sync-spinner" aria-hidden="true" />
            <span className="account-sync-text">{plaidStatusDisplay.message}</span>
          </span>
        </div>

        {launchNotice && !loading ? (
          <div className="dismissible-notice workspace-notice mb-5" role="status">
            <span>{launchNotice}</span><button type="button" className="notice-dismiss" aria-label="Dismiss notification" onClick={() => setLaunchNotice(null)}><X size={16} aria-hidden="true" /></button>
          </div>
        ) : null}

        {error && !loading && hasRealAccounts ? (
          <div className="dismissible-notice workspace-notice workspace-notice-alert mb-5" role="alert">
            <span>{error}</span><button type="button" className="notice-dismiss" aria-label="Dismiss alert" onClick={() => setError(null)}><X size={16} aria-hidden="true" /></button>
          </div>
        ) : null}

        {isActivityAccountView && !isSavingsView && !loading ? (
          <section
            className={`${isCreditCardView ? "credit-card-balance" : "checking-balance"} midas-current-balance mb-6`}
            aria-label={`Current balance ${formatMoney(isCreditCardView || isLiabilityView ? Math.abs(currentAccountBalance) : currentAccountBalance)}`}
          >
            <div className="credit-card-balance-details">
              <div>
                <div className="midas-current-balance-label">Current balance</div>
                <div className="midas-current-balance-value">{formatMoney(isCreditCardView || isLiabilityView ? Math.abs(currentAccountBalance) : currentAccountBalance)}</div>
              </div>
              {isCreditCardView && selectedAccount?.credit_limit ? (
                <div>
                  <div className="midas-current-balance-label">Credit limit</div>
                  <div className="midas-current-balance-value">{formatMoney(selectedAccount.credit_limit.amount)}</div>
                </div>
              ) : null}
              {isLiabilityView && liabilityDetails?.next_payment_due_date ? (
                <div>
                  <div className="midas-current-balance-label">Next payment</div>
                  <div className="midas-current-balance-value">{liabilityDetails.next_payment_due_amount != null ? formatMoney({ amount: Number(liabilityDetails.next_payment_due_amount), currency: selectedAccount?.currency ?? "USD" }) : "See lender"}</div>
                  <div className="text-xs text-ink-500">Due {liabilityDetails.next_payment_due_date}{liabilityDetails.is_overdue ? " · Overdue" : ""}</div>
                </div>
              ) : null}
            </div>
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
                  setAccountShowMenu(false);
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
                initialConsentConnections={plaidConsentConnections}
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
          <div className={`account-workspace ${(isCheckingView || isCreditCardView) && !isSavingsView ? "checking-page-layout" : ""}`}>
            {/* Savings has no statement reconciliation, so it uses the full width. */}
            <div className="account-workspace-content">
              <div className={(isCheckingView || isCreditCardView) && !isSavingsView ? "checking-activity-layout" : undefined}>
                {activeView === "overview" ? (
                  isSavingsView ? (
                    <SavingsPanel transactions={selectedAccountTransactions} balance={currentAccountBalance} />
                  ) : isCheckingView ? checkingOverviewPanel : isCreditCardView ? creditCardTransactionsPanel : (
                    <div className="space-y-5">
                      <>
                        <section
                          className={`portfolio-summary ${overviewSelected ? "portfolio-summary-four" : accountIsChecking ? "portfolio-summary-two" : "portfolio-summary-three"} surface`}
                          aria-label="Portfolio overview"
                        >
                          <MetricCard
                            label="Total Balance"
                            value={formatMoney(totalBalanceMoney)}
                            detail={overviewSelected
                              ? savingsAccountsOnOverview.length
                                ? "Investments, checking, and savings"
                                : "Investments, investment cash, and checking cash"
                              : "Investments and cash in this account"}
                            icon={WalletCards}
                            tone="green"
                          />
                          <MetricCard
                            label={accountIsChecking ? "Cash Balance" : "Investments"}
                            value={formatMoney(accountIsChecking ? dashboard.total_market_value : investmentMoney)}
                            detail={accountIsChecking
                              ? "Checking account balance"
                              : overviewSelected
                                ? "Total value across all investment accounts"
                                : `${investedHoldings.length} holdings · cash shown separately`}
                            icon={accountIsChecking ? ShieldCheck : TrendingUp}
                            tone={accountIsChecking ? "amber" : "blue"}
                          />
                          {overviewSelected || !accountIsChecking ? (
                            <MetricCard
                              label={overviewSelected ? "Checking" : "Cash Holdings"}
                              value={formatMoney(
                                overviewSelected
                                  ? {
                                      amount: checkingOnlyValue,
                                      currency: dashboard.total_market_value.currency
                                    }
                                  : dashboard.cash_value
                              )}
                              detail={
                                overviewSelected
                                  ? "Checking account balances"
                                  : "Cash and money-market positions in this account"
                              }
                              icon={ShieldCheck}
                              tone="amber"
                            />
                          ) : null}
                          {overviewSelected && savingsAccountsOnOverview.length ? (
                            <MetricCard
                              label="Savings"
                              value={formatMoney({ amount: savingsValue, currency: dashboard.total_market_value.currency })}
                              detail={`${savingsAccountsOnOverview.length} savings account${savingsAccountsOnOverview.length === 1 ? "" : "s"}`}
                              icon={PiggyBank}
                              tone="green"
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
                            value={<span className={signedToneClass(liveUnrealizedGain.amount)}>{formatMoney(liveUnrealizedGain)}</span>}
                            detail={<span className={signedToneClass(liveUnrealizedGainPercent)}>{formatPercent(liveUnrealizedGainPercent)}</span>}
                            icon={ArrowUpRight}
                            tone="blue"
                          />
                          <MetricCard
                            label="Cost Basis"
                            value={formatMoney(dashboard.total_cost_basis)}
                            icon={Banknote}
                            tone="slate"
                          />
                        </section>

                        {!selectedAccountId && dashboard.account_daily_gains.length > 0 ? (
                          <AccountDailyGains gains={dashboard.account_daily_gains} />
                        ) : null}

                        {!selectedAccountId && dashboard.dividend_income?.length ? (
                          <DividendIncomePanel income={dashboard.dividend_income} />
                        ) : null}

                      </>
                    </div>
                  )
                ) : null}

                {activeView === "budgeting" ? (
                  <BudgetingPanel
                    key={getSignedInUserId() ?? "local-user"}
                    userScopeId={getSignedInUserId()}
                    checkingStatements={checkingStatements}
                    comparisonAccounts={comparisonAccounts}
                    comparisonStatements={comparisonStatements}
                    comparisonMonthsByAccount={comparisonMonthsByAccount}
                    comparisonTransactions={comparisonTransactions}
                    goalLimit={subscriptionPlan === "basic" ? 1 : null}
                    onUpgrade={openPlans}
                  />
                ) : null}

                {activeView === "holdings" ? (
                  isCheckingView ? (
                    <section className="surface p-6" aria-labelledby="checking-holdings-title">
                      <h2 id="checking-holdings-title" className="text-base font-semibold text-ink-900">Holdings</h2>
                      <p className="mt-2 text-sm text-ink-500">Checking accounts do not contain investment holdings.</p>
                    </section>
                  ) : (
                    <div className="flex flex-col gap-5">
                      {holdingsByAccount.map((group) => (
                        <HoldingsTable
                          key={group.accountName}
                          holdings={group.holdings}
                          title={group.accountName}
                        />
                      ))}
                    </div>
                  )
                ) : null}

                {activeView === "activity" ? (
                  isCheckingView ? (
                    checkingTransactionsPanel
                  ) : isCreditCardView ? (
                    creditCardTransactionsPanel
                  ) : (
                    <TransactionsTable key={selectedAccountId ?? "all"} transactions={detailTransactions} />
                  )
                ) : null}

                {activeView === "fire" ? <FirePanel key={getSignedInUserId() ?? "local-user"} userScopeId={getSignedInUserId()} investmentValue={Math.round(Math.max(0, investmentAccountValue))} /> : null}

                {activeView === "subscriptions" && canViewSubscriptions ? (
                  <SubscriptionsPanel accounts={subscriptionAccounts} />
                ) : null}
              </div>
            </div>
            {(isCheckingView || isCreditCardView) && !isSavingsView && activeView !== "subscriptions" && activeView !== "budgeting" && activeView !== "fire" && !loading ? (
              <aside className="account-reconciliation-column" aria-label="Statement reconciliation">
                {reconciliationPanel}
              </aside>
            ) : null}
          </div>
        )}
        {/* Remove account sits at the bottom of the page, centred, away from everyday controls. */}
        {!overviewSelected && selectedAccount ? (
          <div className="mt-8 flex justify-center pb-4">
            <button type="button" className="danger-button gap-2" onClick={() => void handleDeleteAccount()}>
              <Trash2 size={15} aria-hidden="true" />
              Remove account
            </button>
          </div>
        ) : null}
        {/* Grows on short pages so the footer sits at the bottom of the screen. */}
        <div className="workspace-footer-spacer" aria-hidden="true" />
        <SiteFooter className="workspace-footer" />
      </main>

      <ImportPanel
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => refresh(selectedAccountId)}
      />

      <EmeraldAIChat key={aiScopeKey} accountId={selectedAccountId} plan={subscriptionPlan} budgetProvider={getBudgetForAI} disabled={loading || !hasRealAccounts} demo={DEMO} />
    </div>
  );
}
