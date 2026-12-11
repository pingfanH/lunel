import { randomUUID } from 'expo-crypto';
import type { Message, Response } from '@/contexts/ConnectionContext';
import type { AIFileAttachment, AIMessage, AIPart, AIQuestion, AIProvider, AISession, CodexPromptOptions, CodexSkill, ModelRef } from '@/plugins/core/ai/types';
import { pocketSessionStatus, pocketThreadSession as asSession } from '../pocket-connections';
import {
  activeTurn, PocketError, pocketError, pocketImage, pocketRequest, threadPath, uncertainWrite,
  type PocketCreation, type PocketEntry, type PocketHistory, type PocketModel, type PocketSession, type PocketSubmission, type PocketTurnOptions,
  type PocketThread, type PocketThreads,
} from '../pocket-api';

function activityState(item: Record<string, unknown>): AIPart["state"] {
  const status = String(item.status ?? "").toLowerCase();
  if (["failed", "error", "declined", "cancelled"].includes(status)) return "error";
  if (["completed", "success", "done"].includes(status)) return "completed";
  return "running";
}

function activityPreview(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value) && value.length) return value.join("\n");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "message", "output", "query", "prompt", "path", "review", "revisedPrompt", "failure"]) {
      const candidate = activityPreview(record[key]);
      if (candidate) return candidate;
    }
  }
  return undefined;
}

function asActivity(item: Record<string, unknown>, id: string): AIPart | undefined {
  const type = String(item.type ?? "");
  let input: unknown = item;
  let output: unknown;
  let text: string | undefined;
  switch (type) {
    case "hookPrompt":
      text = Array.isArray(item.fragments)
        ? item.fragments.map(fragment => activityPreview(fragment)).filter(Boolean).join("\n")
        : undefined;
      break;
    case "functionCallOutput":
      input = { name: item.name, namespace: item.namespace };
      output = item.output;
      text = [item.name, activityPreview(item.output)].filter(Boolean).join(" · ");
      break;
    case "fileChange":
      text = Array.isArray(item.changes)
        ? item.changes.map(change => activityPreview((change as Record<string, unknown>).path)).filter(Boolean).join("\n")
        : undefined;
      break;
    case "mcpToolCall":
      input = item.arguments;
      output = item.result ?? item.error;
      text = [item.server, item.tool].filter(Boolean).join(" · ");
      break;
    case "dynamicToolCall":
      input = item.arguments;
      output = item.contentItems ?? item.error;
      text = [item.namespace, item.tool].filter(Boolean).join(" · ");
      break;
    case "collabAgentToolCall":
      text = [item.tool, item.prompt].filter(Boolean).join(" · ");
      break;
    case "subAgentActivity":
      text = [item.kind, item.agentPath].filter(Boolean).join(" · ");
      break;
    case "webSearch":
      text = activityPreview(item.query) ?? activityPreview(item.action);
      output = item.results;
      break;
    case "imageView":
      text = activityPreview(item.path);
      break;
    case "sleep":
      text = activityPreview(item);
      break;
    case "imageGeneration":
      text = activityPreview(item.revisedPrompt) ?? activityPreview(item.savedPath);
      output = item.savedPath ?? item.image;
      break;
    case "enteredReviewMode":
    case "exitedReviewMode":
      text = activityPreview(item.review);
      break;
    case "contextCompaction":
      return { id, type: "activity", activityKind: type, state: "completed" };
    default:
      text = activityPreview(item);
      break;
  }
  return {
    id,
    type: "activity",
    activityKind: type,
    state: activityState(item),
    input,
    ...(output !== undefined && { output }),
    ...(text && { text }),
  };
}

function asMessages(entries: PocketEntry[], session: PocketSession, head?: PocketHistory): AIMessage[] {
  const messages: AIMessage[] = [];
  const latest = head?.thread.latestTurn;
  for (const { item, turnId } of entries) {
    const id = item.id;
    if (item.type === 'turnStopped') {
      const stoppedId = 'pocket-stopped-' + turnId;
      messages.push({ id: stoppedId, role: 'assistant', metadata: { pocketStoppedTurnId: turnId }, parts: [{
        id: stoppedId, type: 'activity', activityKind: 'turnStopped', state: 'completed',
      }] });
      continue;
    }
    if (item.type === 'turnFailure') {
      const failureId = 'pocket-failure-' + turnId;
      messages.push({ id: failureId, role: 'assistant', parts: [{
        id: failureId, type: 'activity', activityKind: 'turnFailed', state: 'error',
        text: typeof item.text === 'string' ? item.text : undefined,
        currentFailure: latest?.id === turnId && latest.status === 'failed',
      }] });
      continue;
    }
    if (item.type === 'userMessage') {
      const parts: AIPart[] = [];
      const contents = Array.isArray(item.content) ? item.content : [];
      for (const [index, content] of contents.entries()) {
        if (content?.type === 'text' && typeof content.text === 'string') {
          parts.push({ id: id + '-' + index, type: 'text', text: content.text });
        }
        const source = pocketImage(session, typeof content?.url === 'string' ? content.url : undefined);
        if (source) {
          parts.push({ id: id + '-' + index, type: 'file', mime: 'image/jpeg', url: source.uri, headers: source.headers });
        }
      }
      if (!parts.length && typeof item.text === 'string') parts.push({ id, type: 'text', text: item.text });
      if (parts.length) messages.push({
        id, role: 'user', parts,
        ...(typeof item.clientId === 'string' && { metadata: { clientSubmissionId: item.clientId } }),
      });
      continue;
    }

    let part: AIPart | undefined;
    if (item.type === 'agentMessage' && typeof item.text === 'string') part = { id, type: 'text', text: item.text };
    if (item.type === 'reasoning') {
      const text = Array.isArray(item.summary)
        ? item.summary.filter((value): value is string => typeof value === 'string').join('\n')
        : typeof item.text === 'string' ? item.text : '';
      if (text) part = { id, type: 'reasoning', text };
    }
    if (item.type === 'plan' && typeof item.text === 'string') part = { id, type: 'plan', text: item.text };
    if (item.type === 'commandExecution') {
      part = {
        id, type: 'tool', name: 'shell',
        state: item.status === 'inProgress' ? 'running' : item.status === 'completed' ? 'completed' : 'error',
        input: { command: item.command }, output: item.aggregatedOutput,
      };
    }
    if (item.type === 'userInput' || item.type === 'requestUserInput') {
      const text = Array.isArray(item.questions)
        ? item.questions.map(question => [question?.title, ...(question?.options ?? [])].filter(Boolean).join('\n')).join('\n\n')
        : undefined;
      if (text) part = { id, type: 'text', text };
    }
    if (!part) part = asActivity(item, id);
    if (!part) continue;
    const messageId = 'pocket-' + turnId;
    const previous = messages.at(-1);
    if (previous?.id.startsWith(messageId + '-')) previous.parts.push(part);
    else messages.push({ id: messageId + '-' + id, role: 'assistant', parts: [part] });
  }
  const compacting = head?.activeCompaction;
  if (compacting) {
    // Keep live status out of the cached history and out of message part merges.
    const id = 'pocket-compacting-' + compacting.turnId + '-' + compacting.itemId;
    messages.push({ id, role: 'assistant', parts: [{
      id, type: 'activity', activityKind: 'contextCompaction', state: 'running',
      ...(compacting.startedAtMs !== undefined && { time: { start: compacting.startedAtMs } }),
    }] });
  }
  if (head?.blocked) {
    const id = 'pocket-approval-' + (latest?.id ?? 'current');
    const part: AIPart = {
      id, type: 'activity', activityKind: 'waitingApproval', state: 'running',
      text: 'Codex 正在等待你在电脑端确认操作',
    };
    messages.push({ id, role: 'assistant', parts: [part] });
  }
  return messages;
}

interface CachedHistory {
  head: PocketHistory;
  entries: PocketEntry[];
}

interface HistoryBackfill {
  anchor: string;
  cursor: string;
  remaining: number;
  running?: boolean;
}

const entryKey = (entry: PocketEntry) => entry.turnId + '/' + entry.item.id;

// Replace the overlapping window; retain older rows already on the device.
function mergeHistory(older: PocketEntry[], window: PocketEntry[]) {
  const positions = new Map(older.map((entry, index) => [entryKey(entry), index]));
  const first = window.find(entry => positions.has(entryKey(entry)));
  const prefix = first ? older.slice(0, positions.get(entryKey(first))!) : older;
  const merged = new Map(prefix.map(entry => [entryKey(entry), entry]));
  for (const entry of window) {
    merged.delete(entryKey(entry));
    merged.set(entryKey(entry), entry);
  }
  return [...merged.values()];
}

interface PendingSubmission {
  input: { text: string; images: { dataUrl: string }[]; clientSubmissionId: string; expectedTurnId?: string; question?: PocketHistory['question']; options?: PocketTurnOptions; skills?: Pick<CodexSkill, 'name' | 'path'>[] };
  signature: string;
}

class PendingSubmissionError extends Error {
  constructor(readonly submissionId: string, message: string) {
    super(message);
  }
}

type TerminalUpdate = {
  terminalId: string;
  version: number;
  frame?: Record<string, unknown>;
  code?: number;
};

type PendingTerminalScroll = {
  payload: Record<string, unknown>;
  request?: Promise<Record<string, unknown>>;
};

export class PocketTransport {
  private readonly abortController = new AbortController();
  private readonly threads = new Map<string, PocketThread>();
  private readonly transcripts = new Map<string, CachedHistory>();
  private readonly reading = new Map<string, Promise<CachedHistory>>();
  private readonly backfills = new Map<string, HistoryBackfill>();
  private readonly submissions = new Map<string, PendingSubmission>();
  private readonly creations = new Map<string, {
    input: { clientRequestId: string; directory: string; text: string };
    request?: Promise<AISession>;
  }>();
  private selectedDirectory?: string;
  private workspaceThreadId?: string;
  private terminalTimer?: ReturnType<typeof setTimeout>;
  private pollingTerminal = false;
  private readonly terminalVersions = new Map<string, number>();
  private readonly terminalWrites = new Map<string, Promise<unknown>>();
  private readonly pendingTerminalScrolls = new Map<string, PendingTerminalScroll>();
  private questionIds = new Map<string, string>();

  constructor(
    readonly session: PocketSession,
    readonly defaultDirectory: string,
    private readonly emit: (message: Message) => void,
  ) {}

  close() {
    this.abortController.abort();
    clearTimeout(this.terminalTimer);
  }

  setWorkspace(threadId?: string) { this.workspaceThreadId = threadId; }

  workspaceInfo() {
    return this.workspace<{ rootDir: string; terminal: boolean }>('workspace', 'info', {});
  }

  writeTerminal(action: string, payload: Record<string, unknown>) {
    const id = String(payload.terminalId ?? '');
    const pending = this.pendingTerminalScrolls.get(id);
    if (action === 'scroll' && pending?.request) {
      pending.payload = payload;
      return pending.request;
    }
    // Coalesce only adjacent scrolls that have not started. Input and other
    // operations are barriers, so a return to the bottom stays before a write.
    const entry: PendingTerminalScroll | undefined = action === 'scroll' ? { payload } : undefined;
    if (entry) this.pendingTerminalScrolls.set(id, entry);
    else this.pendingTerminalScrolls.delete(id);
    const previous = this.terminalWrites.get(id);
    const request = (previous ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (entry && this.pendingTerminalScrolls.get(id) === entry) this.pendingTerminalScrolls.delete(id);
      const result = await this.workspace('terminal', action, entry?.payload ?? payload);
      if (entry && this.terminalVersions.has(id) && !this.pollingTerminal) {
        clearTimeout(this.terminalTimer);
        this.terminalTimer = setTimeout(() => void this.pollTerminals(), 0);
      }
      return result;
    });
    if (entry) entry.request = request;
    this.terminalWrites.set(id, request);
    void request.finally(() => {
      if (this.terminalWrites.get(id) === request) this.terminalWrites.delete(id);
    }).catch(() => {});
    return request;
  }

  private async workspace<T extends Record<string, unknown>>(
    namespace: string, action: string, payload: Record<string, unknown>, boundThreadId?: string | null,
  ) {
    const threadId = boundThreadId === undefined ? this.workspaceThreadId : boundThreadId ?? undefined;
    if (threadId && (namespace !== 'terminal' || action === 'spawn') && this.threads.get(threadId)?.loaded === false) {
      await this.history(threadId);
    }
    const timeout = namespace === 'git' && ['push', 'pull', 'commit'].includes(action) ? 100_000 : 25_000;
    return pocketRequest<T>(this.session, 'workspace', { namespace, action, payload, threadId },
      this.abortController.signal, timeout);
  }

  private async pollTerminals() {
    if (this.pollingTerminal || this.abortController.signal.aborted) return;
    this.pollingTerminal = true;
    let delay = 400;
    try {
      const { terminals } = await this.workspace<{ terminals: TerminalUpdate[] }>(
        'terminal', 'read', { cursors: Object.fromEntries(this.terminalVersions) },
      );
      if (terminals.length) delay = 125;
      for (const item of terminals) {
        if (!this.terminalVersions.has(item.terminalId)) continue;
        const emit = (action: string, payload: Record<string, unknown>) => this.emit({
          v: 1, id: item.terminalId + ':' + item.version, ns: 'terminal', action, payload,
        });
        if (item.frame) emit('state', item.frame);
        if (item.code !== undefined) {
          this.terminalVersions.delete(item.terminalId);
          emit('exit', { terminalId: item.terminalId, code: item.code });
        } else this.terminalVersions.set(item.terminalId, item.version);
      }
    } catch {
      delay = 1500;
    } finally {
      this.pollingTerminal = false;
      if (this.terminalVersions.size && !this.abortController.signal.aborted) {
        clearTimeout(this.terminalTimer);
        this.terminalTimer = setTimeout(() => void this.pollTerminals(), delay);
      }
    }
  }

  private async dispatchWorkspace(ns: string, action: string, input: Record<string, unknown>) {
    if (!['fs', 'git', 'terminal', 'editor'].includes(ns)) throw new Error('该功能需要 Lunel CLI 连接。');
    const { workspaceThreadId, ...payload } = input;
    const boundThreadId = typeof workspaceThreadId === 'string' || workspaceThreadId === null ? workspaceThreadId : undefined;
    const result = await (ns === 'terminal' && action !== 'spawn'
      ? this.writeTerminal(action, payload) : this.workspace(ns, action, payload, boundThreadId));
    if (ns === 'terminal' && action === 'spawn' && typeof result.terminalId === 'string') {
      this.terminalVersions.set(result.terminalId, -1);
      clearTimeout(this.terminalTimer);
      this.terminalTimer = setTimeout(() => void this.pollTerminals(), 100);
    } else if (ns === 'terminal' && action === 'kill' && typeof input.terminalId === 'string') {
      this.terminalVersions.delete(input.terminalId);
    }
    return result;
  }

  private request<T>(path: string, body?: object) {
    return pocketRequest<T>(this.session, path, body, this.abortController.signal);
  }

  async dispatch(id: string, ns: string, action: string, input: Record<string, unknown> = {}): Promise<Response> {
    try {
      const payload = await (ns === 'ai' ? this.ai(action, input) : this.dispatchWorkspace(ns, action, input));
      return { v: 1, id, ns, action, ok: true, payload };
    } catch (error) {
      if (error instanceof PocketError && error.status === 401) throw error;
      const pending = error instanceof PendingSubmissionError;
      return {
        v: 1, id, ns, action, ok: false,
        payload: pending ? { submissionId: error.submissionId } : {},
        error: { code: pending ? 'submission-pending' : error instanceof PocketError ? error.code ?? 'pocket' : 'pocket', message: pocketError(error) },
      };
    }
  }

  private async ai(action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = String(input.sessionId ?? input.id ?? '');
    switch (action) {
      case 'backends': return { backends: ['codex'] };
      case 'agents': return { agents: [] };
      case 'providers': return input.backend === 'codex' ? this.providers() : { providers: [], default: {} };
      case 'listSessions': return { sessions: await this.list() };
      case 'getSession': return { session: asSession((await this.history(id)).head.thread) };
      case 'createSession': return { session: await this.create(typeof input.cwd === 'string' ? input.cwd : undefined) };
      case 'sessionDirectories': {
        const { directories } = await this.request<{ directories: string[] }>('new-session/options');
        return { directories, currentDirectory: this.selectedDirectory ?? this.defaultDirectory };
      }
      case 'sessionWorkspaceFolders': {
        // A new conversation starts from the host workspace, without a thread binding.
        const [{ rootDir }, { entries }] = await Promise.all([
          this.workspace<{ rootDir: string }>('workspace', 'info', {}, null),
          this.workspace<{ entries: { name: string; type: string }[] }>('fs', 'ls', { path: input.path ?? '.' }, null),
        ]);
        return { rootDir, folders: entries.filter(entry => entry.type === 'directory').map(entry => entry.name) };
      }
      case 'getMessages': {
        const history = await this.history(id);
        this.publishQuestion(id, history.head);
        const pendingId = this.submissions.get(id)?.input.clientSubmissionId;
        if (pendingId && history.entries.some(({ item }) => item.type === 'userMessage' && item.clientId === pendingId)) {
          this.submissions.delete(id);
        }
        return { messages: asMessages(history.entries, this.session, history.head), pocketThread: history.head.thread };
      }
      case 'statuses': return {
        statuses: Object.fromEntries([...this.transcripts].map(([id, { head }]) => [
          id, { type: pocketSessionStatus(head.thread) },
        ])),
      };
      case 'codexSkills': {
        if (id && this.threads.get(id)?.loaded === false) {
          this.threads.set(id, await this.request<PocketThread>(threadPath(id, 'open'), {}));
        }
        return this.request('skills' + (id ? '?threadId=' + encodeURIComponent(id) : ''));
      }
      case 'codexCommand': {
        if (this.threads.get(id)?.loaded === false) {
          this.threads.set(id, await this.request<PocketThread>(threadPath(id, 'open'), {}));
        }
        const result = await this.request<{ thread?: PocketThread } & Record<string, unknown>>(
          threadPath(id, 'command'), { command: input.command, argument: input.argument },
        );
        if (!result.thread) return result;
        this.threads.set(result.thread.id, { ...result.thread, loaded: true });
        return { session: asSession(result.thread) };
      }
      case 'prompt':
      case 'steer': {
        const model = (input.model as ModelRef | undefined)?.modelID;
        const selected = input.codexOptions as CodexPromptOptions | undefined;
        const permission = selected?.permissionMode;
        const options: PocketTurnOptions = {
          ...(model && { model, effort: selected?.reasoningEffort }),
          ...(permission && permission !== 'default' && { permission }),
          ...(selected?.mode && { mode: selected.mode }),
        };
        const submission = await this.send(
          id, String(input.text ?? ''), (input.files ?? []) as AIFileAttachment[],
          undefined, options, action === 'steer', input.clientSubmissionId as string | undefined,
          input.skills as Pick<CodexSkill, 'name' | 'path'>[] | undefined,
        );
        return { submissionId: submission.id };
      }
      case 'getPromptSubmission': {
        const submissionId = String(input.submissionId ?? '');
        const submission = await this.readSubmission(id, submissionId);
        const state = this.submissionState(id, submission);
        return { state, message: submission.message };
      }
      case 'questionReply': {
        const answers = (input.answers as string[][]).map(answer => answer.join(', ')).join('\n');
        await this.send(id, answers, [], String(input.questionId));
        return {};
      }
      case 'abort': {
        if (typeof input.turnId !== 'string' || !input.turnId) throw new Error('没有可停止的回复，请刷新会话。');
        await this.request(threadPath(id, 'interrupt'), { turnId: input.turnId });
        return {};
      }
      default: throw new Error('此操作在 Pocket 连接中不可用。');
    }
  }

  private async providers() {
    const { models } = await this.request<{ models: PocketModel[] }>('models');
    const provider: AIProvider = {
      id: 'codex',
      name: 'Codex',
      models: Object.fromEntries(models.map(model => [model.id, {
        id: model.id,
        name: model.name,
        provider: 'codex',
        defaultReasoningEffort: model.defaultEffort,
        supportedReasoningEfforts: model.efforts.map(effort => ({
          reasoningEffort: effort.id,
          description: effort.description,
        })),
      }])),
    };
    return {
      providers: models.length ? [provider] : [],
      default: { codex: models.find(model => model.isDefault)?.id },
    };
  }

  private publishQuestion(sessionID: string, head: PocketHistory) {
    const id = head.question?.itemId;
    const last = this.questionIds.get(sessionID);
    if (id === last) return;
    if (!id) {
      this.questionIds.delete(sessionID);
      this.emit({ v: 1, id: last!, ns: 'ai', action: 'event', payload: {
        type: 'question.replied', backend: 'codex', properties: { sessionID },
      } });
      return;
    }
    const item = head.data.find(entry => entry.item.id === id)?.item;
    if (!Array.isArray(item?.questions) || !item.questions.length) return;
    const questions = item.questions.filter((question): question is { title: string; options?: string[] | null } => (
      !!question && typeof question === 'object' && typeof question.title === 'string'
    ));
    if (!questions.length) return;
    const question: AIQuestion = {
      id, sessionID,
      questions: questions.map(q => ({
        header: q.title,
        question: q.title,
        options: (q.options ?? []).filter(label => typeof label === 'string').map(label => ({ label })),
        isOther: true,
      })),
    };
    this.questionIds.set(sessionID, id);
    this.emit({ v: 1, id, ns: 'ai', action: 'event', payload: {
      type: 'question.asked', backend: 'codex', properties: question,
    } });
  }

  private async list(): Promise<AISession[]> {
    const included = new Map<string, PocketThread>();
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const next: PocketThreads = await this.request<PocketThreads>(
        'saved-threads' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
      );
      for (const thread of next.data) {
        included.set(thread.id, thread);
        this.threads.set(thread.id, thread);
      }
      cursor = next.nextCursor;
      if (!cursor) break;
    }
    const loaded = await this.request<PocketThread[]>('threads');
    for (const thread of loaded) {
      const complete = { ...thread, loaded: true };
      included.set(thread.id, complete);
      this.threads.set(thread.id, complete);
    }
    return [...included.values()]
      .sort((a, b) => (b.recencyAt ?? b.updatedAt ?? 0) - (a.recencyAt ?? a.updatedAt ?? 0))
      .map(asSession);
  }

  private history(id: string): Promise<CachedHistory> {
    const reading = this.reading.get(id);
    if (reading) return reading;
    const current = this.readHistory(id).finally(() => { this.reading.delete(id); });
    this.reading.set(id, current);
    return current;
  }

  private async readHistory(id: string): Promise<CachedHistory> {
    const path = threadPath(id, 'history');
    const known = this.threads.get(id);
    if (known?.loaded === false) {
      this.threads.set(id, await this.request<PocketThread>(threadPath(id, 'open'), {}));
    }
    const head = await this.request<PocketHistory>(path);
    const previous = this.threads.get(id);
    this.threads.set(id, { ...head.thread, loaded: true });
    if (head.thread.model !== previous?.model || head.thread.reasoningEffort !== previous?.reasoningEffort || head.thread.cwd !== previous?.cwd) {
      this.emit({ v: 1, id, ns: 'ai', action: 'event', payload: {
        type: 'session.updated', backend: 'codex', properties: { info: asSession(head.thread) },
      } });
    }
    this.selectedDirectory = head.thread.cwd;
    const previousHistory = this.transcripts.get(id);
    const older = previousHistory?.entries ?? [];
    const previousKeys = new Set(older.map(entryKey));
    const currentEntries = [...head.data];
    const latest = head.thread.latestTurn;
    if (latest?.status === 'failed' && !currentEntries.some(entry => entry.turnId === latest.id && entry.item.type === 'turnFailure')) {
      // Older Pocket releases only expose the current failure on the turn header.
      currentEntries.push({ turnId: latest.id, item: { id: 'pocket:turn-failure', type: 'turnFailure', text: latest.error } });
    }
    if (latest?.status === 'interrupted' && !currentEntries.some(entry => entry.turnId === latest.id && entry.item.type === 'turnStopped')) {
      currentEntries.push({ turnId: latest.id, item: { id: 'pocket:turn-stopped', type: 'turnStopped' } });
    }
    const current = { head, entries: mergeHistory(older, currentEntries) };
    this.transcripts.set(id, current);
    // A long reply can move the entire window, even within the same turn.
    // Publish the head immediately; a slow or failed older page must not delay it.
    if (head.nextCursor && head.data.length && !head.data.some(entry => previousKeys.has(entryKey(entry)))) {
      this.backfills.set(id, { cursor: head.nextCursor, anchor: entryKey(head.data[0]), remaining: 3 });
    }
    const backfill = this.backfills.get(id);
    if (backfill && !backfill.running) void this.backfillHistory(id, path, backfill);
    return current;
  }

  private async backfillHistory(id: string, path: string, job: HistoryBackfill) {
    job.running = true;
    try {
      while (job.remaining > 0) {
        const page = await this.request<PocketHistory>(path + '?cursor=' + encodeURIComponent(job.cursor));
        if (this.backfills.get(id) !== job) return;
        const latest = this.transcripts.get(id)!;
        const index = latest.entries.findIndex(entry => entryKey(entry) === job.anchor);
        if (index < 0 || !page.data.length) break;
        const prefix = latest.entries.slice(0, index);
        const suffix = latest.entries.slice(index);
        const suffixKeys = new Set(suffix.map(entryKey));
        const earlier = page.data.filter(entry => !suffixKeys.has(entryKey(entry)));
        if (!earlier.length) break;
        const prefixKeys = new Set(prefix.map(entryKey));
        this.transcripts.set(id, {
          head: latest.head,
          entries: [...mergeHistory(prefix, earlier), ...suffix],
        });
        if (!page.nextCursor || page.nextCursor === job.cursor || earlier.some(entry => prefixKeys.has(entryKey(entry)))) break;
        job.cursor = page.nextCursor;
        job.anchor = entryKey(earlier[0]);
        job.remaining--;
      }
      this.backfills.delete(id);
    } catch {
      // Retry the missing page on the next head refresh, without discarding it.
    } finally {
      job.running = false;
    }
  }

  private create(cwd?: string): Promise<AISession> {
    const directory = cwd ?? this.selectedDirectory ?? this.defaultDirectory;
    const pending = this.creations.get(directory);
    if (pending?.request) return pending.request;
    const creation = pending ?? {
      input: { clientRequestId: randomUUID(), directory, text: '' },
    };
    this.creations.set(directory, creation);
    creation.request = this.finishCreation(creation.input, !!pending).finally(() => {
      delete creation.request;
    });
    return creation.request;
  }

  private async finishCreation(input: { clientRequestId: string; directory: string; text: string }, check: boolean) {
    let result: PocketCreation;
    try {
      result = check
        ? await this.request<PocketCreation>('new-session/' + input.clientRequestId)
        : await this.request<PocketCreation>('new-session', input);
    } catch (error) {
      if (!check && !uncertainWrite(error)) this.creations.delete(input.directory);
      throw error;
    }
    if (result.state === 'failed' || result.thread) this.creations.delete(input.directory);
    if (!result.thread) throw new Error(result.message || '新会话创建结果待确认。');
    this.threads.set(result.thread.id, { ...result.thread, loaded: true });
    return asSession(result.thread);
  }

  private async send(
    id: string, text: string, files: AIFileAttachment[], questionId?: string,
    options?: PocketTurnOptions, followUp = false, clientSubmissionId = randomUUID(),
    skills?: Pick<CodexSkill, 'name' | 'path'>[],
  ) {
    const signature = JSON.stringify([text, files.map(file => file.url), questionId, options, skills]);
    const previous = this.submissions.get(id);
    if (previous) {
      const result = await this.readSubmission(id, previous.input.clientSubmissionId);
      this.verifySubmission(id, result);
      if (signature === previous.signature) return result;
    }
    const { head } = await this.history(id);
    if (questionId && head.question?.itemId !== questionId) {
      throw new Error('问题已变化，请刷新会话。');
    }
    const images = files.map(file => {
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(file.url)) {
        throw new Error('Pocket 支持 JPEG、PNG 和 WebP 图片。');
      }
      return { dataUrl: file.url };
    });
    const expectedTurnId = activeTurn(head.thread);
    if (followUp && !expectedTurnId) throw new Error('这一轮已结束，可以重新发送。');
    const input = {
      clientSubmissionId,
      text, images,
      expectedTurnId,
      ...(skills?.length && { skills }),
      ...(!expectedTurnId && !head.question && options && Object.keys(options).length > 0 && { options }),
      ...(head.question ? { question: head.question } : {}),
    };
    this.submissions.set(id, { input, signature });
    let result: PocketSubmission;
    try {
      result = await this.request<PocketSubmission>(threadPath(id, 'messages'), input);
      this.validateSubmission(id, clientSubmissionId, result);
    } catch (error) {
      if (uncertainWrite(error)) throw new PendingSubmissionError(clientSubmissionId, pocketError(error));
      if (this.submissions.get(id)?.input.clientSubmissionId === clientSubmissionId) this.submissions.delete(id);
      throw error;
    }
    this.verifySubmission(id, result);
    return result;
  }

  private async readSubmission(id: string, submissionId: string) {
    try {
      const result = await this.request<PocketSubmission>('submissions/' + encodeURIComponent(submissionId));
      this.validateSubmission(id, submissionId, result);
      return result;
    } catch (error) {
      if (error instanceof PocketError && error.status === 401) throw error;
      throw new PendingSubmissionError(submissionId, pocketError(error));
    }
  }

  private validateSubmission(id: string, submissionId: string, result: PocketSubmission) {
    if (result.id !== submissionId || result.threadId !== id) throw new Error('Invalid Pocket submission response.');
  }

  private submissionState(id: string, result: PocketSubmission) {
    // A turn can fail after accepting the message. Only a pre-acceptance failure is safe to retry.
    const state = result.turnId ? 'accepted' : result.state === 'failed' ? 'failed' : 'pending';
    if (state !== 'pending' && this.submissions.get(id)?.input.clientSubmissionId === result.id) {
      this.submissions.delete(id);
    }
    return state;
  }

  private verifySubmission(id: string, result: PocketSubmission) {
    const state = this.submissionState(id, result);
    if (state === 'pending') throw new PendingSubmissionError(result.id, result.message || '发送结果待确认。');
    if (state === 'failed') throw new Error(result.message || '发送失败。');
  }
}
