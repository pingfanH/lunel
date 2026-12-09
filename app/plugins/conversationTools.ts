import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";
import { logger } from "@/lib/logger";

export interface ConversationToolScope {
  key: string;
  host: string;
  threadId: string | null;
  workspaceThreadId?: string | null;
  title: string;
}

export interface BrowserRecord { id: string; title: string; url: string }
export interface EditorRecord { id: string; title: string; path: string }
export type RecordedTool = "browser" | "editor";
export type ToolRecordRequest = { scope: ConversationToolScope; tool: RecordedTool; id: string };
type Records<T> = { tabs: T[]; activeId: string | null };
type ConversationRecords = {
  scope: ConversationToolScope;
  browser?: Records<BrowserRecord>;
  editor?: Records<EditorRecord>;
};

const key = "lunel-conversation-tools-v1";
const listeners = new Set<() => void>();
let records: Record<string, ConversationRecords> | null = null;
let loading: Promise<void> | undefined;
let writing = Promise.resolve();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish() {
  for (const listener of listeners) listener();
}

export function useConversationToolRecords() {
  const snapshot = useSyncExternalStore(subscribe, () => records);
  useEffect(() => {
    loading ??= AsyncStorage.getItem(key).then(value => {
      if (!value) return {};
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    }).catch(error => {
      logger.warn("conversation-tools", "Could not restore records", { message: String(error) });
      return {};
    }).then(restored => {
      records = restored;
      publish();
    });
  }, []);
  return snapshot;
}

function save(next: Record<string, ConversationRecords>) {
  records = next;
  const value = JSON.stringify(next);
  writing = writing.then(() => AsyncStorage.setItem(key, value)).catch(error => {
    logger.warn("conversation-tools", "Could not save records", { message: String(error) });
  });
  publish();
}

export function getToolRecords(key: string) { return records?.[key]; }

export function saveToolRecords(scope: ConversationToolScope, data:
  { browser: Records<BrowserRecord> } | { editor: Records<EditorRecord> }) {
  if (!records) return;
  const previous = records[scope.key];
  const next = { ...previous, scope, ...data };
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  if (!previous && !(next.browser?.tabs.length || next.editor?.tabs.length)) return;
  save({ ...records, [scope.key]: next });
}

export function moveToolRecords(from: string, scope: ConversationToolScope) {
  if (!records?.[from] || from === scope.key) return;
  const next = { ...records, [scope.key]: { ...records[from], scope } };
  delete next[from];
  save(next);
  const drafts = editorDrafts.get(from);
  if (drafts) {
    editorDrafts.set(scope.key, drafts);
    editorDrafts.delete(from);
  }
}

// Keep dirty editor buffers across pane and chat switches. Clean files are read
// from disk when selected, so the records never act as a second copy of a file.
const editorDrafts = new Map<string, Map<string, { base: string; content: string }>>();

export function getScopedEditorDraft(scope: string, id: string) {
  return editorDrafts.get(scope)?.get(id);
}

export function setScopedEditorDraft(scope: string, id: string, draft?: { base: string; content: string }) {
  if (draft) {
    const files = editorDrafts.get(scope) ?? new Map();
    files.set(id, draft);
    editorDrafts.set(scope, files);
  } else {
    const files = editorDrafts.get(scope);
    files?.delete(id);
    if (!files?.size) editorDrafts.delete(scope);
  }
}
