import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import * as FileSystem from "expo-file-system/legacy";
import type { AIFileAttachment, CodexSkill } from "./types";

export interface ComposerDraft {
  text: string;
  cwd?: string;
  attachments: AIFileAttachment[];
  taggedFiles: { path: string; name: string }[];
  skills: CodexSkill[];
}

const storageKey = "lunel-ai-composer-drafts-v1";
const emptyDraft: ComposerDraft = { text: "", attachments: [], taggedFiles: [], skills: [] };
const mediaDirectory = FileSystem.documentDirectory && FileSystem.documentDirectory + "lunel-composer-media/";
const listeners = new Set<() => void>();
let drafts: Record<string, ComposerDraft> | null = null;
let load: Promise<void> | undefined;
let writing = Promise.resolve();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function changed() {
  for (const listener of listeners) listener();
}

async function loadDrafts() {
  const stored = await AsyncStorage.getItem(storageKey);
  const restored: Record<string, ComposerDraft> = stored ? JSON.parse(stored) : {};
  // Optimistic messages can still use these files until the current process exits.
  if (mediaDirectory) {
    const kept = new Set(Object.values(restored).flatMap(draft => draft.attachments.map(file => file.url)));
    const names = await FileSystem.readDirectoryAsync(mediaDirectory).catch(() => []);
    await Promise.allSettled(names.filter(name => !kept.has(mediaDirectory + name)).map(name =>
      FileSystem.deleteAsync(mediaDirectory + name, { idempotent: true }),
    ));
  }
  drafts = restored;
  changed();
}

export function useComposerDrafts() {
  const current = useSyncExternalStore(subscribe, () => drafts);
  useEffect(() => {
    load ??= loadDrafts().catch(error => {
      console.warn("Could not restore composer drafts", error);
      drafts = {};
      changed();
    });
  }, []);
  return current;
}

export function getComposerDraft(key: string) {
  return drafts?.[key] ?? emptyDraft;
}

function writeDrafts(next: Record<string, ComposerDraft>) {
  drafts = next;
  const snapshot = JSON.stringify(next);
  writing = writing.catch(() => {}).then(() => AsyncStorage.setItem(storageKey, snapshot));
  changed();
  return writing;
}

export function updateComposerDraft(key: string, update: (draft: ComposerDraft) => ComposerDraft) {
  const draft = getComposerDraft(key);
  const updated = update(draft);
  if (draft === updated) return Promise.resolve();
  const next = { ...drafts };
  if (updated.cwd || updated.text || updated.attachments.length || updated.taggedFiles.length || updated.skills.length) next[key] = updated;
  else delete next[key];
  return writeDrafts(next);
}

export function moveComposerDraft(from: string, to: string) {
  if (from === to || !drafts?.[from]) return Promise.resolve();
  const { text, attachments, taggedFiles, skills } = drafts[from];
  const next = { ...drafts, [to]: { text, attachments, taggedFiles, skills } };
  delete next[from];
  return writeDrafts(next);
}

export async function copyComposerAttachments(files: AIFileAttachment[]) {
  if (!mediaDirectory) return { saved: files, failed: 0 };
  await FileSystem.makeDirectoryAsync(mediaDirectory, { intermediates: true });
  const results = await Promise.allSettled(files.map(async file => {
    const ext = /\.[a-z0-9]{1,10}$/i.exec(file.filename ?? "")?.[0] ?? "";
    const url = mediaDirectory + randomUUID() + ext;
    await FileSystem.copyAsync({ from: file.url, to: url });
    return { ...file, url };
  }));
  const saved = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  return { saved, failed: results.length - saved.length };
}
