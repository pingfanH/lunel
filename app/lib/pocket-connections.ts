import { PocketError, pocketRequest, threadName, type PocketSession, type PocketThread } from './pocket-api';
import type { AISession } from '@/plugins/core/ai/types';

export interface PocketConnection {
  origin: string;
  root?: string;
}

export type PocketSessionStatus = 'running' | 'completed' | 'error';

let pendingPocketSession: { connectionId: string; sessionId: string } | null = null;

/** Queue the thread to open after switching hosts and remounting the AI panel. */
export function setPendingPocketSession(connectionId: string, sessionId: string) {
  pendingPocketSession = { connectionId, sessionId };
}

export function clearPendingPocketSession() {
  pendingPocketSession = null;
}

export function consumePendingPocketSession(connectionId: string | null): string | null {
  if (!connectionId || pendingPocketSession?.connectionId !== connectionId) return null;
  const sessionId = pendingPocketSession.sessionId;
  pendingPocketSession = null;
  return sessionId;
}

export function pocketConnectionId(origin: string, root?: string): string {
  return JSON.stringify([origin, root ?? '']);
}

export function pocketConnectionLabel(connection: PocketConnection): string {
  try {
    return new URL(connection.origin).host;
  } catch {
    return connection.origin;
  }
}

export function pocketSessionStatus(thread: PocketThread): PocketSessionStatus {
  const turnStatus = thread.latestTurn?.status;
  if (turnStatus ? turnStatus === 'failed' : thread.status.type === 'systemError') return 'error';
  if (turnStatus ? turnStatus === 'inProgress' : thread.status.type === 'active') return 'running';
  return 'completed';
}

export function pocketThreadSession(thread: PocketThread): AISession {
  const time = thread.recencyAt ?? thread.updatedAt ?? 0;
  const updated = time < 1e12 ? time * 1000 : time;
  return {
    id: thread.id,
    title: threadName(thread),
    backend: 'codex',
    cwd: thread.cwd,
    model: thread.model,
    reasoningEffort: thread.reasoningEffort,
    time: { created: updated, updated },
  };
}

function threadTime(thread: PocketThread): number {
  const value = thread.recencyAt ?? thread.updatedAt ?? 0;
  return value < 1e12 ? value * 1000 : value;
}

export interface PocketSessionEntry {
  thread: PocketThread;
  session: AISession;
  status: PocketSessionStatus;
  updatedAt: number;
}

/** Load all saved threads, with a bounded cursor walk and a complete-load fallback. */
export async function listPocketThreads(session: PocketSession, signal?: AbortSignal): Promise<PocketThread[]> {
  const threads = new Map<string, PocketThread>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const path: string = 'saved-threads' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
    const result: { data: PocketThread[]; nextCursor: string | null } = await pocketRequest(session, path, undefined, signal);
    for (const thread of result.data) threads.set(thread.id, thread);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  if (!threads.size) {
    const all = await pocketRequest<PocketThread[]>(session, 'threads', undefined, signal);
    for (const thread of all) threads.set(thread.id, thread);
  }
  return [...threads.values()].sort((a, b) => threadTime(b) - threadTime(a));
}

/** Read a connection's sessions without coupling callers to the AI transport. */
export async function listConnectionSessions(session: PocketSession, signal?: AbortSignal): Promise<AISession[]> {
  const threads = await listPocketThreads(session, signal);
  return threads.map(pocketThreadSession).sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
}

export function pocketConnectionError(error: unknown): string {
  if (error instanceof PocketError && error.status === 401) return '连接凭据已过期，请重新配对。';
  return error instanceof Error ? error.message : '无法连接 Pocket。';
}
