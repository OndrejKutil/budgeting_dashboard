import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { lazy, Suspense, useEffect } from "react";
import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
import { AuthProvider, RequireAuth } from "@/contexts/AuthContext";
import { UserProvider } from "@/contexts/UserContext";
import { PrivacyModeProvider } from "@/contexts/PrivacyContext";
import {
  AnalyticsSkeleton,
  BudgetMakerSkeleton,
  ListSkeleton,
  MonthlyAnalyticsSkeleton,
  OverviewSkeleton,
  PageSkeleton,
  SectionsSkeleton,
} from "@/components/skeletons";
import { AccountsSkeleton } from "@/pages/dashboard/accounts/AccountsSkeleton";
import { FundsSkeleton } from "@/pages/dashboard/funds/FundsSkeleton";
import { PersonSkeleton, SharedCostsSkeleton } from "@/pages/dashboard/shared-costs/SharedCostsSkeleton";
import { InvestmentsSkeleton } from "@/pages/dashboard/investments/InvestmentsSkeleton";
import { Trading212Redirect } from "@/pages/dashboard/investments/Trading212Redirect";
import { INVESTMENTS_PATH } from "@/components/layout/nav-config";
import { DashboardLayout } from "./components/layout/DashboardLayout";
import { ThemeProvider } from "@/components/theme-provider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { NativeStatusBar } from "@/components/native/NativeStatusBar";
import { NativeSync } from "@/components/native/NativeSync";
import { NativeDeepLinks } from "@/components/native/NativeDeepLinks";

// Pages
const LandingPage = lazy(() => import("./pages/LandingPage"));
const LoginPage = lazy(() => import("./pages/auth/LoginPage"));
const RegisterPage = lazy(() => import("./pages/auth/RegisterPage"));
const ForgotPasswordPage = lazy(() => import("./pages/auth/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/auth/ResetPasswordPage"));
const AuthCallbackPage = lazy(() => import("./pages/auth/AuthCallbackPage"));
const OAuthConsentPage = lazy(() => import("./pages/auth/OAuthConsentPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const PrivacyPage = lazy(() => import("./pages/PrivacyPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const FaqPage = lazy(() => import("./pages/FaqPage"));
const HowItWorksPage = lazy(() => import("./pages/HowItWorksPage"));
const AiAssistantPage = lazy(() => import("./pages/AiAssistantPage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const ChangelogPage = lazy(() => import("./pages/ChangelogPage"));

// Dashboard
const DashboardOverview = lazy(() => import("./pages/dashboard/DashboardOverview"));
const MerchantPage = lazy(() => import("./pages/dashboard/MerchantPage"));
const SortNotesPage = lazy(() => import("./pages/dashboard/SortNotesPage"));
const TransactionsPage = lazy(() => import("./pages/dashboard/TransactionsPage"));
const AccountsPage = lazy(() => import("./pages/dashboard/AccountsPage"));
const CategoriesPage = lazy(() => import("./pages/dashboard/CategoriesPage"));
const FundsPage = lazy(() => import("./pages/dashboard/FundsPage"));
const ProfilePage = lazy(() => import("./pages/dashboard/ProfilePage"));
const MonthlyAnalyticsPage = lazy(() => import("./pages/dashboard/analytics/MonthlyAnalyticsPage"));
const YearlyAnalyticsPage = lazy(() => import("./pages/dashboard/analytics/YearlyAnalyticsPage"));
const EmergencyFundPage = lazy(() => import("./pages/dashboard/analytics/EmergencyFundPage"));
const BudgetMaker = lazy(() => import("./pages/dashboard/BudgetMaker"));
const DividendCalculator = lazy(() => import("./pages/dashboard/DividendCalculator"));
const RecurringPage = lazy(() => import("./pages/dashboard/RecurringPage"));
const ScreenshotImportPage = lazy(() => import("./pages/dashboard/ScreenshotImportPage"));
const StatementImportPage = lazy(() => import("./pages/dashboard/StatementImportPage"));
const ImportPage = lazy(() => import("./pages/dashboard/ImportPage"));
const AiImportPage = lazy(() => import("./pages/dashboard/AiImportPage"));
const ImportsHistoryPage = lazy(() => import("./pages/dashboard/ImportsHistoryPage"));
const SharedCostsPage = lazy(() => import("./pages/dashboard/SharedCostsPage"));
const SharedCostPersonPage = lazy(() => import("./pages/dashboard/SharedCostPersonPage"));
const InvestmentsPage = lazy(() => import("./pages/dashboard/investments/InvestmentsPage"));
const CashFlowPage = lazy(() => import("./pages/dashboard/analytics/CashFlowPage"));

const STALE_TIME: number = 1000 * 60 * 5; // 5 minutes

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STALE_TIME,
      gcTime: 1000 * 60 * 30,
      refetchOnWindowFocus: false,
    },
  },
});

const PageFallback = () => (
  <div className="flex min-h-screen items-center justify-center bg-background">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
  </div>
);

const withSuspense = (element: ReactNode, fallback: ReactNode = <PageFallback />) => (
  <Suspense fallback={fallback}>{element}</Suspense>
);

/** Dashboard pages: the title and the page's own loading placeholder show while its code loads. */
const withPage = (element: ReactNode, skeleton: ReactNode) => withSuspense(element, <PageSkeleton>{skeleton}</PageSkeleton>);

/**
 * Detects Supabase OAuth hash fragments (e.g. #access_token=...)
 * on any page and redirects to /auth/callback where they are processed.
 * This handles cases where Supabase redirects to the site root
 * instead of /auth/callback.
 */
function OAuthHashRedirect() {
  useEffect(() => {
    const hash = window.location.hash;
    if (hash && hash.includes('access_token=') && window.location.pathname !== '/auth/callback') {
      // Use window.location.replace to preserve the hash fragment for AuthCallbackPage
      window.location.replace('/auth/callback' + hash);
    }
  }, []);

  return null;
}

const AppContent = () => {
  return (
    // Off, so opening a page shows its skeleton right away instead of holding the previous page.
    <BrowserRouter useTransitions={false}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:ring-2 focus:ring-ring">
        Skip to main content
      </a>
      <AuthProvider> {/* AuthProvider is used to provide authentication context to the app (access and refresh tokens, user id...) */}
        <UserProvider> {/* UserProvider is used to provide user context to the app (user data, profile initials, currency...) */}
          <PrivacyModeProvider>
            <OAuthHashRedirect />
            <NativeSync />
            <NativeDeepLinks />
            <Routes>
              {/* Public routes */}
              <Route path="/" element={withSuspense(<LandingPage />)} />
              <Route path="/auth/login" element={withSuspense(<LoginPage />)} />
              <Route path="/auth/register" element={withSuspense(<RegisterPage />)} />
              <Route path="/auth/forgot-password" element={withSuspense(<ForgotPasswordPage />)} />
              <Route path="/auth/reset-password" element={withSuspense(<ResetPasswordPage />)} />
              <Route path="/auth/callback" element={withSuspense(<AuthCallbackPage />)} />
              {/* OAuth consent: an app (e.g. Claude via the MCP server) asks for access. The path is
                  set in Supabase → Authentication → OAuth Server → Authorization Path. */}
              <Route path="/oauth/consent" element={<RequireAuth>{withSuspense(<OAuthConsentPage />)}</RequireAuth>} />
              <Route path="/terms" element={withSuspense(<TermsPage />)} />
              <Route path="/privacy" element={withSuspense(<PrivacyPage />)} />
              <Route path="/faq" element={withSuspense(<FaqPage />)} />
              <Route path="/how-it-works" element={withSuspense(<HowItWorksPage />)} />
              <Route path="/ai" element={withSuspense(<AiAssistantPage />)} />
              <Route path="/about" element={withSuspense(<AboutPage />)} />
              <Route path="/changelog" element={withSuspense(<ChangelogPage />)} />

              {/* Protected dashboard routes */}
              <Route
                path="/dashboard"
                element={
                  <RequireAuth>
                    <DashboardLayout />
                  </RequireAuth>
                }
              >
                {/* Routes living under the /dashboard/{...} */}
                <Route index element={withPage(<DashboardOverview />, <div className="mt-10"><OverviewSkeleton /></div>)} />
                <Route path="transactions" element={withPage(<TransactionsPage />, <ListSkeleton />)} />
                <Route path="merchants/sort" element={withPage(<SortNotesPage />, <ListSkeleton />)} />
                <Route path="merchants/:name" element={withPage(<MerchantPage />, <ListSkeleton figures />)} />
                <Route path="recurring" element={withPage(<RecurringPage />, <ListSkeleton figures />)} />
                <Route path="shared-costs" element={withPage(<SharedCostsPage />, <SharedCostsSkeleton />)} />
                <Route path="shared-costs/:personId" element={withPage(<SharedCostPersonPage />, <PersonSkeleton />)} />
                <Route path="accounts" element={withPage(<AccountsPage />, <div className="mt-10"><AccountsSkeleton /></div>)} />
                <Route path="categories" element={withPage(<CategoriesPage />, <ListSkeleton />)} />
                <Route path="funds" element={withPage(<FundsPage />, <div className="mt-10"><FundsSkeleton /></div>)} />
                <Route path="profile" element={withPage(<ProfilePage />, <SectionsSkeleton />)} />
                <Route path="analytics/monthly" element={withPage(<MonthlyAnalyticsPage />, <div className="mt-10"><MonthlyAnalyticsSkeleton /></div>)} />
                <Route path="analytics/yearly" element={withPage(<YearlyAnalyticsPage />, <AnalyticsSkeleton />)} />
                <Route path="analytics/emergency-fund" element={withPage(<EmergencyFundPage />, <AnalyticsSkeleton />)} />
                <Route path="analytics/cashflow" element={withPage(<CashFlowPage />, <AnalyticsSkeleton />)} />
                <Route path="budget-maker" element={withPage(<BudgetMaker />, <BudgetMakerSkeleton />)} />
                <Route path="dividend-calculator" element={withPage(<DividendCalculator />, <AnalyticsSkeleton />)} />
                <Route path="import" element={withPage(<ImportPage />, <SectionsSkeleton />)} />
                <Route path="import/ai" element={withPage(<AiImportPage />, <SectionsSkeleton />)} />
                <Route path="import/history" element={withPage(<ImportsHistoryPage />, <ListSkeleton />)} />
                <Route path="import/screenshot" element={withPage(<ScreenshotImportPage />, <SectionsSkeleton />)} />
                <Route path="import/statement" element={withPage(<StatementImportPage />, <SectionsSkeleton />)} />
                <Route path="investments" element={withSuspense(<InvestmentsPage />, <InvestmentsSkeleton />)} />
                {/* Addresses of the two pages Investments took over; bookmarks and old links keep working. */}
                <Route path="trading212" element={<Trading212Redirect />} />
                <Route path="investing-calculator" element={<Navigate to={`${INVESTMENTS_PATH}?tab=forecast`} replace />} />
              </Route>

              {/* Catch-all */}
              <Route path="*" element={withSuspense(<NotFound />)} />
            </Routes>
          </PrivacyModeProvider>
        </UserProvider>
      </AuthProvider>
    </BrowserRouter>
  );
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} disableTransitionOnChange>
      <NativeStatusBar />
      <MotionConfig reducedMotion="user">
        <TooltipProvider>
          <Sonner />
          <ErrorBoundary>
            <AppContent />
          </ErrorBoundary>
        </TooltipProvider>
      </MotionConfig>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
