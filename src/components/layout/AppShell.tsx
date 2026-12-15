import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { logout } from '@/store/authSlice';
import { authApi } from '@/services/authApi';
import type { RootState } from '@/store';
import { useData } from '@/mock/DataContext';
import { todayISO } from '@/lib/format';
import { withUiModuleAccess } from '@/lib/uiModuleAccess';
import { usePasswordResetRequestCount } from '@/hooks/usePasswordResetRequestCount';
import { useNavFeedback } from '@/lib/navFeedback';
import { cn } from '@/lib/utils';
import BrandLogo, { BrandMark } from '@/components/BrandLogo';
import { LoadErrorBanner } from '@/components/layout/LoadErrorBanner';
import {
  LayoutDashboard, Users, FileText, HandCoins, Wallet, BarChart3, Landmark,
  FolderOpen, Settings, ChevronsLeft, LogOut, Moon, Sun, Volume2, VolumeX, ChevronUp,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface NavItem { to: string; label: string; icon: LucideIcon; badgeKey?: 'overdue' | 'resets'; adminOnly?: boolean; module?: string }
interface NavSection { heading: string; items: NavItem[] }

const NAV: NavSection[] = [
  {
    heading: 'Main',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, module: 'Dashboard' },
      { to: '/customers', label: 'Customers', icon: Users, module: 'Customers' },
      { to: '/loans', label: 'Loans', icon: FileText, badgeKey: 'overdue', module: 'Loans' },
      { to: '/collections', label: 'Collections', icon: HandCoins, module: 'Collections' },
    ],
  },
  {
    heading: 'Finance',
    items: [
      { to: '/expenses', label: 'Expenses', icon: Wallet, module: 'Expenses' },
      // Investor capital + the interest it costs. Gated on Expenses because
      // every interest payout IS an expense write.
      { to: '/investments', label: 'Investments', icon: Landmark, module: 'Expenses' },
      { to: '/reports', label: 'Reports', icon: BarChart3, module: 'Reports' },
    ],
  },
  {
    heading: 'System',
    items: [
      { to: '/documents', label: 'Documents', icon: FolderOpen, module: 'Documents' },
      { to: '/settings', label: 'Settings', icon: Settings, badgeKey: 'resets', adminOnly: true, module: 'Settings' },
    ],
  },
];

/** Lets page headers (rendered inside <Outlet/>) open the mobile sidebar drawer. */
const OpenSidebarCtx = createContext<() => void>(() => {});
export const useOpenSidebar = () => useContext(OpenSidebarCtx);

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  // Off-canvas drawer state for mobile/tablet (<lg). Desktop ignores this.
  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();
  const { soundEnabled, toggleSound, trigger: triggerNavFeedback } = useNavFeedback();
  const d = useData();
  const user = useSelector((s: RootState) => s.auth.user);
  const isAdmin = user?.role === 'ADMIN';
  // Open "Forgot password?" requests → badge on Settings (admins resolve them there).
  const resetRequestCount = usePasswordResetRequestCount(isAdmin);
  const isRecoveryAgent = user?.role === 'RECOVERY_AGENT';
  const isCustomer = user?.role === 'CUSTOMER';
  // Merge UI-only Reports access (backend Modules omit Reports).
  const perms = useMemo(
    () => (user ? withUiModuleAccess(user.id, user.role, user.permissions ?? {}) : {}),
    [user],
  );
  // A nav item is visible when: admin (sees all), or the module isn't restricted,
  // or the viewer has view/edit (not 'none') on that module.
  const canSee = (it: NavItem) => {
    if (isCustomer) return false;
    if (isRecoveryAgent) return it.to === '/collections';
    if (isAdmin) return true;
    if (it.adminOnly) return false;
    if (!it.module) return true;
    return (perms[it.module] ?? 'none') !== 'none';
  };
  const displayName = user?.fullName?.trim() || user?.username || 'User';
  const roleLabel = user?.role === 'ADMIN' ? 'Admin' : user?.role === 'RECOVERY_AGENT' ? 'Recovery agent' : user?.role === 'CUSTOMER' ? 'Customer' : 'Viewer';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'U';

  const toggleTheme = () => {
    setDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      return next;
    });
  };

  // Overdue loans drive the red badge on the Loans nav item.
  const today = todayISO();
  const overdueCount = d.loans.filter(
    (l) => l.status === 'ACTIVE' && l.nextDueDate && l.nextDueDate < today && d.outstandingFor(l) > 0,
  ).length;
  const badgeFor = (key?: 'overdue' | 'resets') =>
    key === 'overdue' && overdueCount > 0 ? overdueCount
      : key === 'resets' && resetRequestCount > 0 ? resetRequestCount
        : null;

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (accountMenuRef.current?.contains(e.target as Node)) return;
      setAccountMenuOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onEsc);
    };
  }, [accountMenuOpen]);

  const closeAccountMenu = () => setAccountMenuOpen(false);

  return (
    <OpenSidebarCtx.Provider value={() => setMobileOpen(true)}>
    <div className="flex min-h-app h-dvh overflow-hidden bg-slate-50 dark:bg-[#080b14]">
      {/* Mobile/tablet overlay — tap to dismiss the off-canvas sidebar */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}
      {/* ── Sidebar ─────────────────────────────────────────── */}
      <aside
        className={cn(
          // Mobile/tablet: fixed off-canvas drawer that slides in over the content.
          // Light slate-white glass rail in light mode, deep obsidian-indigo in dark mode.
          'fixed inset-y-0 left-0 z-50 flex w-[240px] flex-col overflow-hidden border-r border-slate-200/80 bg-slate-50/90 backdrop-blur-xl transition-transform duration-200 ease-[cubic-bezier(.4,0,.2,1)] dark:border-white/[.06] dark:bg-[#0b1020]/95',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
          // Desktop (lg+): static in-flow sidebar, width driven by collapse — unchanged.
          'lg:static lg:z-auto lg:shrink-0 lg:translate-x-0 lg:transition-[width]',
          collapsed ? 'lg:w-[74px]' : 'lg:w-[214px]',
        )}
      >
        {/* Subtle ambient violet-indigo sheen behind the rail */}
        <div
          aria-hidden
          className="pointer-events-none absolute -left-16 top-16 h-48 w-48 rounded-full bg-[#6D4AFF]/[.06] blur-3xl dark:bg-[#6D4AFF]/[.14]"
        />
        {/* Logo + collapse toggle. Collapsed the rail is only 74px, so the gap
            and side padding tighten to fit the mark and the toggle side by side.
            Keeping them in a ROW (not stacked) holds the header at the same height as
            when expanded, so the nav below doesn't jump on collapse. */}
        <div className={cn(
          'relative z-10 flex min-h-[58px] items-center gap-2.5 border-b border-slate-200/80 px-2.5 py-3 dark:border-white/[.07]',
          collapsed && 'justify-center gap-1 px-1.5',
        )}>
          {collapsed ? (
            <BrandMark className="h-6 w-6" />
          ) : (
            <div className="min-w-0 flex-1 overflow-hidden">
              <BrandLogo className="h-8" />
            </div>
          )}
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md border border-slate-200/80 bg-white/80 text-slate-400 hover:border-slate-300 hover:text-slate-700 lg:flex dark:border-white/10 dark:bg-white/[.05] dark:text-slate-500 dark:hover:text-slate-200"
          >
            <ChevronsLeft size={14} className={cn('transition-transform duration-200', collapsed && 'rotate-180')} />
          </button>
        </div>

        {/* Nav — frosted glass hover + shared-element liquid violet pill morph */}
        <nav className="relative z-10 flex-1 overflow-y-auto px-2 py-2.5">
          <LayoutGroup id="anush-sidebar-nav">
            {NAV.map((section, sectionIdx) => {
              const items = section.items.filter(canSee);
              if (items.length === 0) return null;
              return (
                <div key={section.heading} className={cn(sectionIdx > 0 && 'mt-3 pt-2 border-t border-slate-200/60 dark:border-white/[.05]')}>
                  {!collapsed && (
                    <div className="mb-1 px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400/90 dark:text-slate-500">
                      {section.heading}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {items.map(({ to, label, icon: Icon, badgeKey }) => {
                      const badge = badgeFor(badgeKey);
                      const isCurrentRoute = to === '/'
                        ? location.pathname === '/'
                        : location.pathname === to || location.pathname.startsWith(`${to}/`);
                      return (
                        <NavLink
                          key={to}
                          to={to}
                          end={to === '/'}
                          onClick={() => {
                            if (!isCurrentRoute) triggerNavFeedback();
                            setMobileOpen(false);
                          }}
                          title={collapsed ? label : undefined}
                          className={({ isActive }) =>
                            cn(
                              'group relative flex items-center gap-2.5 rounded-xl border px-2 py-1.5 transition-all duration-200',
                              collapsed && 'justify-center px-1.5',
                              isActive
                                ? 'border-transparent text-[#5B35F5] dark:text-[#E9E4FF]'
                                : 'border-transparent text-slate-600 hover:border-white/90 hover:bg-white/65 hover:text-slate-900 hover:shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)] dark:text-slate-400 dark:hover:border-white/[.08] dark:hover:bg-white/[.05] dark:hover:text-slate-100',
                            )
                          }
                        >
                          {({ isActive }) => (
                            <>
                              {/* Liquid frosted glass morphing pill (shared layoutId) */}
                              {isActive && (
                                <motion.span
                                  layoutId="sidebar-liquid-pill"
                                  transition={
                                    prefersReducedMotion
                                      ? { duration: 0 }
                                      : { type: 'spring', stiffness: 380, damping: 30, mass: 0.85 }
                                  }
                                  className={cn(
                                    'pointer-events-none absolute inset-0 z-0 rounded-xl border backdrop-blur-md',
                                    'border-[#6D4AFF]/20 bg-gradient-to-r from-[#EDE9FE]/95 via-[#F5F3FF]/90 to-white/85',
                                    'shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_14px_-4px_rgba(109,74,255,0.22)]',
                                    'dark:border-[#8B6DFF]/30 dark:from-[#6D4AFF]/25 dark:via-[#6D4AFF]/15 dark:to-[#1e1b4b]/40',
                                    'dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_6px_20px_-6px_rgba(109,74,255,0.45)]',
                                  )}
                                />
                              )}

                              {/* Left viscous liquid accent bar */}
                              {isActive && !collapsed && (
                                <motion.span
                                  layoutId="sidebar-liquid-bar"
                                  transition={
                                    prefersReducedMotion
                                      ? { duration: 0 }
                                      : { type: 'spring', stiffness: 420, damping: 32 }
                                  }
                                  className="pointer-events-none absolute left-0 top-2 bottom-2 z-10 w-[3px] rounded-r-full bg-gradient-to-b from-[#6D4AFF] via-[#7C5CFF] to-[#4F46E5] shadow-[0_0_8px_rgba(109,74,255,0.45)]"
                                />
                              )}

                              {/* Frosted glass icon slot with organic liquid violet bloom */}
                              <motion.span
                                animate={
                                  isActive && !prefersReducedMotion
                                    ? { scale: [0.94, 1.06, 1] }
                                    : { scale: 1 }
                                }
                                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                className={cn(
                                  'relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-[10px] transition-all duration-200',
                                  isActive
                                    ? 'bg-gradient-to-br from-[#6D4AFF]/15 to-[#8B6DFF]/10 text-[#6D4AFF] ring-1 ring-[#6D4AFF]/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:from-[#6D4AFF]/35 dark:to-[#8B6DFF]/15 dark:text-[#DDD6FE] dark:ring-[#A78BFA]/40 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_0_14px_rgba(109,74,255,0.4)]'
                                    : 'bg-transparent text-slate-500 group-hover:scale-[1.04] group-hover:bg-white/75 group-hover:text-slate-800 group-hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] dark:text-slate-400 dark:group-hover:bg-white/[.08] dark:group-hover:text-white dark:group-hover:shadow-none',
                                )}
                              >
                                <Icon
                                  size={18}
                                  strokeWidth={isActive ? 2 : 1.75}
                                  className="shrink-0 transition-transform duration-200"
                                />
                              </motion.span>

                              {!collapsed && (
                                <span
                                  className={cn(
                                    'relative z-10 truncate text-[13px] tracking-[-0.01em] transition-colors',
                                    isActive
                                      ? 'font-semibold text-[#4C2CE5] dark:text-white'
                                      : 'font-medium text-slate-600 group-hover:text-slate-900 dark:text-slate-300 dark:group-hover:text-white',
                                  )}
                                >
                                  {label}
                                </span>
                              )}
                              {badge != null && !collapsed && (
                                <span className="relative z-10 ml-auto shrink-0 rounded-full bg-rose-500 px-[6px] py-px text-[9.5px] font-bold text-white shadow-xs">
                                  {badge}
                                </span>
                              )}
                              {badge != null && collapsed && (
                                <span className="absolute right-1.5 top-1.5 z-20 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-slate-50 dark:ring-[#0b1020]" />
                              )}
                            </>
                          )}
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </LayoutGroup>
        </nav>

        {/* Footer — one account control opens system links + preferences */}
        <div className="relative z-20 border-t border-slate-200/80 px-2 py-2 dark:border-white/[.07]">
          <div ref={accountMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((o) => !o)}
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              aria-label="Account preferences"
              className={cn(
                'flex w-full items-center gap-2 rounded-xl border border-transparent px-1.5 py-1.5 text-left transition-colors',
                'hover:border-slate-200/90 hover:bg-white/70 dark:hover:border-white/[.08] dark:hover:bg-white/[.05]',
                accountMenuOpen && 'border-primary/25 bg-white/80 shadow-sm dark:bg-white/[.06]',
                collapsed && 'justify-center px-1',
              )}
            >
              <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6D4AFF] to-blue-600 text-[10px] font-semibold text-white shadow-xs">
                {initials}
              </div>
              {!collapsed && (
                <>
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <div className="truncate text-[13px] font-semibold text-ink">{displayName}</div>
                    <div className="truncate text-[11px] text-muted">{roleLabel}</div>
                  </div>
                  <ChevronUp
                    size={16}
                    className={cn('shrink-0 text-muted transition-transform', accountMenuOpen && 'rotate-180')}
                    aria-hidden
                  />
                </>
              )}
            </button>

            {accountMenuOpen && (
              <motion.div
                role="menu"
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  'absolute z-50 overflow-hidden rounded-2xl border border-slate-200/90 bg-surface/95 p-1.5 shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] backdrop-blur-xl dark:border-white/[.1] dark:bg-[#0f1424]/98',
                  collapsed
                    ? 'left-full bottom-0 ml-2 w-[min(240px,calc(100vw-5rem))]'
                    : 'bottom-full left-0 right-0 mb-2',
                )}
              >
                {collapsed && (
                  <div className="border-b border-slate-200/80 px-3 py-2.5 dark:border-white/[.08]">
                    <p className="truncate text-[13px] font-semibold text-ink">{displayName}</p>
                    <p className="truncate text-[11px] text-muted">{roleLabel}</p>
                  </div>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={toggleSound}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-ink transition-colors hover:bg-slate-100/80 dark:hover:bg-white/[.06]"
                >
                  {soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
                  {soundEnabled ? 'Tap sound on' : 'Tap sound off'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={toggleTheme}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-ink transition-colors hover:bg-slate-100/80 dark:hover:bg-white/[.06]"
                >
                  {dark ? <Sun size={17} /> : <Moon size={17} />}
                  {dark ? 'Light mode' : 'Dark mode'}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeAccountMenu();
                    authApi.logout();
                    dispatch(logout());
                    navigate('/login');
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-rose-600 transition-colors hover:bg-rose-50/90 dark:text-rose-400 dark:hover:bg-rose-500/10"
                >
                  <LogOut size={17} />
                  Logout
                </button>
              </motion.div>
            )}
          </div>
        </div>
      </aside>

      {/* ── Main content ────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain pb-safe">
          <LoadErrorBanner />
          <Outlet />
        </main>
      </div>
    </div>
    </OpenSidebarCtx.Provider>
  );
}
