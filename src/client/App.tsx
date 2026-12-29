import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ApiResponses } from '@shared/api';
import {
  Activity,
  CalendarClock,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Settings as SettingsIcon,
} from 'lucide-react';
import {
  PROVIDER_LABEL,
  type Agent,
  type ApprovalListResponse,
  type Department,
  type ImprovementListResponse,
  type Provider,
  type SettingsResponse,
} from '@shared/types';
import { api, post } from './api';
import { AddAgent, type AddAgentStart } from './components/AddAgent';
import { AgentDrawer } from './components/AgentDrawer';
import { RunDrawer } from './components/RunDrawer';
import { PageLoading, Spinner, ToastProvider } from './components/ui';
import { Approvals } from './pages/Approvals';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';
import { Organization } from './pages/Organization';
import { Runs } from './pages/Runs';
import { Schedule } from './pages/Schedule';
import { Settings } from './pages/Settings';
import { friendlyError, initials } from './utils';

type AuthState =
  | { phase: 'loading' }
  | { phase: 'login'; needsSetup: boolean; missing: string[]; needsPasscode?: boolean; canCreate?: boolean }
  | { phase: 'ready' };

interface ShellInfo {
  orgName: string;
  owner: string;
  provider: Provider;
  pendingCount: number;
  pendingImprovements: number;
}

const NAV: { path: string; label: string; icon: ReactNode }[] = [
  { path: '/', label: 'Dashboard', icon: <LayoutDashboard size={17} /> },
  { path: '/organization', label: 'Organization', icon: <Network size={17} /> },
  { path: '/runs', label: 'Runs', icon: <Activity size={17} /> },
  { path: '/approvals', label: 'Approvals', icon: <Inbox size={17} /> },
  { path: '/schedule', label: 'Schedule', icon: <CalendarClock size={17} /> },
  { path: '/settings', label: 'Settings', icon: <SettingsIcon size={17} /> },
];

/** Old bookmarks for the merged screens still land on the right place. */
function canonicalLocation(input: URL): { pathname: string; search: string; hash: string } {
  const url = new URL(input.href);
  if (url.pathname === '/performance') url.pathname = '/';
  else if (url.pathname === '/connect') {
    url.pathname = '/settings';
    url.hash = '#connect';
  }
  return {
    pathname: url.pathname || '/',
    search: url.search || '',
    hash: url.hash || '',
  };
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 64 64" fill="none">
        <path d="M22 20v24M22 32h20M42 20v24" stroke="#1B1A17" strokeWidth="6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function AppInner() {
  const [auth, setAuth] = useState<AuthState>({ phase: 'loading' });
  const [shell, setShell] = useState<ShellInfo | null>(null);
  const [initial] = useState(() => {
    const url = new URL(window.location.href);
    const next = canonicalLocation(url);
    if (next.pathname + next.search + next.hash !== url.pathname + url.search + url.hash) {
      window.history.replaceState({}, '', next.pathname + next.search + next.hash);
    }
    return next;
  });
  const [pathname, setPathname] = useState(initial.pathname);
  const [search, setSearch] = useState(initial.search);
  const [hash, setHash] = useState(initial.hash);
  const [tick, setTick] = useState(0);
  const [runId, setRunId] = useState<string | null>(null);
  const [agentCtx, setAgentCtx] = useState<{ agent: Agent; dept: Department } | null>(null);
  const [adding, setAdding] = useState<AddAgentStart | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  // Only narrow screens hide the menu behind a button.
  const [menuOpen, setMenuOpen] = useState(false);

  const loadShell = useCallback(async () => {
    try {
      const [settingsRes, pendingRes, improvementsRes] = await Promise.all([
        api<SettingsResponse>('/api/settings'),
        api<ApprovalListResponse>('/api/approvals?status=pending&limit=1'),
        api<ImprovementListResponse>('/api/improvements?status=pending&limit=1'),
      ]);
      setShell({
        orgName: settingsRes.settings.org_name,
        owner: settingsRes.settings.owner_name,
        provider: settingsRes.settings.provider,
        pendingCount: pendingRes.total,
        pendingImprovements: improvementsRes.pending,
      });
    } catch {
      // A 401 is handled globally by the hc:unauthorized listener. Other errors keep the last shell.
    }
  }, []);

  // Initial auth check.
  useEffect(() => {
    let alive = true;
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Auth check failed (${res.status}).`);
        return (await res.json()) as ApiResponses['GET /api/auth/me'];
      })
      .then((data) => {
        if (!alive) return;
        if (data.authenticated) {
          setAuth({ phase: 'ready' });
          void loadShell();
        } else {
          setAuth({
            phase: 'login',
            needsSetup: data.needs_setup,
            missing: data.missing ?? [],
            needsPasscode: data.needs_passcode,
            canCreate: data.can_create,
          });
        }
      })
      .catch((err) => {
        if (!alive) return;
        setBootError(friendlyError(err));
        setAuth({ phase: 'login', needsSetup: false, missing: [] });
      });
    return () => {
      alive = false;
    };
  }, [loadShell]);

  // Session expiry or logout in another tab.
  useEffect(() => {
    const onUnauthorized = () => {
      setAuth({ phase: 'login', needsSetup: false, missing: [] });
      setShell(null);
      setRunId(null);
      setAgentCtx(null);
      setAdding(null);
    };
    window.addEventListener('hc:unauthorized', onUnauthorized);
    return () => window.removeEventListener('hc:unauthorized', onUnauthorized);
  }, []);

  // Browser back/forward.
  useEffect(() => {
    const onPop = () => {
      const url = new URL(window.location.href);
      const next = canonicalLocation(url);
      if (next.pathname + next.search + next.hash !== url.pathname + url.search + url.hash) {
        window.history.replaceState({}, '', next.pathname + next.search + next.hash);
      }
      setPathname(next.pathname);
      setSearch(next.search);
      setHash(next.hash);
      setAdding(null);
      setMenuOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Light polling keeps the approval and feedback badges honest while the tab is open.
  useEffect(() => {
    if (auth.phase !== 'ready') return;
    const poll = window.setInterval(async () => {
      try {
        const [approvals, improvements] = await Promise.all([
          api<ApprovalListResponse>('/api/approvals?status=pending&limit=1'),
          api<ImprovementListResponse>('/api/improvements?status=pending&limit=1'),
        ]);
        setShell((prev) =>
          prev ? { ...prev, pendingCount: approvals.total, pendingImprovements: improvements.pending } : prev,
        );
      } catch {
        /* handled globally on 401 */
      }
    }, 30_000);
    return () => window.clearInterval(poll);
  }, [auth.phase]);

  const navigate = useCallback((to: string) => {
    const url = new URL(to, window.location.origin);
    const next = canonicalLocation(url);
    const target = next.pathname + next.search + next.hash;
    if (target !== window.location.pathname + window.location.search + window.location.hash) {
      window.history.pushState({}, '', target);
    }
    setPathname(next.pathname);
    setSearch(next.search);
    setHash(next.hash);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const onChanged = useCallback(() => {
    setTick((t) => t + 1);
    void loadShell();
  }, [loadShell]);

  const onNavClick = (to: string) => {
    setMenuOpen(false);
    setRunId(null);
    setAgentCtx(null);
    setAdding(null);
    navigate(to);
  };

  const handleLoggedIn = () => {
    setBootError(null);
    setAuth({ phase: 'ready' });
    void loadShell();
  };

  const handleLogout = async () => {
    try {
      await post('/api/auth/logout');
    } catch {
      /* clearing local state is what matters */
    }
    setShell(null);
    setRunId(null);
    setAgentCtx(null);
    setAdding(null);
    setAuth({ phase: 'login', needsSetup: false, missing: [] });
  };

  if (auth.phase === 'loading') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <PageLoading label="Loading…" />
      </div>
    );
  }

  if (auth.phase === 'login') {
    return (
      <>
        <Login
          needsSetup={auth.needsSetup}
          missing={auth.missing}
          needsPasscode={auth.needsPasscode}
          canCreate={auth.canCreate}
          onSuccess={handleLoggedIn}
        />
        {bootError ? (
          <div className="toast-wrap">
            <div className="toast error">{bootError}</div>
          </div>
        ) : null}
      </>
    );
  }

  const openAgent = (agent: Agent, dept: Department) => {
    setRunId(null);
    setAgentCtx({ agent, dept });
  };
  const openRun = (id: string) => {
    setAgentCtx(null);
    setRunId(id);
  };
  const openAdd = (start: AddAgentStart) => {
    setAgentCtx(null);
    setAdding(start);
  };

  let page: ReactNode;
  switch (pathname) {
    case '/organization':
      page = <Organization tick={tick} onOpenAgent={openAgent} onNavigate={navigate} onAddAgent={openAdd} />;
      break;
    case '/runs':
      page = <Runs tick={tick} search={search} onOpenRun={openRun} />;
      break;
    case '/approvals':
      page = <Approvals tick={tick} onOpenRun={openRun} onChanged={onChanged} />;
      break;
    case '/schedule':
      page = <Schedule tick={tick} onOpenAgent={openAgent} onChanged={onChanged} />;
      break;
    case '/settings':
      page = (
        <Settings
          tick={tick}
          onNavigate={navigate}
          onAddAgent={openAdd}
          focusConnect={hash === '#connect'}
          onChanged={() => {
            setTick((t) => t + 1);
            void loadShell();
          }}
        />
      );
      break;
    default:
      page = (
        <Dashboard tick={tick} search={search} onOpenRun={openRun} onNavigate={navigate} onRefreshShell={loadShell} />
      );
  }

  const owner = shell?.owner || 'You';
  const pendingCount = shell?.pendingCount ?? 0;
  const pendingImprovements = shell?.pendingImprovements ?? 0;
  const provider = shell?.provider;

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <button type="button" className="brand" onClick={() => onNavClick('/')} aria-label="Headcount dashboard">
          <BrandMark />
          <span className="brand-text">
            <span className="brand-name">Headcount</span>
            <span className="brand-sub" style={{ display: 'block' }}>
              Your team of agents
            </span>
          </span>
        </button>

        <button
          type="button"
          className="menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="workspace-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Menu size={15} aria-hidden="true" />
          {NAV.find((item) => item.path === pathname)?.label ?? 'Menu'}
          {pendingCount > 0 ? <span className="nav-badge">{pendingCount}</span> : null}
        </button>

        <nav id="workspace-nav" className={`nav-group ${menuOpen ? 'open' : ''}`} aria-label="Workspace">
          <div className="nav-label">Workspace</div>
          {NAV.map((item) => {
            const active = pathname === item.path;
            return (
              <button
                key={item.path}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavClick(item.path)}
              >
                <span className="nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="nav-text">{item.label}</span>
                {item.path === '/approvals' && pendingCount > 0 ? (
                  <span className="nav-badge" title={`${pendingCount} waiting for you`}>
                    {pendingCount}
                  </span>
                ) : null}
                {item.path === '/organization' && pendingImprovements > 0 ? (
                  <span
                    className="nav-badge"
                    title={`${pendingImprovements} feedback suggestion${pendingImprovements === 1 ? '' : 's'} ready to review`}
                  >
                    {pendingImprovements}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          {shell ? (
            <div className="sidebar-note" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className={`live-dot ${provider === 'simulation' ? 'sim' : ''}`} />
              {provider === 'simulation' ? 'Simulated work' : `${PROVIDER_LABEL[provider ?? 'simulation']} · live`}
            </div>
          ) : null}
          <div className="owner-card">
            <span className="avatar" aria-hidden="true">
              {initials(owner)}
            </span>
            <span className="owner-meta">
              <strong>{owner}</strong>
              <span>{shell?.orgName || 'Your company'}</span>
              <span className="you-tag">Owner</span>
            </span>
          </div>
          <div className="sidebar-note">Open source, MIT license</div>
          <button type="button" className="sidebar-signout" onClick={() => void handleLogout()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>

        <button type="button" className="mobile-logout" onClick={() => void handleLogout()} aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </aside>

      <main className="main">
        <div className="main-inner">{page}</div>
      </main>

      {agentCtx ? (
        <AgentDrawer
          key={agentCtx.agent.id}
          agent={agentCtx.agent}
          department={agentCtx.dept}
          onClose={() => setAgentCtx(null)}
          onChanged={onChanged}
          onSaved={(updated) =>
            setAgentCtx((ctx) =>
              ctx && ctx.agent.id === updated.id
                ? {
                    ...ctx,
                    agent: {
                      ...ctx.agent,
                      ...updated,
                      pending_approvals: ctx.agent.pending_approvals,
                      runs_7d: ctx.agent.runs_7d,
                    },
                  }
                : ctx,
            )
          }
          onRunStarted={(id) => {
            setAgentCtx(null);
            setRunId(id);
            onChanged();
          }}
          onMoreWork={(agentId) => openAdd({ agentId })}
          onViewRuns={(agentId) => {
            setAgentCtx(null);
            navigate(`/runs?agent=${encodeURIComponent(agentId)}`);
          }}
        />
      ) : null}

      {adding ? (
        <AddAgent
          start={adding}
          onClose={() => setAdding(null)}
          onChanged={onChanged}
          onNavigate={(path) => {
            setAdding(null);
            navigate(path);
          }}
        />
      ) : null}

      {runId ? (
        <RunDrawer
          key={runId}
          runId={runId}
          onClose={() => setRunId(null)}
          onChanged={onChanged}
          onOpenRun={(id) => setRunId(id)}
        />
      ) : null}

      {auth.phase === 'ready' && !shell ? (
        <div style={{ position: 'fixed', bottom: 20, left: 20, zIndex: 60 }} className="muted">
          <Spinner size={14} />
        </div>
      ) : null}
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}
