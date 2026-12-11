export interface PocketSession {
  origin: string;
  token: string;
}

export interface PocketModel {
  id: string;
  name: string;
  isDefault: boolean;
  defaultEffort?: string;
  efforts: { id: string; description?: string }[];
}

export interface PocketTurnOptions {
  mode?: 'plan' | 'default';
  model?: string;
  effort?: string;
  permission?: 'read-only' | 'workspace-write' | 'full-access';
}

export interface PocketThread {
  id: string;
  name?: string | null;
  preview?: string;
  model?: string;
  reasoningEffort?: string;
  cwd: string;
  loaded?: boolean;
  updatedAt?: number;
  recencyAt?: number | null;
  status: { type: string; activeFlags?: string[] };
  latestTurn?: { id: string; status: string; error?: string };
}
export interface PocketEntry {
  turnId: string;
  item: {
    id: string;
    type: string;
    [key: string]: unknown;
  };
}
export interface PocketHistory {
  data: PocketEntry[];
  nextCursor: string | null;
  thread: PocketThread;
  blocked: boolean;
  question: { itemId: string; turnId: string } | null;
  activeCompaction?: { turnId: string; itemId: string; startedAtMs?: number };
}
export interface PocketThreads {
  data: PocketThread[];
  nextCursor: string | null;
}
export interface PocketSubmission {
  id: string;
  threadId: string;
  state: 'sending' | 'accepted' | 'completed' | 'failed' | 'outcome-unknown';
  turnId?: string;
  message?: string;
}
export interface PocketCreation {
  state: 'creating' | 'created' | 'failed' | 'outcome-unknown';
  thread?: PocketThread;
  submission?: PocketSubmission;
  message?: string;
}
export class PocketError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

function privateIPv4(host: string) {
  const fields = host.split('.');
  if (fields.length !== 4 || fields.some(field => !/^\d{1,3}$/.test(field) || Number(field) > 255)) return false;
  const [a, b] = fields.map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128);
}

export function pocketOrigin(value: string) {
  const matched = /^(https?):\/\/([^/?#@\s]+)\/?$/i.exec(value.trim());
  if (!matched) throw new Error('请输入完整的 HTTP 或 HTTPS 服务器地址。');
  const protocol = matched[1].toLowerCase();
  const authority = matched[2];
  if (authority.includes('\\')) throw new Error('Pocket 服务器地址无效。');
  if (protocol === 'http' && !privateIPv4(authority.split(':')[0])) {
    throw new Error('HTTP 请填写局域网或 Tailscale 的私有 IPv4 地址。');
  }
  const parsed = new URL(protocol + '://' + authority);
  // React Native's URL implementation can retain the default slash.
  return parsed.origin;
}

export function parsePocketPairing(value: string) {
  const input = value.trim();
  if (!/^lunel:\/\/pocket-connect(?=[/?#]|$)/i.test(input)) return undefined;
  const match = /^lunel:\/\/pocket-connect\/?\?([^#]+)$/i.exec(input);
  if (!match || input.length > 600) throw new Error('Pocket 二维码格式无效。');
  const fields = new URLSearchParams(match[1]);
  const address = fields.get('address') ?? '';
  const code = fields.get('code') ?? '';
  if (!/^[a-f0-9]{4}(?:-[a-f0-9]{4}){5}$/i.test(code)) throw new Error('Pocket 二维码配对码无效。');
  return { address: pocketOrigin(address), code };
}

function endpoint(origin: string, path: string) {
  return origin + '/api/mobile/' + path;
}

export function pocketImage(session: PocketSession, path?: string) {
  if (!/^\/api\/attachments\/[a-f0-9]{64}$/.test(path ?? '')) return undefined;
  return {
    uri: endpoint(session.origin, path!.slice('/api/'.length)),
    headers: { 'X-Pocket-Client': 'lunel-android', Authorization: 'Bearer ' + session.token },
  };
}

export async function pocketRequest<T>(
  connection: { origin: string; token?: string },
  path: string,
  body?: object,
  signal?: AbortSignal,
  timeoutMs = 25_000,
): Promise<T> {
  const controller = new AbortController();
  let rejectAbort!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const abort = () => {
    // The native fetch (or body read) can take longer to settle after abort.
    rejectAbort(Object.assign(new Error('Pocket request interrupted'), { name: 'AbortError' }));
    controller.abort();
  };
  const timer = setTimeout(abort, timeoutMs);
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  try {
    return await Promise.race([interrupted, (async () => {
      if (controller.signal.aborted) return interrupted;
      const url = endpoint(connection.origin, path);
      const response = await fetch(url, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          'X-Pocket-Client': 'lunel-android',
          ...(connection.token && { Authorization: 'Bearer ' + connection.token }),
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: controller.signal,
      });
      if (response.url && response.url !== url) throw new Error('Pocket 地址返回了重定向。');
      // A revoked credential must be recognized even if the body cannot be read.
      if (response.status === 401) throw new PocketError('Session expired. Pair this device again.', 401);
      const result = await response.json();
      if (!response.ok) throw new PocketError(result?.message || 'Pocket 请求失败。', response.status, typeof result?.error === 'string' ? result.error : undefined);
      return result as T;
    })()]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export function threadPath(id: string, operation: string) {
  return 'threads/' + encodeURIComponent(id) + '/' + operation;
}

export function activeTurn(thread: PocketThread) {
  return thread.status.type === 'active' && thread.latestTurn?.status === 'inProgress' ? thread.latestTurn.id : undefined;
}

export function uncertainWrite(error: unknown) {
  return !(error instanceof PocketError) || error.status >= 500;
}

export function pocketError(error: unknown) {
  if (error instanceof TypeError) return '无法连接 Pocket，请检查地址和网络。';
  if (error instanceof Error && error.name === 'AbortError') return 'Pocket 请求超时。';
  return error instanceof Error ? error.message : 'Pocket 请求失败。';
}

export const threadName = (thread: PocketThread) => thread.name || thread.preview || "未命名会话";
