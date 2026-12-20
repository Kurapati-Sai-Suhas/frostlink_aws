import { cognitoRefreshSession } from './cognito';
import type {
  AuditEvent,
  CollectionPoint,
  DemoActor,
  InventoryItem,
  ItemType,
  OverviewSummary,
  Priority,
  RequestStatus,
  Reservation,
  Shelter,
  ShelterRequest,
  UserProfile,
} from '../types';

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly correlationId: string;
  public readonly refreshRequired: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    correlationId: string,
    refreshRequired = false,
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.correlationId = correlationId;
    this.refreshRequired = refreshRequired;
  }
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';
const API_PREFIX = '/api/v1';
export const SESSION_STORAGE_KEY = 'frostlink_session_token';
export const ACTIVE_ROLE_STORAGE_KEY = 'frostlink_active_role';

function getStoredActiveRole(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_ROLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    actorKey?: string;
    token?: string | null;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    _retried?: boolean;
  } = {},
): Promise<{ data: T; statusCode: number; correlationId: string; replayed: boolean }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const bearer = options.token !== undefined ? options.token : getStoredToken();
  if (bearer && !options.actorKey?.startsWith('vol-lab-')) {
    headers['Authorization'] = `Bearer ${bearer}`;
  } else if (options.actorKey) {
    headers['x-demo-actor'] = options.actorKey;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  const activeRole = getStoredActiveRole();
  if (
    activeRole &&
    !path.startsWith('/api/me') &&
    !path.startsWith('/api/admin') &&
    !path.startsWith('/api/auth') &&
    !options.actorKey?.startsWith('vol-lab-')
  ) {
    headers['x-active-role'] = activeRole;
  }

  const targetPath = path.startsWith('/api/')
    ? path.replace(/^\/api\//, `${API_PREFIX}/`)
    : path;

  const res = await fetch(`${API_BASE}${targetPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  // Silently refresh expired Cognito ID token once using the stored refresh token
  if (
    res.status === 401 &&
    !options._retried &&
    options.token === undefined &&
    !options.actorKey?.startsWith('vol-lab-')
  ) {
    const refreshed = await cognitoRefreshSession();
    if (refreshed) {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(SESSION_STORAGE_KEY, refreshed);
        } catch {
          // Ignore storage quota issues
        }
      }
      return request<T>(path, { ...options, token: refreshed, _retried: true });
    }
  }

  const correlationId = res.headers.get('x-correlation-id') ?? 'unknown';
  const replayed = res.headers.get('x-idempotency-replayed') === 'true';
  const json = await res.json();

  if (!res.ok) {
    throw new ApiError(
      res.status,
      json.error ?? 'API_ERROR',
      json.message ?? 'Request failed.',
      json.correlationId ?? correlationId,
      Boolean(json.refreshRequired),
    );
  }

  return { data: json as T, statusCode: res.status, correlationId, replayed };
}

export const api = {
  getHealth: () =>
    request<{ status: string; storageMode: string; authMode: string }>('/api/health'),

  signup: (payload: {
    email: string;
    password: string;
    fullName: string;
    displayName?: string;
    phone?: string;
    role: string;
    scopeId?: string;
  }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/signup', {
      method: 'POST',
      token: null,
      body: payload,
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      token: null,
      body: payload,
    }),

  logout: () =>
    request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getMe: (actorKey?: string) =>
    request<{ user: UserProfile }>('/api/me', { actorKey }),

  completeOnboarding: (payload: { role: string; scopeId?: string }) =>
    request<{ user: UserProfile }>('/api/me/onboarding', {
      method: 'POST',
      body: payload,
    }),

  updateMyProfile: (payload: { fullName?: string; displayName?: string; phone?: string }, actorKey?: string) =>
    request<{ user: UserProfile }>('/api/me/profile', {
      method: 'PATCH',
      actorKey,
      body: payload,
    }),

  updateMyNotifications: (prefs: Record<string, boolean>, actorKey?: string) =>
    request<{ user: UserProfile }>('/api/me/notifications', {
      method: 'PATCH',
      actorKey,
      body: prefs,
    }),

  adminListUsers: (search = '', role = 'ALL', actorKey?: string) =>
    request<{ users: UserProfile[] }>(
      `/api/admin/users?search=${encodeURIComponent(search)}&role=${encodeURIComponent(role)}`,
      { actorKey },
    ),

  adminGrantRole: (
    payload: { email: string; role: string; scopeId?: string },
    actorKey?: string,
  ) =>
    request<{
      email: string;
      role: string;
      scopeId: string;
      appliedImmediately: boolean;
      user: UserProfile | null;
    }>('/api/admin/users/grant-role', {
      method: 'POST',
      actorKey,
      body: payload,
    }),

  adminUpdateUser: (
    userId: string,
    payload: { role?: string; scopeId?: string; organisation?: string; accountStatus?: string },
    actorKey?: string,
  ) =>
    request<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      actorKey,
      body: payload,
    }),

  getDemoActors: () => request<{ actors: DemoActor[] }>('/api/demo/actors'),

  getOverview: (actorKey: string) =>
    request<{ summary: OverviewSummary }>('/api/overview', { actorKey }),

  getPoints: (actorKey: string) =>
    request<{ points: CollectionPoint[] }>('/api/points', { actorKey }),

  createPoint: (
    actorKey: string,
    payload: { name: string; address: string; contactLabel?: string },
  ) =>
    request<{ point: CollectionPoint }>('/api/points', {
      method: 'POST',
      actorKey,
      body: payload,
    }),

  getInventory: (actorKey: string) =>
    request<{ inventory: InventoryItem[] }>('/api/inventory', { actorKey }),

  recordStockMovement: (
    actorKey: string,
    pointId: string,
    payload: {
      itemType: ItemType;
      movementType: 'DONATION_ADDED' | 'ADJUSTMENT' | 'QUARANTINE';
      quantity: number;
      direction?: 'ADD' | 'REMOVE';
      reason?: string;
      conditionNote?: string;
    },
  ) =>
    request<{ inventory: InventoryItem }>(
      `/api/points/${encodeURIComponent(pointId)}/stock-movements`,
      { method: 'POST', actorKey, body: payload },
    ),

  getShelters: (actorKey: string) =>
    request<{ shelters: Shelter[] }>('/api/shelters', { actorKey }),

  getShelterRequests: (actorKey: string, status?: string) =>
    request<{ requests: ShelterRequest[] }>(
      `/api/shelter-requests${status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : ''}`,
      { actorKey },
    ),

  createShelterRequest: (
    actorKey: string,
    payload: {
      shelterId: string;
      itemType: ItemType;
      requested: number;
      priority: Priority;
      dueDate: string;
      notes?: string;
    },
  ) =>
    request<{ request: ShelterRequest }>('/api/shelter-requests', {
      method: 'POST',
      actorKey,
      body: payload,
    }),

  updateShelterRequest: (
    actorKey: string,
    requestId: string,
    payload: {
      expectedVersion: number;
      requested?: number;
      priority?: Priority;
      status?: RequestStatus;
      notes?: string;
      reason?: string;
    },
  ) =>
    request<{ request: ShelterRequest }>(`/api/shelter-requests/${encodeURIComponent(requestId)}`, {
      method: 'PATCH',
      actorKey,
      body: payload,
    }),

  reserveStock: (
    actorKey: string,
    payload: {
      pointId: string;
      requestId: string;
      quantity: number;
      notes?: string;
      expectedStockVersion?: number;
      expectedRequestVersion?: number;
    },
    idempotencyKey: string,
  ) =>
    request<{ reservation: Reservation; replayed: boolean }>('/api/reservations', {
      method: 'POST',
      actorKey,
      idempotencyKey,
      body: payload,
    }),

  getMyReservations: (actorKey: string) =>
    request<{ reservations: Reservation[] }>('/api/me/reservations', { actorKey }),

  getReservationDetail: (actorKey: string, id: string) =>
    request<{ reservation: Reservation; events: AuditEvent[] }>(
      `/api/reservations/${encodeURIComponent(id)}`,
      { actorKey },
    ),

  markPickedUp: (actorKey: string, id: string, expectedVersion: number, note?: string) =>
    request<{ reservation: Reservation }>(`/api/reservations/${encodeURIComponent(id)}/pickup`, {
      method: 'POST',
      actorKey,
      body: { expectedVersion, note },
    }),

  markDelivered: (actorKey: string, id: string, expectedVersion: number, note?: string) =>
    request<{ reservation: Reservation }>(`/api/reservations/${encodeURIComponent(id)}/delivery`, {
      method: 'POST',
      actorKey,
      body: { expectedVersion, note },
    }),

  reportIssue: (actorKey: string, id: string, expectedVersion: number, reason: string) =>
    request<{ reservation: Reservation }>(`/api/reservations/${encodeURIComponent(id)}/issue`, {
      method: 'POST',
      actorKey,
      body: { expectedVersion, reason },
    }),

  cancelReservation: (actorKey: string, id: string, expectedVersion: number, reason?: string) =>
    request<{ reservation: Reservation }>(`/api/reservations/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      actorKey,
      body: { expectedVersion, reason },
    }),

  getAuditEvents: (actorKey: string) =>
    request<{ events: AuditEvent[] }>('/api/audit', { actorKey }),

  resetDemo: (actorKey: string, preset: 'standard' | 'concurrency' = 'standard') =>
    request<{ ok: boolean; preset: string; resetAt: string }>('/api/demo/reset', {
      method: 'POST',
      actorKey,
      body: { preset },
    }),
};

export function makeIdempotencyKey(prefix = 'res'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${Date.now()}-${rand}`;
}
