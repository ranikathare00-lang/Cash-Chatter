import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  CircleHelp,
  FileText,
  LayoutDashboard,
  LibraryBig,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Receipt,
  Settings2,
  Store,
  X,
  type LucideIcon,
} from "lucide-react";
import { GlobalSearch } from "./GlobalSearch";
import { LanguageSelect } from "@/components/LanguageSelect";
import { useLogout } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useSupabaseAuth } from "@/lib/supabase-auth";
import { msg, useI18n } from "@/i18n";
import { useActiveStore } from "@/lib/active-store";

type NavItem = {
  label: string;
  href: string;
  description: string;
  icon: LucideIcon;
};

const navigation: { label: string; items: NavItem[] }[] = [
  {
    label: msg("Daily work"),
    items: [
      { label: msg("Dashboard"), href: "/dashboard", description: msg("Overview"), icon: LayoutDashboard },
      { label: msg("Cash Book"), href: "/cashbook", description: msg("Daily ledger"), icon: BookOpen },
      { label: msg("Stores"), href: "/stores", description: msg("Your locations"), icon: Store },
      { label: msg("Search"), href: "/entries", description: msg("Find any entry"), icon: Search },
      { label: msg("Ledger"), href: "/ledger", description: msg("Accounting records"), icon: LibraryBig },
      { label: msg("Invoices"), href: "/invoices", description: msg("Issued bills"), icon: Receipt },
    ],
  },
  {
    label: msg("Records & insights"),
    items: [
      { label: msg("Reports"), href: "/reports", description: msg("Weekly & monthly"), icon: FileText },
      { label: msg("Analytics"), href: "/analytics", description: msg("Trends"), icon: BarChart3 },
    ],
  },
  {
    label: msg("Manage"),
    items: [
      { label: msg("Settings"), href: "/settings", description: msg("Stores & reminders"), icon: Settings2 },
      { label: msg("Help & feedback"), href: "/help", description: msg("Guides & feedback"), icon: CircleHelp },
    ],
  },
];

const allItems = navigation.flatMap((group) => group.items);

function AccountSignOut({ onNavigate }: { onNavigate?: () => void }) {
  const logout = useLogout();
  const { isSignedIn, signOut } = useSupabaseAuth();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [error, setError] = useState("");
  const { t } = useI18n();

  function handleSignOut() {
    setError("");
    logout.mutate(undefined, {
      onSuccess: async () => {
        if (isSignedIn) await signOut();
        queryClient.clear();
        onNavigate?.();
        setLocation("/login");
      },
      onError: () => setError(t("Could not sign out. Check your connection and try again.")),
    });
  }

  return (
    <div>
      <button
        type="button"
        data-testid="button-sign-out"
        onClick={handleSignOut}
        disabled={logout.isPending}
        className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
      >
        <LogOut size={16} aria-hidden="true" />
        {logout.isPending ? t("Signing out…") : t("Sign out")}
      </button>
      {error && <p role="alert" className="mt-2 px-3 text-xs text-destructive">{error}</p>}
    </div>
  );
}

function isCurrentRoute(path: string, href: string) {
  return path === href || path.startsWith(`${href}/`);
}

function Brand({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <Link
      href="/dashboard"
      aria-label={t("Cash Chatter, go to dashboard")}
      data-testid={compact ? "link-mobile-brand" : "link-sidebar-brand"}
      className="group inline-flex min-w-0 items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
    >
      <span aria-hidden="true" className="flex size-10 shrink-0 rotate-3 border-2 border-primary text-primary transition-transform duration-200 group-hover:rotate-0 font-medium justify-center items-center">
        <span className="font-serif text-[27px] italic leading-none font-medium">C</span>
      </span>
      <span className="min-w-0">
        <span className="block font-serif tracking-[-0.045em] text-foreground rounded-tl-[49px] rounded-tr-[49px] rounded-br-[49px] rounded-bl-[49px] text-[22px] border-t-[0px] border-r-[0px] border-b-[0px] border-l-[0px] font-medium">
          {t("Cash Chatter")}
        </span>
        {!compact && <span className="mt-1 block text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t("Your business, clearly")}</span>}
      </span>
    </Link>
  );
}

function NavLink({ item, active, onNavigate, mobile = false }: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const Icon = item.icon;
  const { t } = useI18n();
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      data-testid={`${mobile ? "link-mobile" : "link-sidebar"}-${item.label.toLowerCase()}`}
      className={[
        "group flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
        active
          ? "bg-primary text-primary-foreground shadow-[0_2px_7px_rgba(25,40,64,0.12)]"
          : "text-foreground/75 hover:bg-secondary hover:text-foreground",
      ].join(" ")}
    >
      <Icon size={17} strokeWidth={active ? 2.1 : 1.8} className="shrink-0" aria-hidden="true" />
      <span className="flex-1">{t(item.label)}</span>
      {mobile && <span className={`text-xs font-normal ${active ? "text-primary-foreground/70" : "text-muted-foreground"}`}>{t(item.description)}</span>}
    </Link>
  );
}

function NavGroups({ pathname, onNavigate, mobile = false }: {
  pathname: string;
  onNavigate?: () => void;
  mobile?: boolean;
}) {
  const { t } = useI18n();
  return (
    <nav aria-label={mobile ? t("Mobile navigation") : t("Main navigation")} className="space-y-6">
      {navigation.map((group) => (
        <div key={group.label}>
          <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground/85">
            {t(group.label)}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <NavLink key={item.href} item={item} active={isCurrentRoute(pathname, item.href)} onNavigate={onNavigate} mobile={mobile} />
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

/**
 * Shared navigation only. The parent owns routing, authentication, data, and pages.
 * Wrap the authenticated route Switch with AppShell when those routes are ready.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { activeStore } = useActiveStore();
  const [pathname] = useLocation();
  const urlSearch = useSearch();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return localStorage.getItem("cash-chatter-sidebar-open") !== "false"; }
    catch { return true; }
  });
  const currentPage = allItems.find((item) => isCurrentRoute(pathname, item.href));
  const isDashboardRoute = isCurrentRoute(pathname, "/dashboard");
  const addEntryHref = activeStore ? `/add?storeId=${activeStore.id}` : "/stores";

  useEffect(() => {
    try { localStorage.setItem("cash-chatter-sidebar-open", String(sidebarOpen)); }
    catch { /* Storage may be unavailable in private browsing. */ }
  }, [sidebarOpen]);

  useEffect(() => {
    const onToggle = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "b") {
        const target = event.target as HTMLElement | null;
        if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
        if (!window.matchMedia("(min-width: 768px)").matches) return;
        event.preventDefault();
        setSidebarOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onToggle);
    return () => window.removeEventListener("keydown", onToggle);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setSearchOpen(false);
  }, [pathname, urlSearch]);

  useEffect(() => {
    if (!menuOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [menuOpen]);

  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <aside id="cash-chatter-sidebar" className={`fixed inset-y-0 left-0 z-30 hidden w-[252px] flex-col border-r border-border bg-card md:flex ${sidebarOpen ? "" : "md:invisible md:-translate-x-full md:pointer-events-none"} transition-transform duration-200`} aria-label={t("Sidebar")} aria-hidden={!sidebarOpen}>
        <div className="border-b border-border/80 px-6 py-6">
          <Brand />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-6">
          <NavGroups pathname={pathname} />
        </div>
        <div className="border-t border-border/80 px-6 py-5">
          <div className="flex items-start gap-2.5">
            <span aria-hidden="true" className="mt-1 size-1.5 shrink-0 rounded-full bg-profit" />
            <p className="text-xs leading-relaxed text-muted-foreground">{t("A clearer view of every day.")}</p>
          </div>
          <div className="mt-4">
            <AccountSignOut />
          </div>
        </div>
      </aside>

      <div style={{ "--desktop-header-h": "62px" } as React.CSSProperties} className={`${sidebarOpen ? "md:pl-[252px]" : "md:pl-0"} min-w-0 transition-[padding] duration-200`}>
        <div data-testid="header-desktop" className="sticky top-0 z-20 hidden md:flex h-[62px] items-center gap-2 border-b border-border/70 bg-background px-3 lg:gap-3 lg:px-6 2xl:px-10">
          <button
            type="button"
            data-testid="button-toggle-sidebar"
            aria-controls="cash-chatter-sidebar"
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? t("Hide sidebar") : t("Show sidebar")}
            title={`${sidebarOpen ? t("Hide sidebar") : t("Show sidebar")} (Ctrl+B)`}
            onClick={() => setSidebarOpen((open) => !open)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-card text-xs font-medium text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:w-auto lg:gap-2 lg:px-3"
          >
            {sidebarOpen ? <PanelLeftClose size={16} aria-hidden="true" /> : <PanelLeftOpen size={16} aria-hidden="true" />}
            <span className="sr-only lg:not-sr-only">{sidebarOpen ? t("Hide sidebar") : t("Show sidebar")}</span>
          </button>
          <Link
            href="/stores"
            data-testid="link-active-business-desktop"
            title={t("Change Store")}
            className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Store size={18} className="shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0">
              <span className="hidden text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground xl:block">{t("Active business")}</span>
              <span className="block max-w-[150px] truncate text-sm font-semibold text-foreground xl:max-w-[200px]">{activeStore?.name ?? t("Choose a business")}</span>
            </span>
          </Link>
          <span className="hidden min-w-0 truncate text-xs text-muted-foreground xl:block">{currentPage ? t(currentPage.description) : t("Your workspace")}</span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {!isDashboardRoute && (
              <Link
                href={addEntryHref}
                data-testid="link-add-entry-desktop"
                aria-label={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
                title={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
                className="inline-flex size-11 items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground shadow-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 lg:w-auto lg:rounded-md lg:px-3"
              >
                <Plus size={19} aria-hidden="true" />
                <span className="hidden lg:inline">{t("Add Entry")}</span>
              </Link>
            )}
            <LanguageSelect testId="select-language-header" />
            <button type="button" data-testid="button-header-search" aria-label={t("Search")} onClick={() => setSearchOpen(true)} className="inline-flex h-11 w-11 items-center justify-center gap-2 bg-primary px-3 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 lg:w-auto lg:px-4"><Search size={16} aria-hidden="true" /><span className="hidden lg:inline">{t("Search")}</span></button>
          </div>
        </div>
        <header className="sticky top-0 z-20 border-b border-border bg-card/95 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] backdrop-blur-sm md:hidden">
          <div className="flex h-14 items-center justify-between gap-2">
            <Brand compact />
            <div className="flex shrink-0 items-center gap-1.5">
              <LanguageSelect iconOnly testId="select-language-mobile" />
              <button type="button" aria-label={t("Search")} data-testid="button-mobile-search" onClick={() => setSearchOpen(true)} className="flex size-11 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Search size={19} aria-hidden="true" /></button>
              <button
                type="button"
                aria-label={t("Open navigation")}
                aria-expanded={menuOpen}
                aria-controls="cash-chatter-mobile-nav"
                data-testid="button-open-navigation"
                onClick={() => setMenuOpen(true)}
                className="flex size-11 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Menu size={20} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          </div>
          <Link
            href="/stores"
            data-testid="link-active-business-mobile"
            title={t("Change Store")}
            className="flex min-h-11 items-center gap-2 border-t border-border/70 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
          >
            <Store size={16} className="shrink-0 text-primary" aria-hidden="true" />
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{t("Active business")}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{activeStore?.name ?? t("Choose a business")}</span>
            <ChevronDown size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          </Link>
        </header>

        <main id="main-content" className="mx-auto min-h-[calc(100dvh-6.5rem-env(safe-area-inset-top))] w-full max-w-[1800px] px-4 pb-[calc(8.5rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 md:min-h-[calc(100dvh-62px)] md:px-7 md:pb-28 md:pt-8 lg:px-10 2xl:px-14">
          {children}
        </main>
      </div>

      {!isDashboardRoute && (
        <Link
          href={addEntryHref}
          data-testid="link-add-entry-desktop-center"
          aria-label={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
          title={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
          className="fixed bottom-5 left-1/2 z-30 hidden -translate-x-1/2 flex-col items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:flex"
        >
          <span className="grid size-14 place-items-center rounded-full border-4 border-card bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105">
            <Plus size={24} strokeWidth={2.3} aria-hidden="true" />
          </span>
          <span className="rounded-full bg-card px-3 py-1 text-xs font-semibold text-primary shadow">{t("Add Entry")}</span>
        </Link>
      )}

      <nav aria-label={t("Quick navigation")} className={`fixed inset-x-0 bottom-0 z-20 grid ${isDashboardRoute ? "grid-cols-4" : "grid-cols-5"} overflow-visible border-t border-border bg-card/95 pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden`}>
        {[
          { label: msg("Home"), href: "/dashboard", icon: LayoutDashboard },
          { label: msg("Cash Book"), href: "/cashbook", icon: BookOpen },
        ].map((item) => {
          const Icon = item.icon;
          const active = isCurrentRoute(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              data-testid={`link-quick-${item.label.toLowerCase()}`}
              className={`flex min-h-[72px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${active ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
            >
              <Icon size={19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
              <span className="max-w-full truncate">{t(item.label)}</span>
            </Link>
          );
        })}
        {!isDashboardRoute && (
          <Link
            href={addEntryHref}
            aria-current={isCurrentRoute(pathname, "/add") ? "page" : undefined}
            aria-label={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
            title={t("Add Entry to {name}", { name: activeStore?.name ?? t("Choose a business") })}
            data-testid="link-add-entry-mobile"
            className="relative z-10 flex min-h-[72px] flex-col items-center justify-start gap-1 px-1 text-[10px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
          >
            <span className="-mt-5 grid size-14 place-items-center rounded-full border-4 border-card bg-primary text-primary-foreground shadow-[0_5px_14px_rgba(25,40,64,0.24)] transition-transform hover:scale-105">
              <Plus size={24} strokeWidth={2.3} aria-hidden="true" />
            </span>
            <span className="max-w-full truncate">{t("Add Entry")}</span>
          </Link>
        )}
        <Link
          href="/reports"
          aria-current={isCurrentRoute(pathname, "/reports") ? "page" : undefined}
          data-testid="link-quick-reports"
          className={`flex min-h-[72px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${isCurrentRoute(pathname, "/reports") ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
        >
          <FileText size={19} strokeWidth={isCurrentRoute(pathname, "/reports") ? 2.2 : 1.8} aria-hidden="true" />
          <span className="max-w-full truncate">{t("Reports")}</span>
        </Link>
        <button
          type="button"
          aria-label={t("More navigation")}
          aria-expanded={menuOpen}
          aria-controls="cash-chatter-mobile-nav"
          data-testid="button-more-navigation"
          onClick={() => setMenuOpen(true)}
          className={`flex min-h-[72px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${currentPage && !["/dashboard", "/cashbook", "/add", "/reports"].includes(currentPage.href) ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
        >
          <Menu size={19} strokeWidth={1.8} aria-hidden="true" />
          <span>{t("More")}</span>
        </button>
      </nav>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label={t("Close navigation")}
            data-testid="button-dismiss-navigation"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 h-full w-full bg-primary/35"
          />
          <div id="cash-chatter-mobile-nav" role="dialog" aria-modal="true" aria-label={t("Navigation")} className="absolute inset-y-0 right-0 flex w-[min(86vw,350px)] flex-col border-l border-border bg-card shadow-[-12px_0_35px_rgba(26,40,61,0.12)]">
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 pb-4 pt-[calc(1rem+env(safe-area-inset-top))]">
              <Brand compact />
              <button
                type="button"
                aria-label={t("Close menu")}
                data-testid="button-close-navigation"
                onClick={() => setMenuOpen(false)}
                className="flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-6">
              <NavGroups pathname={pathname} mobile onNavigate={() => setMenuOpen(false)} />
            </div>
            <div className="space-y-3 border-t border-border px-3 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <LanguageSelect className="w-full [&>select]:w-full" testId="select-language-drawer" />
              <AccountSignOut onNavigate={() => setMenuOpen(false)} />
            </div>
          </div>
        </div>
      )}
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}

export default AppShell;