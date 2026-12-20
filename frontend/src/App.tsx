'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion, MotionConfig } from 'framer-motion';
import {
  Activity,
  BookmarkCheck,
  Compass,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  Settings,
  ShieldCheck,
  Snowflake,
  UserCircle,
  Warehouse,
  X,
} from 'lucide-react';
import { ACTIVE_ROLE_STORAGE_KEY, api, ApiError, SESSION_STORAGE_KEY } from './lib/api';
import { cognitoRefreshSession, cognitoSignOut, isCognitoConfigured } from './lib/cognito';
import {
  clearSessionCookie,
  clearSessionUrl,
  getSessionCookie,
  rotateSession,
  syncSessionUrl,
} from './lib/session';
import { ROLE_LABELS } from './lib/format';
import { ActionSuccessLottie, type ReliefStage } from './components/ActionSuccessLottie';
import type {
  AuditEvent,
  CollectionPoint,
  DemoActor,
  InventoryItem,
  OverviewSummary,
  Reservation,
  Shelter,
  ShelterRequest,
  UserProfile,
  UserRole,
} from './types';
import { AdminView } from './views/AdminView';
import { AuditTrailView } from './views/AuditTrailView';
import { ConcurrencyLabView } from './views/ConcurrencyLabView';
import { InventoryView } from './views/InventoryView';
import { MyPickupsView } from './views/MyPickupsView';
import { OverviewView, type NavTab } from './views/OverviewView';
import { ProfileView } from './views/ProfileView';
import { SettingsView } from './views/SettingsView';
import { ShelterRequestsView } from './views/ShelterRequestsView';
import { VolunteerExploreView } from './views/VolunteerExploreView';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: typeof LayoutDashboard;
  roles: Array<'VOLUNTEER' | 'COLLECTION_COORDINATOR' | 'SHELTER_COORDINATOR' | 'ADMIN'>;
}> = [
  {
    id: 'overview',
    label: 'Overview',
    Icon: LayoutDashboard,
    roles: ['VOLUNTEER', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'ADMIN'],
  },
  { id: 'explore', label: 'Explore Needs', Icon: Compass, roles: ['VOLUNTEER', 'ADMIN'] },
  {
    id: 'pickups',
    label: 'My Pickups',
    Icon: BookmarkCheck,
    roles: ['VOLUNTEER', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'ADMIN'],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    Icon: Warehouse,
    roles: ['COLLECTION_COORDINATOR', 'ADMIN'],
  },
  {
    id: 'requests',
    label: 'Shelter Requests',
    Icon: Package,
    roles: ['SHELTER_COORDINATOR', 'ADMIN'],
  },
  {
    id: 'audit',
    label: 'Audit Trail',
    Icon: Activity,
    roles: ['VOLUNTEER', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'ADMIN'],
  },
  { id: 'concurrency', label: 'Concurrency Lab', Icon: FlaskConical, roles: ['VOLUNTEER', 'ADMIN'] },
  { id: 'admin', label: 'Admin', Icon: ShieldCheck, roles: ['ADMIN'] },
  {
    id: 'profile',
    label: 'Profile',
    Icon: UserCircle,
    roles: ['VOLUNTEER', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'ADMIN'],
  },
  {
    id: 'settings',
    label: 'Settings',
    Icon: Settings,
    roles: ['VOLUNTEER', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'ADMIN'],
  },
];

export function App({ initialTab }: { initialTab?: NavTab } = {}) {
  const searchParams = useSearchParams();
  const initialParam = (searchParams.get('tab') as NavTab | null) ?? initialTab ?? null;
  const validTab = initialParam && NAV_ITEMS.some((i) => i.id === initialParam) ? initialParam : 'overview';
  const [tab, setTab] = useState<NavTab>(validTab);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [actors, setActors] = useState<DemoActor[]>([]);
  const [actorKey, setActorKey] = useState<string>('vol-asha');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [hasSession, setHasSession] = useState(false);
  const [activeViewRole, setActiveViewRole] = useState<UserRole | null>(null);

  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [points, setPoints] = useState<CollectionPoint[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [shelters, setShelters] = useState<Shelter[]>([]);
  const [requests, setRequests] = useState<ShelterRequest[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    msg: string;
    tone: 'success' | 'error';
    stage: ReliefStage;
  } | null>(null);

  const effectiveProfileRole: UserRole =
    profile?.role === 'ADMIN' && activeViewRole ? activeViewRole : (profile?.role ?? 'VOLUNTEER');

  const activeActor: DemoActor | null =
    actors.find((a) => a.key === actorKey) ??
    (profile
      ? {
          key: '',
          userId: profile.userId,
          displayName: profile.displayName,
          role: effectiveProfileRole,
          scopeId: profile.scopeId || undefined,
          isDemo: profile.isDemo,
        }
      : null);

  const visibleNavItems = activeActor
    ? NAV_ITEMS.filter((item) => item.roles.includes(activeActor.role)).map((item) => {
        if (item.id === 'pickups') {
          if (activeActor.role === 'SHELTER_COORDINATOR') {
            return { ...item, label: 'Incoming Deliveries' };
          }
          if (activeActor.role === 'COLLECTION_COORDINATOR') {
            return { ...item, label: 'Hub Pickups' };
          }
          if (activeActor.role === 'ADMIN') {
            return { ...item, label: 'All Reservations' };
          }
        }
        return item;
      })
    : NAV_ITEMS.filter((item) => item.id === 'overview');

  useEffect(() => {
    if (activeActor && !visibleNavItems.some((item) => item.id === tab)) {
      setTab('overview');
    }
  }, [activeActor, tab, visibleNavItems]);

  const showToast = useCallback(
    (msg: string, tone: 'success' | 'error' = 'success', stage?: ReliefStage) => {
      const inferred: ReliefStage =
        stage ??
        (/deliver/i.test(msg)
          ? 'delivered'
          : /pick/i.test(msg)
            ? 'pickup'
            : /cancel|release/i.test(msg)
              ? 'cancelled'
              : /50-request|idempotency|rush/i.test(msg)
                ? 'rush'
                : /stock|donation|quarantine|adjust|point/i.test(msg)
                  ? 'stock'
                  : 'reserved');
      setToast({ msg, tone, stage: inferred });
      window.setTimeout(() => {
        setToast((curr) => (curr?.msg === msg ? null : curr));
      }, 4500);
    },
    [],
  );

  const loadAll = useCallback(
    async (targetActorKey: string) => {
      setLoadError(null);
      try {
        const [meRes, ov, pt, inv, sh, req, res, aud] = await Promise.all([
          api.getMe(targetActorKey),
          api.getOverview(targetActorKey),
          api.getPoints(targetActorKey),
          api.getInventory(targetActorKey),
          api.getShelters(targetActorKey),
          api.getShelterRequests(targetActorKey),
          api.getMyReservations(targetActorKey),
          api.getAuditEvents(targetActorKey),
        ]);
        setProfile(meRes.data.user);
        setSummary(ov.data.summary);
        setPoints(pt.data.points);
        setInventory(inv.data.inventory);
        setShelters(sh.data.shelters);
        setRequests(req.data.requests);
        setReservations(res.data.reservations);
        setEvents(aud.data.events);
      } catch (err) {
        if (err instanceof ApiError && err.statusCode === 401 && isCognitoConfigured()) {
          if (typeof window !== 'undefined') {
            window.localStorage.removeItem(SESSION_STORAGE_KEY);
            window.location.href = '/login';
          }
          return;
        }
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Unable to reach FrostLink API.';
        setLoadError(msg);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const token =
      typeof window !== 'undefined' ? window.localStorage.getItem(SESSION_STORAGE_KEY) : null;
    setHasSession(Boolean(token));

    if (isCognitoConfigured()) {
      const continueWithSession = () => {
        const sid = getSessionCookie() ?? rotateSession();
        syncSessionUrl(sid);
        setHasSession(true);
        const pendingRaw = window.localStorage.getItem('frostlink_pending_onboarding');
        if (pendingRaw) {
          window.localStorage.removeItem('frostlink_pending_onboarding');
          try {
            const pending = JSON.parse(pendingRaw) as { role?: string; scopeId?: string };
            if (pending.role) {
              api
                .completeOnboarding({ role: pending.role, scopeId: pending.scopeId || undefined })
                .catch(() => {
                  // Already onboarded or rejected server-side; continue loading profile
                })
                .finally(() => {
                  loadAll('');
                });
              return;
            }
          } catch {
            // Ignore malformed JSON and continue loading
          }
        }
        loadAll('');
      };

      if (!token) {
        cognitoRefreshSession().then((refreshed) => {
          if (refreshed) {
            window.localStorage.setItem(SESSION_STORAGE_KEY, refreshed);
            continueWithSession();
          } else {
            window.location.replace('/login');
          }
        });
        return;
      }
      continueWithSession();
      return;
    }

    api
      .getDemoActors()
      .then((res) => {
        setActors(res.data.actors);
        const initial =
          res.data.actors.find((a) => a.key === 'vol-asha')?.key ??
          res.data.actors[0]?.key ??
          'admin';
        setActorKey(initial);
        return loadAll(initial);
      })
      .catch(() => {
        setLoadError(
          'Unable to reach FrostLink Django API. Start the backend (`cd backend && .venv/bin/python manage.py runserver 8000`).',
        );
        setLoading(false);
      });
  }, [loadAll]);

  useEffect(() => {
    if (profile?.role === 'ADMIN' && typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(ACTIVE_ROLE_STORAGE_KEY) as UserRole | null;
      if (
        saved &&
        ['ADMIN', 'COLLECTION_COORDINATOR', 'SHELTER_COORDINATOR', 'VOLUNTEER'].includes(saved)
      ) {
        setActiveViewRole(saved);
      } else {
        setActiveViewRole('ADMIN');
      }
    } else if (profile && profile.role !== 'ADMIN') {
      setActiveViewRole(null);
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(ACTIVE_ROLE_STORAGE_KEY);
      }
    }
  }, [profile?.role]);

  const handleSwitchAdminRole = async (nextRole: UserRole) => {
    if (profile?.role !== 'ADMIN') return;
    setActiveViewRole(nextRole);
    if (typeof window !== 'undefined') {
      if (nextRole === 'ADMIN') {
        window.localStorage.removeItem(ACTIVE_ROLE_STORAGE_KEY);
      } else {
        window.localStorage.setItem(ACTIVE_ROLE_STORAGE_KEY, nextRole);
      }
    }
    await loadAll(actorKey);
    showToast(`Switched workspace view to ${ROLE_LABELS[nextRole]}.`);
  };

  const handleLogout = async () => {
    try {
      if (isCognitoConfigured()) {
        cognitoSignOut();
      } else {
        await api.logout();
      }
    } catch {
      // Clear local session regardless
    }
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(ACTIVE_ROLE_STORAGE_KEY);
      clearSessionCookie();
      clearSessionUrl();
      window.location.href = '/login';
    }
  };

  const handleActorChange = (nextKey: string) => {
    setActorKey(nextKey);
    loadAll(nextKey);
  };

  const handleRefresh = useCallback(async () => {
    await loadAll(actorKey);
  }, [actorKey, loadAll]);

  const navigate = (next: NavTab) => {
    setTab(next);
    setMobileMenuOpen(false);
  };

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-[#F5F6F1] text-[#2F4534]">
      {/* Desktop persistent rounded sidebar matching the calm matcha system */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[244px] flex-col border-r border-[#D4DFCE] bg-[#FBFBF8] lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-[#E4ECE0] px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#2F4534] text-[#F9F2E9]">
            <Snowflake className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold tracking-tight text-[#2F4534]">FrostLink</div>
            <div className="text-[11px] text-[#5E755F]">Operations Console</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {visibleNavItems.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                className={`flex min-h-[42px] w-full items-center gap-2.5 rounded-full px-3.5 text-sm font-medium transition-all ${
                  active
                    ? 'bg-[#2F4534] text-[#F9F2E9] shadow-[0_8px_20px_-10px_rgba(47,69,52,0.55)]'
                    : 'text-[#5E755F] hover:bg-[#E8EFE4] hover:text-[#2F4534]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-[#E4ECE0] p-4 text-xs text-[#5E755F]">
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-[38px] w-full items-center gap-2 rounded-full border border-[#D4DFCE] bg-white px-3.5 text-xs font-medium text-[#2F4534] transition-colors hover:bg-[#FDF6F6] hover:text-[#A62626]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {hasSession ? 'Sign out' : 'Sign in / Switch account'}
          </button>
          <div className="px-1 pt-1">
            <div className="font-medium text-[#2F4534]">
              {summary?.storageMode === 'aws-dynamodb' ? 'AWS DynamoDB Mode' : 'Django Transactional Mode'}
            </div>
            <div className="mt-0.5">Demo seed · Not real NGO data</div>
          </div>
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-[#17283B]/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-lg">
            <div className="flex h-14 items-center justify-between border-b border-[#D9E2DC] px-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2F4534] text-[#F9F2E9]">
                  <Snowflake className="h-4 w-4" aria-hidden="true" />
                </div>
                <span className="font-semibold text-[#2F4534]">FrostLink</span>
              </div>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#5E755F]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {visibleNavItems.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(id)}
                  className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-full px-3.5 text-sm font-medium ${
                    tab === id
                      ? 'bg-[#2F4534] text-[#F9F2E9]'
                      : 'text-[#5E755F] hover:bg-[#E8EFE4]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      {/* Main content shell */}
      <div className="flex min-h-screen flex-col lg:pl-[244px]">
        {/* Top bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[#D4DFCE]/80 bg-[#F5F6F1]/90 px-4 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#D4DFCE] bg-white text-[#2F4534] hover:bg-[#E8EFE4] lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="font-semibold text-[#2F4534] lg:hidden">FrostLink</span>
            <span className="hidden text-xs font-medium text-[#5E755F] sm:inline">
              {isCognitoConfigured()
                ? 'Amazon Cognito · Role-Enforced Workspace'
                : 'Demo Mode · Switch role to test permissions:'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!hasSession && actors.length > 0 ? (
              <select
                aria-label="Active demo role"
                value={actorKey}
                onChange={(e) => handleActorChange(e.target.value)}
                className="min-h-[40px] max-w-[200px] rounded-full border border-[#C9D6C3] bg-white px-4 text-xs font-medium text-[#2F4534] sm:max-w-none"
              >
                {actors.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.displayName} — {ROLE_LABELS[a.role]}
                  </option>
                ))}
              </select>
            ) : (
              profile && (
                <>
                  {profile.role === 'ADMIN' && (
                    <select
                      aria-label="Switch active role"
                      value={effectiveProfileRole}
                      onChange={(e) => handleSwitchAdminRole(e.target.value as UserRole)}
                      className="min-h-[40px] rounded-full border border-[#2F4534]/30 bg-[#E8EFE4] px-3.5 text-xs font-semibold text-[#2F4534] transition-colors hover:border-[#2F4534]"
                    >
                      <option value="ADMIN">Role: Admin</option>
                      <option value="COLLECTION_COORDINATOR">Role: Collection Coordinator</option>
                      <option value="SHELTER_COORDINATOR">Role: Shelter Coordinator</option>
                      <option value="VOLUNTEER">Role: Volunteer</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => navigate('profile')}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[#C9D6C3] bg-white px-3.5 text-xs font-medium text-[#2F4534] hover:bg-[#E8EFE4]"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#2F4534] text-[10px] font-semibold text-[#F9F2E9]">
                      {profile.displayName.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="hidden sm:inline">
                      {profile.displayName} · {ROLE_LABELS[effectiveProfileRole]}
                    </span>
                  </button>
                </>
              )
            )}
            <button
              type="button"
              aria-label="Refresh data"
              onClick={handleRefresh}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#C9D6C3] bg-white text-[#2F4534] transition-colors hover:bg-[#E8EFE4]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Body */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pt-5 pb-24 lg:px-6 lg:pb-10">
          {loading ? (
            <div className="space-y-4">
              <div className="h-8 w-64 rounded-lg bg-[#E7ECE9]" />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 rounded-[10px] bg-[#E7ECE9]" />
                ))}
              </div>
              <div className="h-64 rounded-[10px] bg-[#E7ECE9]" />
            </div>
          ) : loadError ? (
            <div className="rounded-[10px] border border-[#EAC4C4] bg-[#FBECEC] p-6 text-sm text-[#A62626]">
              <p className="font-semibold">Backend connection unavailable</p>
              <p className="mt-1">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  handleRefresh();
                }}
                className="mt-3 min-h-[40px] rounded-lg bg-[#A62626] px-4 text-xs font-medium text-white"
              >
                Retry connection
              </button>
            </div>
          ) : (
            activeActor && (
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                {tab === 'overview' && (
                  <OverviewView
                    actor={activeActor}
                    summary={summary}
                    inventory={inventory}
                    requests={requests}
                    events={events}
                    onNavigate={navigate}
                  />
                )}
                {tab === 'explore' && (
                  <VolunteerExploreView
                    actor={activeActor}
                    inventory={inventory}
                    requests={requests}
                    onRefresh={handleRefresh}
                    onGoToPickups={() => navigate('pickups')}
                  />
                )}
                {tab === 'pickups' && (
                  <MyPickupsView
                    actor={activeActor}
                    reservations={reservations}
                    onRefresh={handleRefresh}
                    onToast={showToast}
                  />
                )}
                {tab === 'inventory' && (
                  <InventoryView
                    actor={activeActor}
                    points={points}
                    inventory={inventory}
                    onRefresh={handleRefresh}
                    onToast={showToast}
                  />
                )}
                {tab === 'requests' && (
                  <ShelterRequestsView
                    actor={activeActor}
                    shelters={shelters}
                    requests={requests}
                    onRefresh={handleRefresh}
                    onToast={showToast}
                  />
                )}
                {tab === 'audit' && <AuditTrailView events={events} />}
                {tab === 'concurrency' && (
                  <ConcurrencyLabView onRefresh={handleRefresh} onToast={showToast} />
                )}
                {tab === 'admin' && profile && (
                  <AdminView profile={profile} actorKey={actorKey} onToast={showToast} />
                )}
                {tab === 'profile' && profile && (
                  <ProfileView
                    profile={profile}
                    actorKey={actorKey}
                    onProfileUpdated={(next) => setProfile(next)}
                    onToast={showToast}
                  />
                )}
                {tab === 'settings' && profile && (
                  <SettingsView
                    profile={profile}
                    actorKey={actorKey}
                    onProfileUpdated={(next) => setProfile(next)}
                    onLogout={handleLogout}
                    onToast={showToast}
                    onRefreshAll={handleRefresh}
                  />
                )}
              </motion.div>
            )
          )}
        </main>

        {/* Floating frosted pill bottom navigation dock (matches reference aesthetic) */}
        <nav
          className="fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[#D4DFCE] bg-white/92 p-1.5 shadow-[0_14px_40px_-14px_rgba(29,50,34,0.28)] backdrop-blur-md lg:hidden"
          aria-label="Mobile navigation"
        >
          {visibleNavItems.slice(0, 4).map(({ id, label, Icon }) => {
            const active = tab === id;
            const shortLabel = label.split(' ')[0];
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-all ${
                  active
                    ? 'bg-[#2F4534] text-[#F9F2E9] shadow-[0_6px_16px_-6px_rgba(29,50,34,0.5)]'
                    : 'text-[#5E755F] hover:text-[#2F4534]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Lottie-powered celebration toast for completed actions */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-4 bottom-24 z-50 flex max-w-sm items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-medium shadow-[0_18px_44px_-16px_rgba(29,50,34,0.3)] backdrop-blur-md lg:bottom-6 ${
            toast.tone === 'error'
              ? 'border-[#EAC4C4] bg-[#FDF6F6] text-[#A62626]'
              : 'border-[#C9D6C3] bg-white/95 text-[#2F4534]'
          }`}
        >
          {toast.tone !== 'error' && <ActionSuccessLottie stage={toast.stage} size={46} />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
    </MotionConfig>
  );
}
export default App;
