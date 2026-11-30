import type { D1Database, DurableObjectNamespace, Fetcher } from '@cloudflare/workers-types';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SYNC_ROOM?: DurableObjectNamespace;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_JWK?: string;
  VAPID_SUBJECT?: string;
}

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'pending' | 'suspended';

export interface AuthUserDto {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

export interface AdminUserDto extends AuthUserDto {
  updatedAt: number;
  approvedAt: number | null;
  approvedBy: string | null;
  registrationIp: string | null;
  lastLoginIp: string | null;
}

export type SyncEntityType =
  | 'project'
  | 'section'
  | 'task'
  | 'label'
  | 'filter'
  | 'folder'
  | 'habit'
  | 'habit_checkin'
  | 'pomodoro';
export type ShareRole = 'editor' | 'viewer';

export interface SyncPushItem {
  entityType: SyncEntityType;
  id: string;
  updatedAt: number;
  deletedAt?: number | null;
  projectOwnerId?: string;
  data?: Record<string, unknown>;
}

export interface AuthenticatedContext {
  user: AuthUserDto;
  sessionId: string;
  refreshedCookie?: string;
}
