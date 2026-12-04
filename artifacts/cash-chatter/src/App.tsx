import { useEffect, useRef } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { exchangeClerkSession, getGetMeQueryKey } from "@workspace/api-client-react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Landing from "@/pages/landing";
import Login from "@/pages/login";
import ConnectAccount from "@/pages/connect-account";
import { SignInPage, SignUpPage } from "@/pages/supabase-auth";
import Stores from "@/pages/stores";
import Cashbook from "@/pages/cashbook";
import Analytics from "@/pages/analytics";
import Dashboard from "@/pages/dashboard";
import Entries from "@/pages/entries";
import Reports from "@/pages/reports";
import Invoices from "@/pages/invoices";
import Settings from "@/pages/settings";
import Help from "@/pages/help";
import BusinessAdd from "@/pages/business-add";
import BusinessReports from "@/pages/business-reports";
import BusinessBills from "@/pages/business-bills";
import PublicBusinessBill from "@/pages/public-business-bill";
import Ledger from "@/pages/ledger";
import DemoMode from "@/pages/demo";
import AppShell from "@/components/layout/AppShell";
import ReminderObserver from "@/components/reminder-observer";
import { I18nProvider } from "@/i18n";
import { setSelectedStoreId } from "@/lib/active-store";
import { SupabaseAuthProvider, useSupabaseAuth } from "@/lib/supabase-auth";

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

function SupabaseSessionBridge() {
  const { isLoaded, isSignedIn, userId, getAccessToken, setSessionExchangeError } = useSupabaseAuth();
  const [, setLocation] = useLocation();
  const client = useQueryClient();
  const inFlightUserId = useRef<string | null>(null);
  const completedUserId = useRef<string | null>(null);
  const previousUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (previousUserId.current !== undefined && previousUserId.current !== userId) {
      client.clear();
      completedUserId.current = null;
      inFlightUserId.current = null;
      setSessionExchangeError(null);
    }
    previousUserId.current = userId;
  }, [userId, client, setSessionExchangeError]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) {
      inFlightUserId.current = null;
      completedUserId.current = null;
      return;
    }
    const currentPath = stripBase(window.location.pathname);
    if (
      currentPath === "/demo" ||
      currentPath.startsWith("/bill/") ||
      currentPath.endsWith("/connect-account") ||
      completedUserId.current === userId ||
      inFlightUserId.current === userId
    ) {
      return;
    }
    inFlightUserId.current = userId;
    setSessionExchangeError(null);

    void getAccessToken()
      .then((token) => {
        if (!token) {
          throw new Error("Missing Supabase access token");
        }
        return exchangeClerkSession({
          headers: { Authorization: `Bearer ${token}` },
        });
      })
      .then((result) => {
        inFlightUserId.current = null;
        completedUserId.current = userId;
        if (!result.linked || !result.user) {
          setLocation("/connect-account");
          return;
        }
        client.clear();
        client.setQueryData(getGetMeQueryKey(), result.user);
        setSelectedStoreId(null);
        setLocation("/stores");
      })
      .catch((error) => {
        inFlightUserId.current = null;
        const message =
          error && typeof error === "object" && "data" in error &&
          error.data && typeof error.data === "object" && "error" in error.data &&
          typeof (error.data as { error?: unknown }).error === "string"
            ? (error.data as { error: string }).error
            : error instanceof Error
              ? error.message
              : "Could not connect sign-in to the Cash Chatter server";
        setSessionExchangeError(message);
        console.error(
          "Could not connect the Supabase sign-in to the Cash Chatter session",
          error,
        );
      });
  }, [isLoaded, isSignedIn, userId, getAccessToken, setLocation, client, setSessionExchangeError]);

  return null;
}

function Router() {
  const shell = (page: React.ReactNode) => (
    <AppShell>
      <ReminderObserver />
      {page}
    </AppShell>
  );
  return (
    <Switch>
      <Route path="/" component={Landing} />
      <Route path="/login" component={Login} />
      <Route path="/demo" component={DemoMode} />
      <Route path="/connect-account" component={ConnectAccount} />
      <Route path="/sign-in/*?" component={SignInPage} />
      <Route path="/sign-up/*?" component={SignUpPage} />
      <Route path="/bill/:shareId" component={PublicBusinessBill} />
      <Route path="/dashboard">{shell(<Dashboard />)}</Route>
      <Route path="/stores">{shell(<Stores />)}</Route>
      <Route path="/cashbook">{shell(<Cashbook />)}</Route>
      <Route path="/add">{shell(<BusinessAdd />)}</Route>
      <Route path="/entries">{shell(<Entries />)}</Route>
      <Route path="/ledger">{shell(<Ledger />)}</Route>
      <Route path="/reports/classic">{shell(<Reports />)}</Route>
      <Route path="/reports">{shell(<BusinessReports />)}</Route>
      <Route path="/analytics">{shell(<Analytics />)}</Route>
      <Route path="/invoices">{shell(<Invoices />)}</Route>
      <Route path="/bills">{shell(<BusinessBills />)}</Route>
      <Route path="/settings">{shell(<Settings />)}</Route>
      <Route path="/help">{shell(<Help />)}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <I18nProvider>
      <WouterRouter base={basePath}>
        <SupabaseAuthProvider>
          <QueryClientProvider client={queryClient}>
            <SupabaseSessionBridge />
            <TooltipProvider>
              <Router />
              <Toaster />
            </TooltipProvider>
          </QueryClientProvider>
        </SupabaseAuthProvider>
      </WouterRouter>
    </I18nProvider>
  );
}

export default App;
