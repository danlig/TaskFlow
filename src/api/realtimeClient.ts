import { getRealtimeClientId, type SyncPushItemPayload } from './client';

export interface RoomOnlineUser {
  userId: string;
  username: string;
}

export type RealtimeServerMessage =
  | {
      type: 'CONNECTED';
      roomKey: string;
      seq: number;
      onlineUsers: RoomOnlineUser[];
      snapshot?: SyncPushItemPayload[];
      ts: number;
    }
  | {
      type: 'ITEMS_PATCH';
      roomKey: string;
      seq: number;
      items: SyncPushItemPayload[];
      actor?: { userId: string; username: string };
      originClientId?: string | null;
      ts: number;
    }
  | {
      type: 'SYNC_REQUIRED';
      roomKey: string;
      seq: number;
      reason?: string;
      actor?: { userId: string; username: string };
      originClientId?: string | null;
      ts: number;
    }
  | {
      type: 'PRESENCE';
      roomKey: string;
      onlineUsers: RoomOnlineUser[];
      ts: number;
    }
  | {
      type: 'ACK';
      roomKey: string;
      seq: number;
      count: number;
      ts: number;
    }
  | {
      type: 'PONG';
      ts: number;
    }
  | {
      type: 'ERROR';
      code?: string;
      error?: string;
    };

export type RealtimeSocketState = 'connecting' | 'connected' | 'disconnected';

interface RealtimeSocketClientOptions {
  path: string;
  onMessage: (msg: RealtimeServerMessage) => void;
  onStateChange?: (state: RealtimeSocketState) => void;
}

const HEARTBEAT_MS = 45_000;
const INITIAL_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;

export class RealtimeSocketClient {
  private readonly path: string;
  private readonly onMessage: (msg: RealtimeServerMessage) => void;
  private readonly onStateChange?: (state: RealtimeSocketState) => void;

  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;

  constructor(options: RealtimeSocketClientOptions) {
    this.path = options.path;
    this.onMessage = options.onMessage;
    this.onStateChange = options.onStateChange;
  }

  private buildUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sep = this.path.includes('?') ? '&' : '?';
    return `${protocol}//${window.location.host}${this.path}${sep}clientId=${encodeURIComponent(
      getRealtimeClientId()
    )}`;
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          // Raw 'ping' triggers Cloudflare edge auto-response without waking DO from hibernation
          this.ws.send('ping');
        } catch {
          // Ignore send errors
        }
      }
    }, HEARTBEAT_MS);
  }

  private scheduleReconnect(): void {
    if (this.closedManually || this.reconnectTimer !== null) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const delay = Math.min(
      MAX_RECONNECT_MS,
      INITIAL_RECONNECT_MS * Math.pow(2, Math.min(this.reconnectAttempt, 5))
    );
    this.reconnectAttempt += 1;

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  connect(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (this.closedManually) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)
    ) {
      return;
    }

    this.clearTimers();
    this.onStateChange?.('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.buildUrl());
    } catch {
      this.onStateChange?.('disconnected');
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.onStateChange?.('connected');
      this.startHeartbeat();
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      const raw = typeof event.data === 'string' ? event.data : '';
      if (!raw || raw === 'pong') return;
      try {
        const parsed = JSON.parse(raw) as RealtimeServerMessage;
        if (parsed && typeof parsed.type === 'string') {
          this.onMessage(parsed);
        }
      } catch {
        // Ignore malformed messages
      }
    };

    socket.onerror = () => {
      // onclose handles cleanup and reconnect
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearTimers();
      this.onStateChange?.('disconnected');
      if (!this.closedManually) {
        this.scheduleReconnect();
      }
    };
  }

  disconnect(): void {
    this.closedManually = true;
    this.clearTimers();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, 'Client disconnect');
      } catch {
        // Ignore close error
      }
    }
    this.onStateChange?.('disconnected');
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  sendUpsertItems(items: SyncPushItemPayload[]): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || items.length === 0) {
      return false;
    }
    try {
      this.ws.send(
        JSON.stringify({
          type: 'UPSERT_ITEMS',
          items,
        })
      );
      return true;
    } catch {
      return false;
    }
  }
}
