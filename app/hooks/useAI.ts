import { useCallback, useEffect, useRef } from 'react';
import { useConnection, Message } from '../contexts/ConnectionContext';
import type { PocketThread } from '../lib/pocket-api';
import type { AiBackend, AIEvent, AISession, AIMessage, AIAgent, AIProvider, ModelRef, PermissionResponse, AIFileAttachment, CodexPromptOptions, CodexCommand, CodexGoal, CodexSkill } from '../plugins/core/ai/types';

export class PromptOutcomeUnknownError extends Error {
  constructor(readonly submissionId: string, message: string) {
    super(message);
  }
}

export interface AIEvents {
  onEvent?: (event: AIEvent) => void;
}

export function useAI(events?: AIEvents) {
  const { sendControl, sendData, onDataEvent, status } = useConnection();
  const eventsRef = useRef(events);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  // Listen for AI events from data channel
  useEffect(() => {
    const unsubscribe = onDataEvent((message: Message) => {
      if (message.ns !== 'ai' || message.action !== 'event') return;
      if (eventsRef.current?.onEvent) {
        eventsRef.current.onEvent(message.payload as unknown as AIEvent);
      }
    });

    return unsubscribe;
  }, [onDataEvent]);

  const isConnected = status === 'connected';

  // Available backends
  const getBackends = useCallback(async (): Promise<AiBackend[]> => {
    const response = await sendControl('ai', 'backends');
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get backends');
    return response.payload.backends as AiBackend[];
  }, [sendControl]);

  // Session management
  const createSession = useCallback(async (title?: string, backend: AiBackend = 'opencode', cwd?: string): Promise<AISession> => {
    const response = await sendControl('ai', 'createSession', { title, backend, ...(cwd !== undefined && { cwd }) });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to create session');
    return { ...(response.payload.session as AISession), backend };
  }, [sendControl]);

  const listSessionDirectories = useCallback(async () => {
    const response = await sendControl('ai', 'sessionDirectories');
    if (!response.ok) throw new Error(response.error?.message || 'Failed to load directories');
    return response.payload as { directories: string[]; currentDirectory: string };
  }, [sendControl]);

  const listSessionWorkspaceFolders = useCallback(async (path: string) => {
    const response = await sendControl('ai', 'sessionWorkspaceFolders', { path });
    if (!response.ok) {
      throw Object.assign(new Error(response.error?.message || 'Failed to load workspace folders'), { code: response.error?.code });
    }
    return response.payload as { rootDir: string; folders: string[] };
  }, [sendControl]);

  const listSessions = useCallback(async (): Promise<AISession[]> => {
    // Use data channel — session lists can exceed the 64KB control channel limit
    const response = await sendData('ai', 'listSessions');
    if (!response.ok) throw new Error(response.error?.message || 'Failed to list sessions');
    return response.payload.sessions as AISession[];
  }, [sendData]);

  const getSession = useCallback(async (id: string, backend: AiBackend = 'opencode'): Promise<AISession> => {
    const response = await sendControl('ai', 'getSession', { id, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get session');
    return response.payload.session as AISession;
  }, [sendControl]);

  const deleteSession = useCallback(async (id: string, backend: AiBackend = 'opencode'): Promise<boolean> => {
    const response = await sendControl('ai', 'deleteSession', { id, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to delete session');
    return response.payload.deleted !== false;
  }, [sendControl]);

  const renameSession = useCallback(async (id: string, title: string, backend: AiBackend = 'opencode'): Promise<AISession> => {
    const response = await sendControl('ai', 'renameSession', { id, title, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to rename session');
    return { ...(response.payload.session as AISession), backend };
  }, [sendControl]);

  const getMessageSnapshot = useCallback(async (sessionId: string, backend: AiBackend = 'opencode') => {
    // Use data channel — message payloads can exceed the 64KB control channel limit
    const response = await sendData('ai', 'getMessages', { id: sessionId, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get messages');
    return response.payload as { messages: AIMessage[]; pocketThread?: PocketThread };
  }, [sendData]);

  const getMessages = useCallback(async (sessionId: string, backend: AiBackend = 'opencode'): Promise<AIMessage[]> => (
    (await getMessageSnapshot(sessionId, backend)).messages
  ), [getMessageSnapshot]);

  const getStatuses = useCallback(async (backend: AiBackend = 'opencode'): Promise<Record<string, unknown>> => {
    const response = await sendControl('ai', 'statuses', { backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get AI statuses');
    return (response.payload.statuses as Record<string, unknown>) || {};
  }, [sendControl]);

  // Prompting
  const sendPrompt = useCallback(async (
    sessionId: string,
    text: string,
    model?: ModelRef,
    agent?: string,
    backend: AiBackend = 'opencode',
    files?: AIFileAttachment[],
    codexOptions?: CodexPromptOptions,
    followUp = false,
    clientSubmissionId?: string,
    skills?: Pick<CodexSkill, "name" | "path">[],
  ): Promise<string | undefined> => {
    const action = followUp && backend === 'codex' ? 'steer' : 'prompt';
    const response = await sendData('ai', action, { sessionId, text, model, agent, backend, files, codexOptions, clientSubmissionId, skills });
    const { submissionId } = response.payload ?? {};
    if (!response.ok) {
      const message = response.error?.message || 'Failed to send prompt';
      if (response.error?.code === 'submission-pending' && typeof submissionId === 'string') {
        throw new PromptOutcomeUnknownError(submissionId, message);
      }
      throw new Error(message);
    }
    return typeof submissionId === 'string' ? submissionId : undefined;
  }, [sendData]);

  const getPromptSubmission = useCallback(async (sessionId: string, submissionId: string) => {
    const response = await sendData('ai', 'getPromptSubmission', { sessionId, submissionId });
    if (!response.ok) return { state: 'pending' };
    const { state, message } = response.payload;
    return { state, message: typeof message === 'string' ? message : undefined };
  }, [sendData]);

  const listCodexSkills = useCallback(async (sessionId?: string) => {
    const response = await sendData('ai', 'codexSkills', { sessionId, backend: 'codex' });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to load Codex skills');
    return response.payload.skills as CodexSkill[];
  }, [sendData]);

  const runCodexCommand = useCallback(async (sessionId: string, command: CodexCommand, argument = '') => {
    const response = await sendData('ai', 'codexCommand', { sessionId, backend: 'codex', command, argument });
    if (!response.ok) throw new Error(response.error?.message || 'Codex command failed');
    return response.payload as { goal?: CodexGoal | null; cleared?: boolean; session?: AISession };
  }, [sendData]);

  const abort = useCallback(async (sessionId: string, backend: AiBackend = 'opencode', turnId?: string): Promise<void> => {
    const response = await sendControl('ai', 'abort', { sessionId, backend, ...(turnId && { turnId }) });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to abort');
  }, [sendControl]);

  // Configuration
  const getAgents = useCallback(async (backend: AiBackend = 'opencode'): Promise<AIAgent[]> => {
    const response = await sendControl('ai', 'agents', { backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get agents');
    return response.payload.agents as AIAgent[];
  }, [sendControl]);

  const getProviders = useCallback(async (backend: AiBackend = 'opencode'): Promise<{ providers: AIProvider[]; defaults: Record<string, string> }> => {
    const response = await sendControl('ai', 'providers', { backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to get providers');
    return {
      providers: response.payload.providers as AIProvider[],
      defaults: (response.payload.default as Record<string, string>) || {},
    };
  }, [sendControl]);

  const setAuth = useCallback(async (providerId: string, key: string, backend: AiBackend = 'opencode'): Promise<void> => {
    const response = await sendControl('ai', 'setAuth', { providerId, key, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to set auth');
  }, [sendControl]);

  // Commands
  const runCommand = useCallback(async (sessionId: string, command: string, backend: AiBackend = 'opencode'): Promise<unknown> => {
    const response = await sendControl('ai', 'command', { sessionId, command, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to run command');
    return response.payload.result;
  }, [sendControl]);

  const revert = useCallback(async (sessionId: string, messageId: string, backend: AiBackend = 'opencode'): Promise<void> => {
    const response = await sendControl('ai', 'revert', { sessionId, messageId, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to revert');
  }, [sendControl]);

  const unrevert = useCallback(async (sessionId: string, backend: AiBackend = 'opencode'): Promise<void> => {
    const response = await sendControl('ai', 'unrevert', { sessionId, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to unrevert');
  }, [sendControl]);

  const share = useCallback(async (sessionId: string, backend: AiBackend = 'opencode'): Promise<{ url: string }> => {
    const response = await sendControl('ai', 'share', { sessionId, backend });
    if (!response.ok) throw new Error(response.error?.message || 'Failed to share');
    return response.payload.share as { url: string };
  }, [sendControl]);

  // Permissions
  const replyPermission = useCallback(async (sessionId: string, permissionId: string, response: PermissionResponse, backend: AiBackend = 'opencode'): Promise<void> => {
    const res = await sendControl('ai', 'permission', { sessionId, permissionId, response, backend });
    if (!res.ok) throw new Error(res.error?.message || 'Failed to reply permission');
  }, [sendControl]);

  const replyQuestion = useCallback(async (sessionId: string, questionId: string, answers: string[][], backend: AiBackend = 'opencode'): Promise<void> => {
    const res = await sendControl('ai', 'questionReply', { sessionId, questionId, answers, backend });
    if (!res.ok) throw new Error(res.error?.message || 'Failed to reply question');
  }, [sendControl]);

  const rejectQuestion = useCallback(async (sessionId: string, questionId: string, backend: AiBackend = 'opencode'): Promise<void> => {
    const res = await sendControl('ai', 'questionReject', { sessionId, questionId, backend });
    if (!res.ok) throw new Error(res.error?.message || 'Failed to reject question');
  }, [sendControl]);

  return {
    isConnected,
    getBackends,
    createSession,
    listSessionDirectories,
    listSessionWorkspaceFolders,
    listSessions,
    getSession,
    deleteSession,
    renameSession,
    getMessages,
    getMessageSnapshot,
    getStatuses,
    sendPrompt,
    getPromptSubmission,
    listCodexSkills,
    runCodexCommand,
    abort,
    getAgents,
    getProviders,
    setAuth,
    runCommand,
    revert,
    unrevert,
    share,
    replyPermission,
    replyQuestion,
    rejectQuestion,
  };
}
