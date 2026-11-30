import type {
  AdminUser,
  AuthUser,
  Habit,
  HabitCheckIn,
  Label,
  PomodoroState,
  Project,
  ProjectCollaborator,
  ProjectFolder,
  ProjectInvite,
  ProjectMember,
  ProjectPublicLink,
  PublicProjectPayload,
  SavedFilter,
  Section,
  ShareRole,
  SyncEntityType,
  Task,
  UserRole,
  UserStatus,
} from '../types/todo';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: (() => void) | null = null;

const REALTIME_CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function getRealtimeClientId(): string {
  return REALTIME_CLIENT_ID;
}

export function setApiUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    skipUnauthorizedCallback?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    'X-TaskFlow-Request': '1',
    'X-TaskFlow-Client-Id': REALTIME_CLIENT_ID,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && timeoutMs > 0
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller?.signal,
    });
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }

  let payload: Record<string, unknown> | null = null;
  const contentType = response.headers.get('Content-Type') ?? '';
  const isJson = contentType.includes('application/json');
  if (isJson) {
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      isJson &&
      typeof payload?.error === 'string' &&
      !options.skipUnauthorizedCallback &&
      unauthorizedHandler
    ) {
      unauthorizedHandler();
    }
    const msg =
      typeof payload?.error === 'string'
        ? payload.error
        : `Errore di rete (${response.status})`;
    const code = typeof payload?.code === 'string' ? payload.code : undefined;
    throw new ApiError(response.status, msg, code);
  }

  if (!isJson || payload === null) {
    throw new Error('Connessione non disponibile o portale di rete rilevato');
  }

  return payload as T;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  user: AuthUser | null;
  hasUsers: boolean;
}

export type RegisterResponse =
  | { pending: false; user: AuthUser }
  | { pending: true; username: string; message: string };

export interface SyncPushItemPayload {
  entityType: SyncEntityType;
  id: string;
  updatedAt: number;
  deletedAt?: number | null;
  projectOwnerId?: string;
  data?: Record<string, unknown>;
}

export type RemoteProject = Project & { updatedAt: number; deletedAt: number | null };
export type RemoteSection = Section & { updatedAt: number; deletedAt: number | null };
export type RemoteTask = Omit<Task, 'notifiedAt'> & { updatedAt: number; deletedAt: number | null };
export type RemoteLabel = Label & { updatedAt: number; deletedAt: number | null };
export type RemoteFilter = SavedFilter & { updatedAt: number; deletedAt: number | null };
export type RemoteFolder = ProjectFolder & { updatedAt: number; deletedAt: number | null };
export type RemoteHabit = Habit & { updatedAt: number; deletedAt: number | null };
export type RemoteHabitCheckIn = HabitCheckIn & { updatedAt: number; deletedAt: number | null };

export interface SyncPullResponse {
  full: boolean;
  cursor: number;
  projects: RemoteProject[];
  sections: RemoteSection[];
  tasks: RemoteTask[];
  labels: RemoteLabel[];
  filters: RemoteFilter[];
  folders?: RemoteFolder[];
  habits?: RemoteHabit[];
  habitCheckIns?: RemoteHabitCheckIn[];
  pomodoro?: PomodoroState | null;
  sharedCounts?: Record<string, number>;
  sharedFolderCounts?: Record<string, number>;
  projectMembers?: Record<string, ProjectMember[]>;
  shared?: {
    projects: RemoteProject[];
    sections: RemoteSection[];
    tasks: RemoteTask[];
    folders?: RemoteFolder[];
  };
}

export interface SyncPushResponse {
  cursor: number;
  applied: number;
  skipped: number;
}

export interface SyncReplaceResponse {
  cursor: number;
  replaced: number;
}

export const api = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return apiFetch<AuthStatusResponse>('/api/auth/status', {
      skipUnauthorizedCallback: true,
      timeoutMs: 6000,
    });
  },

  register(username: string, password: string): Promise<RegisterResponse> {
    return apiFetch<RegisterResponse>('/api/auth/register', {
      method: 'POST',
      body: { username, password },
      skipUnauthorizedCallback: true,
    });
  },

  login(username: string, password: string): Promise<{ user: AuthUser }> {
    return apiFetch<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: { username, password },
      skipUnauthorizedCallback: true,
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      skipUnauthorizedCallback: true,
    });
  },

  logoutAll(): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>('/api/auth/logout-all', { method: 'POST' });
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean; user: AuthUser }> {
    return apiFetch<{ ok: boolean; user: AuthUser }>('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
      skipUnauthorizedCallback: true,
    });
  },

  pullSync(since: number): Promise<SyncPullResponse> {
    return apiFetch<SyncPullResponse>(`/api/sync?since=${encodeURIComponent(String(since))}`);
  },

  pushSync(items: SyncPushItemPayload[]): Promise<SyncPushResponse> {
    return apiFetch<SyncPushResponse>('/api/sync/push', {
      method: 'POST',
      body: { items },
    });
  },

  replaceSync(items: SyncPushItemPayload[]): Promise<SyncReplaceResponse> {
    return apiFetch<SyncReplaceResponse>('/api/sync/replace', {
      method: 'POST',
      body: { items },
    });
  },

  adminGetUsers(): Promise<{ users: AdminUser[]; pendingCount: number }> {
    return apiFetch<{ users: AdminUser[]; pendingCount: number }>('/api/admin/users');
  },

  adminApproveUser(userId: string): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}/approve`, {
      method: 'POST',
    });
  },

  adminRejectUser(userId: string): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}/reject`, {
      method: 'POST',
    });
  },

  adminUpdateUser(
    userId: string,
    patch: { status?: Extract<UserStatus, 'active' | 'suspended'>; role?: UserRole }
  ): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: patch,
    });
  },

  adminResetPassword(userId: string, temporaryPassword: string): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
      {
        method: 'POST',
        body: { temporaryPassword },
      }
    );
  },

  adminDeleteUser(userId: string): Promise<{ ok: boolean }> {
    return apiFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
  },

  getProjectShares(projectId: string): Promise<{
    collaborators: ProjectCollaborator[];
    invites: ProjectInvite[];
    publicLink: ProjectPublicLink | null;
  }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/shares`);
  },

  shareProjectWithUser(
    projectId: string,
    username: string,
    role: ShareRole
  ): Promise<{ collaborator: ProjectCollaborator }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/shares`, {
      method: 'POST',
      body: { username, role },
    });
  },

  updateProjectShareRole(
    projectId: string,
    targetUserId: string,
    role: ShareRole
  ): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/projects/${encodeURIComponent(projectId)}/shares/${encodeURIComponent(targetUserId)}`,
      {
        method: 'PATCH',
        body: { role },
      }
    );
  },

  removeProjectCollaborator(projectId: string, targetUserId: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/projects/${encodeURIComponent(projectId)}/shares/${encodeURIComponent(targetUserId)}`,
      { method: 'DELETE' }
    );
  },

  leaveSharedProject(projectId: string, ownerId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/leave`, {
      method: 'POST',
      body: { ownerId },
    });
  },

  createProjectInvite(projectId: string, role: ShareRole): Promise<{ invite: ProjectInvite }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/invites`, {
      method: 'POST',
      body: { role },
    });
  },

  revokeProjectInvite(projectId: string, inviteId: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/projects/${encodeURIComponent(projectId)}/invites/${encodeURIComponent(inviteId)}`,
      { method: 'DELETE' }
    );
  },

  joinProjectInvite(code: string): Promise<{
    joined: boolean;
    alreadyOwner?: boolean;
    projectId: string;
    projectName: string;
    ownerUsername?: string;
    role?: ShareRole;
  }> {
    return apiFetch('/api/invites/join', {
      method: 'POST',
      body: { code },
    });
  },

  setProjectPublicLink(
    projectId: string,
    enabled: boolean,
    regenerate = false
  ): Promise<{ publicLink: ProjectPublicLink }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/public-link`, {
      method: 'PUT',
      body: { enabled, regenerate },
    });
  },

  deleteProjectPublicLink(projectId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/public-link`, {
      method: 'DELETE',
    });
  },

  makeProjectPrivate(projectId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/make-private`, {
      method: 'POST',
    });
  },

  getPublicProject(token: string): Promise<PublicProjectPayload> {
    return apiFetch(`/api/public/projects/${encodeURIComponent(token)}`, {
      skipUnauthorizedCallback: true,
    });
  },

  getFolderShares(folderId: string): Promise<{ collaborators: ProjectCollaborator[] }> {
    return apiFetch(`/api/folders/${encodeURIComponent(folderId)}/shares`);
  },

  shareFolderWithUser(
    folderId: string,
    username: string,
    role: ShareRole
  ): Promise<{ collaborator: ProjectCollaborator }> {
    return apiFetch(`/api/folders/${encodeURIComponent(folderId)}/shares`, {
      method: 'POST',
      body: { username, role },
    });
  },

  updateFolderShareRole(
    folderId: string,
    targetUserId: string,
    role: ShareRole
  ): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/folders/${encodeURIComponent(folderId)}/shares/${encodeURIComponent(targetUserId)}`,
      {
        method: 'PATCH',
        body: { role },
      }
    );
  },

  removeFolderCollaborator(folderId: string, targetUserId: string): Promise<{ ok: boolean }> {
    return apiFetch(
      `/api/folders/${encodeURIComponent(folderId)}/shares/${encodeURIComponent(targetUserId)}`,
      { method: 'DELETE' }
    );
  },

  leaveSharedFolder(folderId: string, ownerId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/folders/${encodeURIComponent(folderId)}/leave`, {
      method: 'POST',
      body: { ownerId },
    });
  },

  makeFolderPrivate(folderId: string): Promise<{ ok: boolean }> {
    return apiFetch(`/api/folders/${encodeURIComponent(folderId)}/make-private`, {
      method: 'POST',
    });
  },

  getVapidPublicKey(): Promise<{ publicKey: string }> {
    return apiFetch('/api/push/vapid-public-key', {
      skipUnauthorizedCallback: true,
    });
  },

  subscribePush(payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    timezone: string;
  }): Promise<{ ok: true }> {
    return apiFetch('/api/push/subscribe', {
      method: 'POST',
      body: payload,
    });
  },

  unsubscribePush(endpoint: string): Promise<{ ok: true }> {
    return apiFetch('/api/push/subscribe', {
      method: 'DELETE',
      body: { endpoint },
    });
  },

  sendTestPush(): Promise<{ sent: number; failed: number; removed: number }> {
    return apiFetch('/api/push/test', {
      method: 'POST',
    });
  },
};
