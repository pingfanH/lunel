import Header, { BaseTab, useHeaderHeight } from "@/components/Header";
import ChatSkinHeader from "@/components/ChatSkinHeader";
import { useTranslation } from "react-i18next";
import i18n from "@/lib/i18n";
import InfoSheet from "@/components/InfoSheet";
import Loading from "@/components/Loading";
import MediaViewer from "@/components/MediaViewer";
import { LinearGradient } from "expo-linear-gradient";
import { Codex, OpenCode, ClaudeCode, Gemini, Cursor } from "@lobehub/icons-rn";
import { useAppSettings } from "@/contexts/AppSettingsContext";
import { useSessionRegistryActions } from "@/contexts/SessionRegistry";
import { useTheme } from "@/contexts/ThemeContext";
import { typography } from "@/constants/themes";
import { useConnection } from "@/contexts/ConnectionContext";
import { useEditorConfig } from "@/contexts/EditorContext";
import { PromptOutcomeUnknownError, useAI } from "@/hooks/useAI";
import { useApi } from "@/hooks/useApi";
import { logger } from "@/lib/logger";
import type { AIEvent, AISession, AIMessage, AIPart, AIAgent, AIProvider, AIModel, AIPermission, AIQuestion, AIFileAttachment, ModelRef, PermissionResponse, AiBackend, CodexPromptOptions, CodexSkill, CodexGoal } from "./types";
import Markdown, { PlainTextLinks } from "./Markdown";
import { copyComposerAttachments, getComposerDraft, moveComposerDraft, updateComposerDraft, useComposerDrafts, type ComposerDraft } from "./composerDrafts";
import CodexComposerMenu, { parseCodexCommand, suggestCodexCommands } from "./CodexComposerMenu";
import { usePlugins } from "@/plugins/context";
import { moveToolRecords } from "../../conversationTools";
import TurnOptionsPopover, { type TurnPermissionOption } from "./TurnOptionsPopover";
import SessionFolderPicker from "./SessionFolderPicker";
import ToolCall from "./ToolCall";
import FileChange from "./FileChange";
import {
  Sparkle, Sparkles, Check, X, Plus,
  Hammer, Map as MapIcon, Square, AlertTriangle, Key,
  EllipsisVertical, ChevronDown, LoaderCircle, SquaresSubtract, Search, BookOpen, SlidersHorizontal, Mic, PieChart, File, Folder,
} from "lucide-react-native";
import { Canvas, Circle } from "@shopify/react-native-skia";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Dimensions,
  Image,
  Keyboard,
  type LayoutChangeEvent,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { notifyAgentEvent } from "@/lib/notifications";
import { consumePendingPocketSession, pocketConnectionLabel, pocketSessionStatus } from "@/lib/pocket-connections";
import { Gesture, GestureDetector, GestureHandlerRootView, ScrollView, TouchableOpacity } from "react-native-gesture-handler";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import Animated, {
  Easing,
  ZoomIn,
  ZoomOut,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import * as Clipboard from "expo-clipboard";
import { randomUUID } from "expo-crypto";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import Feather from "@expo/vector-icons/Feather";
import Fontisto from "@expo/vector-icons/Fontisto";
import FontAwesome from "@expo/vector-icons/FontAwesome";
import Foundation from "@expo/vector-icons/Foundation";
import { Audio } from "expo-av";
import Svg, { Path } from "react-native-svg";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { MenuView } from "@react-native-menu/menu";
import { useDrawerStatus } from "@react-navigation/drawer";
import { innerApi } from "../../innerApi";
import { PluginPanelProps } from "../../types";
const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get("window");
const AI_DETAILED_VIEW_STORAGE_KEY = "ai-detailed-view-enabled";
const TRANSCRIBE_ENDPOINT = "https://internal-api.lunel.dev/api/transcribe";
const VOICE_WAVE_BAR_COUNT = Math.round(42 * (SCREEN_WIDTH / 390));
const VOICE_WAVE_IDLE_LEVEL = 0.08;
const VOICE_WAVE_DOT_SIZE = 2.5;
const VOICE_WAVE_MAX_EXTRA_HEIGHT = 34;
const AI_READING_LINE_HEIGHT = 1.45;
const AI_READING_LETTER_SPACING = 0.12;
const AI_IMAGE_PREVIEW_MAX_WIDTH = 250;
const AI_IMAGE_PREVIEW_MAX_HEIGHT = 320;
const FILE_MENTION_RESULT_LIMIT = 10;
const CHAT_SKIN_SEND_COLOR = "#2D66BE";
const POCKET_IMAGE_LIMIT = 4;
const POCKET_IMAGE_TYPE = /^image\/(?:jpeg|png|webp)$/;
const TEXT_ATTACHMENT_LIMIT = 64 * 1024;

// Session tab interface
interface AITab extends BaseTab {
  sessionId?: string;
  cwd?: string;
  model?: string;
  reasoningEffort?: string;
  backend: "opencode" | "codex";
  updatedAt?: number;
}

const DEFAULT_OPENCODE_AGENTS: { id: string; name: string; icon?: React.ComponentType<any> }[] = [
  { id: "build", name: "Build", icon: Hammer },
  { id: "plan", name: "Plan", icon: MapIcon },
];
const DEFAULT_CODEX_AGENTS: { id: string; name: string; icon?: React.ComponentType<any> }[] = [
  { id: "default", name: "Build", icon: Hammer },
  { id: "plan", name: "Plan", icon: MapIcon },
];

interface LocalPromptAttempt {
  bucketId: string;
  message: AIMessage;
  draftKey: string;
  draftText: string;
  attachments: AIFileAttachment[];
  taggedFiles: { path: string; name: string }[];
  skills: CodexSkill[];
}

type MessageListItem =
  | { type: "message"; data: AIMessage }
  | { type: "error"; data: string; id: string }
  | { type: "thinking"; id: string; label: string };

type ComposerSheet = "configure" | "tune" | "popover" | null;

type MessageSelectionAnchor = { messageId: string; partId?: string };

function matchesMessageAnchor(message: AIMessage, anchor: MessageSelectionAnchor) {
  // Prepending older activity can change the first item of a grouped bubble.
  return message.id === anchor.messageId || (!!anchor.partId && message.parts?.some(part => part.id === anchor.partId));
}

function messageText(message: AIMessage) {
  return (message.parts || [])
    .filter(part => part?.type === "text" && typeof part.text === "string")
    .map(part => part.text)
    .join("\n");
}

const BUTTON_LABEL_MAX_CHARS = 12;

function truncateButtonLabel(value: string, maxChars: number = BUTTON_LABEL_MAX_CHARS): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}..`;
}

function isAbortLikeError(error: unknown): boolean {
  if (typeof error === "string") {
    return /abort|interrupt|cancel/i.test(error);
  }

  if (!error || typeof error !== "object") {
    return false;
  }

  const record = error as Record<string, unknown>;
  const values = [record.name, record.message, record.code]
    .filter((value): value is string => typeof value === "string");

  return values.some((value) => /abort|interrupt|cancel/i.test(value));
}

function getDropdownHorizontalPosition(
  anchor: { x: number; width: number } | null,
  menuWidth: number,
): { left: number } | { right: number } {
  if (!anchor) return { left: 0 };

  const spaceRight = SCREEN_WIDTH - anchor.x;
  const spaceLeft = anchor.x + anchor.width;
  if (spaceRight >= menuWidth || spaceRight >= spaceLeft) {
    return { left: 0 };
  }
  return { right: 0 };
}

function MentionFileIcon({
  fileName: _fileName,
  colors,
}: {
  fileName: string;
  colors: any;
}) {
  return <File size={14} color={colors.fg.subtle} />;
}

function AISkeleton({ colors, paddingTop = 0 }: { colors: any; paddingTop?: number }) {
  const opacity = useSharedValue(0.35);

  useEffect(() => {
    opacity.value = withRepeat(
      withTiming(0.9, { duration: 750, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, [opacity]);

  const animStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 14, paddingTop: paddingTop + 20, gap: 10, alignItems: "flex-end" }}>
      <Animated.View style={[{ height: 26, width: "70%", borderRadius: 8, backgroundColor: colors.bg.raised}, animStyle]} />
      <Animated.View style={[{ height: 26, width: "45%", borderRadius: 8, backgroundColor: colors.bg.raised}, animStyle]} />
      <Animated.View style={[{ height: 26, width: "52%", borderRadius: 8, backgroundColor: colors.bg.raised}, animStyle]} />
    </View>
  );
}

function formatBackendSessionTitle(backend: AiBackend, title?: string) {
  return backend === "codex" ? "Codex" : "OpenCode";
}

function isBackendUnavailableError(message: string): boolean {
  return (
    /backend\s+"?(opencode|codex)"?\s+is not available/i.test(message)
    || /eunavailable/i.test(message)
    || /no ai backends available/i.test(message)
    || /ai manager not initialized/i.test(message)
  );
}

function showBackendMissingInstallAlert(backend: AiBackend): void {
  const backendLabel = formatBackendSessionTitle(backend);
  Alert.alert(
    i18n.t('aiPanel.notInstalledTitle', { backend: backendLabel }),
    i18n.t('aiPanel.notInstalledDesc', { backend: backendLabel }),
  );
}

function isAiStatusRunning(status: unknown): boolean {
  const statusObj = status && typeof status === "object" ? status as Record<string, unknown> : null;
  const statusType = typeof statusObj?.type === "string" ? statusObj.type : typeof status === "string" ? status : "";
  const normalized = statusType.toLowerCase();
  return normalized === "busy" || normalized === "running" || normalized === "working" || normalized === "active";
}

function sortTabsByUpdatedAt(tabs: AITab[]): AITab[] {
  return [...tabs].sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
}

function renderColorfulBrandIcon(
  Icon: React.ComponentType<any>,
  size: number,
  fallbackColor: string,
) {
  const BrandIcon = Icon as any;
  if (BrandIcon?.Color) {
    return React.createElement(BrandIcon.Color, { size });
  }
  if (BrandIcon?.Avatar) {
    return React.createElement(BrandIcon.Avatar, {
      size,
      shape: "square",
      iconMultiple: 0.72,
    });
  }
  return React.createElement(Icon, { size, color: fallbackColor });
}

function mergeSessionTabs(existingTabs: AITab[], incomingSessions: AISession[]): AITab[] {
  const byKey = new Map<string, AITab>();

  for (const tab of existingTabs) {
    byKey.set(`${tab.backend}:${tab.sessionId ?? tab.id}`, tab);
  }

  for (let i = 0; i < incomingSessions.length; i += 1) {
    const session = incomingSessions[i];
    const backend = session.backend ?? "opencode";
    const key = `${backend}:${session.id}`;
    const existing = byKey.get(key);
    const nextTitle = (session.title || "").trim() || existing?.title || `Session ${i + 1}`;
    const nextUpdatedAt = session.time?.updated;

    byKey.set(key, {
      id: existing?.id ?? session.id,
      sessionId: session.id,
      backend,
      title: nextTitle,
      cwd: session.cwd || session.directory || existing?.cwd,
      model: "model" in session ? session.model : existing?.model,
      reasoningEffort: "reasoningEffort" in session ? session.reasoningEffort : existing?.reasoningEffort,
      // Keep local ordering stable for existing tabs. We only move a tab when
      // the user sends a new prompt from that tab.
      updatedAt: existing?.updatedAt
        ?? (typeof nextUpdatedAt === "number" ? nextUpdatedAt : Date.now()),
    });
  }

  return sortTabsByUpdatedAt(Array.from(byKey.values()));
}

function reconcileSessionTabs(existingTabs: AITab[], incomingSessions: AISession[]): AITab[] {
  const incomingKeys = new Set(
    incomingSessions.map((session) => `${session.backend ?? "opencode"}:${session.id}`),
  );
  const merged = mergeSessionTabs(existingTabs, incomingSessions);
  return merged.filter((tab) => !!tab.sessionId && incomingKeys.has(`${tab.backend}:${tab.sessionId}`));
}

function sameMessagesShape(a: AIMessage[] | undefined, b: AIMessage[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeMessagePartsPreservingRichState(existingParts: AIPart[] = [], incomingParts: AIPart[] = []): AIPart[] {
  if (existingParts.length === 0) return incomingParts;
  if (incomingParts.length === 0) return existingParts;

  const merged = [...existingParts];

  for (const incomingPart of incomingParts) {
    const incomingId = typeof (incomingPart as any).id === "string" ? (incomingPart as any).id : undefined;
    const existingIndex = incomingId
      ? merged.findIndex((part) => (part as any).id === incomingId)
      : findStreamingPartIndex(merged, incomingPart);

    if (existingIndex >= 0) {
      merged[existingIndex] = mergePartUpdate(merged[existingIndex], incomingPart, {
        replaceText: true,
      });
      continue;
    }

    merged.push(incomingPart);
  }

  return merged;
}

function mergeMessagesPreservingRichState(existing: AIMessage[] = [], incoming: AIMessage[] = []): AIMessage[] {
  if (existing.length === 0) return incoming;
  if (incoming.length === 0) return existing;

  const mergedById = new Map<string, AIMessage>();
  const orderedIds: string[] = [];

  for (const message of existing) {
    mergedById.set(message.id, message);
    orderedIds.push(message.id);
  }

  for (const message of incoming) {
    const previous = mergedById.get(message.id);
    if (!previous) {
      mergedById.set(message.id, message);
      orderedIds.push(message.id);
      continue;
    }

    mergedById.set(message.id, {
      ...previous,
      ...message,
      parts: mergeMessagePartsPreservingRichState(previous.parts || [], message.parts || []),
      time: message.time ?? previous.time,
    });
  }

  return orderedIds
    .map((id) => mergedById.get(id))
    .filter((message): message is AIMessage => Boolean(message));
}

function inferImageMime(uri: string, providedMime?: string | null): string {
  if (providedMime && providedMime.trim().length > 0) {
    return providedMime;
  }
  const lower = uri.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".heic")) return "image/heic";
  return "image/jpeg";
}

// ============================================================================
// Custom SVG icons
// ============================================================================

function PaperclipIcon({ size = 24, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="m15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3L18 10a3 3 0 0 0-6-6l-6.5 6.5a4.5 4.5 0 0 0 9 9L21 13" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}


function TrashIcon({ size = 24, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 7h16m-10 4v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SendIcon({ size = 24, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 5v14m6-8l-6-6m-6 6l6-6" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function BrainIcon({ size = 14, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M15.5 13a3.5 3.5 0 0 0-3.5 3.5v1a3.5 3.5 0 0 0 7 0v-1.8M8.5 13a3.5 3.5 0 0 1 3.5 3.5v1a3.5 3.5 0 0 1-7 0v-1.8" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M17.5 16a3.5 3.5 0 0 0 0-7H17" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M19 9.3V6.5a3.5 3.5 0 0 0-7 0M6.5 16a3.5 3.5 0 0 1 0-7H7" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M5 9.3V6.5a3.5 3.5 0 0 1 7 0v10" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function InlineChevronIcon({ size = 14, color = "currentColor", expanded = false }: { size?: number; color?: string; expanded?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={expanded ? { transform: [{ rotate: "90deg" }] } : undefined}>
      <Path d="m9 6l6 6l-6 6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ArrowDownIcon({ size = 20, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 5v14" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="m19 12-7 7-7-7" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}


// ============================================================================
// Helpers
// ============================================================================

function formatTokens(n?: number): string {
  if (n == null || n === 0) return "0";
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return n.toString();
}

function formatCost(n?: number): string {
  if (n == null || n === 0) return "$0.00";
  if (n < 0.01) return `$${n.toExponential(2)}`;
  return `$${n.toFixed(2)}`;
}

function formatVoiceDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function mergeStreamingText(previous: string, incoming: string): string {
  if (!incoming) return previous;
  if (!previous) return incoming;

  if (incoming.startsWith(previous)) {
    return incoming;
  }
  if (previous.startsWith(incoming)) {
    return previous;
  }

  const maxOverlap = Math.min(previous.length, incoming.length);
  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    if (previous.slice(-overlap) === incoming.slice(0, overlap)) {
      return previous + incoming.slice(overlap);
    }
  }

  return previous + incoming;
}

function findStreamingPartIndex(parts: AIPart[], incoming: AIPart): number {
  const incomingType = incoming.type;

  if (incomingType === "text" || incomingType === "reasoning") {
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = parts[i];
      if (candidate.type === incomingType && !(candidate as any).id) {
        return i;
      }
    }
    return -1;
  }

  if (incomingType === "tool" || incomingType === "tool-call" || incomingType === "tool-result" || incomingType === "file-change") {
    const incomingName = String(incoming.name || incoming.toolName || "");
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = parts[i];
      if (candidate.type !== incomingType) continue;
      if ((candidate as any).id) continue;
      const candidateName = String(candidate.name || candidate.toolName || "");
      if (candidateName === incomingName) {
        return i;
      }
    }
  }

  return -1;
}

function mergePartUpdate(previous: AIPart, incoming: AIPart, options?: { replaceText?: boolean }): AIPart {
  if ((incoming.type === "text" || incoming.type === "reasoning")
      && typeof previous.text === "string"
      && typeof incoming.text === "string") {
    return {
      ...previous,
      ...incoming,
      text: options?.replaceText ? incoming.text : mergeStreamingText(previous.text, incoming.text),
    };
  }

  return {
    ...previous,
    ...incoming,
  };
}

function readMetadataString(
  metadata: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function getPermissionFields(permission: AIPermission): Array<{ label: string; value: string }> {
  const metadata = permission.metadata && typeof permission.metadata === "object"
    ? permission.metadata
    : {};

  const reason = readMetadataString(metadata, ["reason", "title", "message"]);
  const command = readMetadataString(metadata, [
    "command",
    "cmd",
    "raw_command",
    "rawCommand",
    "invocation",
  ]);
  const cwd = readMetadataString(metadata, ["cwd", "workingDirectory", "working_directory"]);

  const fields: Array<{ label: string; value: string }> = [];
  if (reason && reason !== permission.title) {
    fields.push({ label: i18n.t('aiPanel.fieldReason'), value: reason });
  }
  if (command) {
    fields.push({ label: i18n.t('aiPanel.fieldCommand'), value: command });
  }
  if (cwd) {
    fields.push({ label: i18n.t('aiPanel.fieldDirectory'), value: cwd });
  }
  return fields;
}

// ============================================================================
// Message Parts
// ============================================================================

function TextPartView({ part, isUser }: { part: AIPart; isUser: boolean }) {
  const text = (part.text as string) || "";
  if (!text) return null;
  if (!isUser && isHiddenAssistantMetaText(text)) return null;

  if (isUser) {
    // User messages: plain text (no markdown), styled for accent bg
    const displayText = text.replace(/<file path="[^"]*">[\s\S]*?<\/file>\n*/g, "").trim();
    return <UserText text={displayText} />;
  }
  // Assistant messages: full markdown rendering
  return <Markdown>{text}</Markdown>;
}

const PendingAttachmentPreview = memo(function PendingAttachmentPreview({ attachment, onRemove }: {
  attachment: AIFileAttachment;
  onRemove: (url: string) => void;
}) {
  const { colors, fonts } = useTheme();
  const { t } = useTranslation();
  const [previewing, setPreviewing] = useState(false);
  const source = useMemo(() => ({ uri: attachment.url }), [attachment.url]);
  const image = attachment.mime.startsWith("image/");
  const name = attachment.filename || t("aiPanel.attachment");

  return (
    <View style={styles.attachmentPreview}>
      {image ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t("aiPanel.previewAttachment", { name })}
          onPress={() => setPreviewing(true)}
          activeOpacity={0.85}
        >
          <Image source={source} fadeDuration={0} resizeMode="cover" style={[styles.attachmentThumbnail, { backgroundColor: colors.bg.elevated }]} />
        </TouchableOpacity>
      ) : (
        <View style={[styles.attachmentFile, { backgroundColor: colors.bg.elevated }]}>
          <File size={18} color={colors.fg.muted} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.fg.default, fontFamily: fonts.sans.regular }}>{name}</Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("aiPanel.removeAttachment", { name })}
        onPress={() => onRemove(attachment.url)}
        hitSlop={4}
        style={({ pressed }) => [styles.removeAttachment, {
          backgroundColor: colors.bg.base, opacity: pressed ? 0.75 : 1,
        }]}
      >
        <X size={16} color={colors.fg.default} strokeWidth={2.2} />
      </Pressable>
      {image && previewing && <MediaViewer visible imageUri={attachment.url} onClose={() => setPreviewing(false)} />}
    </View>
  );
});

function FilePartView({ part, enforceBottomSpacing = false }: { part: AIPart; enforceBottomSpacing?: boolean }) {
  const { colors, fonts, radius } = useTheme();
  const { t } = useTranslation();
  const mime = typeof part.mime === "string" ? part.mime : "";
  const url = typeof part.url === "string" ? part.url : "";
  const filename = typeof part.filename === "string" ? part.filename : t('aiPanel.attachment');
  const isImage = mime.startsWith("image/") && url.length > 0;
  const [fullscreen, setFullscreen] = useState(false);
  const source = useMemo(() => ({ uri: url, headers: part.headers }), [url, part.headers]);
  const [imagePreviewSize, setImagePreviewSize] = useState<{ width: number; height: number } | null>(null);

  const updateImagePreviewSize = useCallback((sourceWidth: number, sourceHeight: number) => {
    if (sourceWidth <= 0 || sourceHeight <= 0) return;

    const scale = Math.min(AI_IMAGE_PREVIEW_MAX_WIDTH / sourceWidth, AI_IMAGE_PREVIEW_MAX_HEIGHT / sourceHeight);
    const width = Math.round(sourceWidth * scale);
    const height = Math.round(sourceHeight * scale);
    setImagePreviewSize(current => current?.width === width && current.height === height ? current : { width, height });
  }, []);

  useEffect(() => {
    setImagePreviewSize(null);
  }, [url]);

  const handleImageLoad = useCallback((event: { nativeEvent: { source?: { width?: number; height?: number } } }) => {
    const source = event.nativeEvent.source;
    const sourceWidth = source?.width ?? 0;
    const sourceHeight = source?.height ?? 0;
    updateImagePreviewSize(sourceWidth, sourceHeight);
  }, [updateImagePreviewSize]);

  if (isImage) {
    return (
      <>
        <View style={{ marginTop: 4, marginBottom: enforceBottomSpacing ? 4 : 0 }}>
          <TouchableOpacity onPress={() => setFullscreen(true)} activeOpacity={0.8}>
            <Image
              source={source}
              fadeDuration={0}
              style={{
                width: imagePreviewSize?.width ?? AI_IMAGE_PREVIEW_MAX_WIDTH,
                height: imagePreviewSize?.height ?? AI_IMAGE_PREVIEW_MAX_HEIGHT,
                borderRadius: 4,
                backgroundColor: colors.bg.raised,
              }}
              onLoad={handleImageLoad}
              resizeMode="contain"
            />
          </TouchableOpacity>
        </View>
        <MediaViewer
          visible={fullscreen}
          imageUri={url}
          imageHeaders={part.headers}
          onClose={() => setFullscreen(false)}
        />
      </>
    );
  }

  return (
    <View
      style={{
        marginTop: 4,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: radius.lg,
        backgroundColor: colors.bg.raised,
      }}
    >
      <Text style={{ color: colors.fg.default, fontSize: 13, fontFamily: fonts.sans.medium }}>
        {filename}
      </Text>
    </View>
  );
}

function isImageFilePart(part: AIPart | undefined | null) {
  if (!part || typeof part !== "object" || part.type !== "file") return false;
  const mime = typeof part.mime === "string" ? part.mime : "";
  const url = typeof part.url === "string" ? part.url : "";
  return mime.startsWith("image/") && url.length > 0;
}

function UserText({ text }: { text: string }) {
  const { colors, fonts } = useTheme();
  const { config } = useEditorConfig();
  const fontSize = config.aiFontSize;
  const lineHeight = Math.round(fontSize * AI_READING_LINE_HEIGHT);
  return (
    <Text
      style={{
        color: colors.fg.default,
        fontSize,
        fontFamily: fonts.sans.regular,
        lineHeight,
        letterSpacing: AI_READING_LETTER_SPACING,
      }}
      selectable
    >
      <PlainTextLinks text={text} />
    </Text>
  );
}

function ReasoningPartView({ part }: { part: AIPart }) {
  const { colors, fonts, radius } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const text = ((part.text as string) || (typeof part.reasoning === "string" ? part.reasoning : "")).trim();
  if (!text) return null;
  if (isHiddenAssistantMetaText(text)) return null;

  return (
    <View style={styles.reasoningContainer}>
      <TouchableOpacity
        onPress={() => setExpanded(!expanded)}
        style={[styles.commandGroupHeader, styles.reasoningHeader, expanded ? { backgroundColor: colors.bg.raised } : null]}
        activeOpacity={0.7}
      >
        <View style={[styles.commandGroupHeaderLeft, styles.reasoningHeaderLeft]}>
          <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
            <BrainIcon size={15} color={colors.fg.muted} />
          </View>
          <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.regular, flex: 1 }}>
            Thinking
          </Text>
        </View>
      </TouchableOpacity>
      {expanded && text ? (
        <View style={[styles.reasoningBody, { borderColor: colors.bg.raised, backgroundColor: colors.bg.raised, borderRadius: radius.md }]}>
          <Markdown compact>{text}</Markdown>
        </View>
      ) : null}
    </View>
  );
}

function PlanPartView({ part }: { part: AIPart }) {
  const { colors, fonts, radius } = useTheme();
  const text = ((part.text as string) || "").trim();
  if (!text) return null;

  return (
    <View style={styles.reasoningContainer}>
      <View style={[styles.commandGroupHeader, styles.reasoningHeader, { backgroundColor: colors.bg.raised }]}>
        <View style={[styles.commandGroupHeaderLeft, styles.reasoningHeaderLeft]}>
          <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
            <MapIcon size={15} color={colors.fg.muted} />
          </View>
          <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.regular, flex: 1 }}>
            Plan
          </Text>
        </View>
      </View>
      <View style={[styles.reasoningBody, { borderColor: colors.bg.raised, backgroundColor: colors.bg.raised, borderRadius: radius.md }]}>
        <Markdown compact>{text}</Markdown>
      </View>
    </View>
  );
}

function ActivityPartView({ part }: { part: AIPart }) {
  const { colors, fonts, radius } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const kind = String(part.activityKind || "").toLowerCase();
  const title = deriveActivityLabelFromPart(part) || i18n.t('aiPanel.activityWorking');
  const text = typeof part.text === "string" ? part.text : "";
  const hasDetails = Boolean(text || part.output || part.input);
  const state = part.state || "completed";
  const stateColor = state === "error" ? colors.git.deleted : state === "running" ? colors.accent.default : colors.fg.subtle;
  const isSpecial = kind === "retry" || kind === "turnfailed" || kind === "turnstopped" || kind === "waitingapproval";
  const preview = text.length > 160 ? `${text.slice(0, 157)}...` : text;

  const detailText = useMemo(() => {
    const values: string[] = [];
    if (text) values.push(text);
    for (const [label, value] of [["Input", part.input], ["Output", part.output]] as const) {
      if (value === undefined) continue;
      try {
        const rendered = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        if (rendered && rendered !== text) values.push(`${label}\n${rendered}`);
      } catch {
        // Circular or binary payloads are not useful in the activity row.
      }
    }
    return values.join("\n\n");
  }, [part.input, part.output, text]);

  return (
    <View style={styles.activityContainer}>
      <TouchableOpacity
        activeOpacity={hasDetails ? 0.7 : 1}
        onPress={() => hasDetails && setExpanded(current => !current)}
        style={[styles.activityRow, isSpecial && {
          backgroundColor: `${stateColor}14`, borderColor: `${stateColor}45`, borderWidth: StyleSheet.hairlineWidth,
          borderRadius: radius.md, paddingHorizontal: 9,
        }]}
      >
        <View style={[styles.activityDot, { backgroundColor: stateColor }]} />
        <View style={styles.activityCopy}>
          <Text numberOfLines={2} style={[styles.activityTitle, {
            color: state === "error" ? stateColor : colors.fg.muted, fontFamily: fonts.sans.medium,
          }]}>
            {title}
          </Text>
          {preview && isSpecial ? (
            <Text numberOfLines={2} style={[styles.activityPreview, {
              color: colors.fg.subtle, fontFamily: fonts.sans.regular,
            }]}>
              {preview}
            </Text>
          ) : null}
        </View>
        {hasDetails ? <ChevronDown size={14} color={colors.fg.subtle} style={expanded ? { transform: [{ rotate: "180deg" }] } : undefined} /> : null}
      </TouchableOpacity>
      {expanded && detailText ? (
        <View style={[styles.activityDetail, { backgroundColor: colors.bg.raised, borderRadius: radius.md }]}>
          <Text selectable style={[styles.activityDetailText, { color: colors.fg.subtle, fontFamily: fonts.mono.regular }]}>
            {detailText}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function StepStartView({ part }: { part: AIPart }) {
  const { colors, fonts } = useTheme();
  const title = (part.title as string) || "";

  if (!title) return null;

  return (
    <View style={styles.stepContainer}>
      <View style={styles.stepContent}>
        <Text style={{ color: colors.fg.subtle, fontSize: 11, fontFamily: fonts.mono.regular }}>
          {title}
        </Text>
      </View>
    </View>
  );
}

function StepFinishView({ part, showDetailedView }: { part: AIPart; showDetailedView: boolean }) {
  const { colors, fonts, radius } = useTheme();
  if (!showDetailedView) return null;
  const tokens = part.tokens;
  const cost = part.cost as number | undefined;

  if (!tokens && !cost) return null;

  const chips: { label: string; value: string }[] = [];
  if (tokens?.input) chips.push({ label: "In", value: formatTokens(tokens.input) });
  if (tokens?.output) chips.push({ label: "Out", value: formatTokens(tokens.output) });
  if (tokens?.reasoning) chips.push({ label: "Think", value: formatTokens(tokens.reasoning) });
  if (tokens?.cache?.read) chips.push({ label: "Cache", value: formatTokens(tokens.cache.read) });
  if (cost) chips.push({ label: "Cost", value: formatCost(cost) });

  if (chips.length === 0) return null;

  return (
    <View style={styles.tokenRow}>
      {chips.map((chip, i) => (
        <View key={i} style={[styles.tokenChip, { backgroundColor: colors.bg.raised, borderRadius: radius.sm }]}>
          <Text style={{ color: colors.fg.subtle, fontSize: 9, fontFamily: fonts.mono.regular }}>
            {chip.label}
          </Text>
          <Text style={{ color: colors.fg.muted, fontSize: 10, fontFamily: fonts.mono.medium }}>
            {chip.value}
          </Text>
        </View>
      ))}
    </View>
  );
}


function PulsingDots({ color }: { color: string }) {
  const opacity = useSharedValue(0.08);

  useEffect(() => {
    opacity.value = withRepeat(
      withSequence(
        withTiming(0.85, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.08, { duration: 1000, easing: Easing.inOut(Easing.ease) })
      ),
      -1,
      false
    );
  }, []);

  const s = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const dot = { width: 4, height: 4, borderRadius: 2, backgroundColor: color, marginHorizontal: 1.5 };

  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6, marginRight: 4 }}>
      <Animated.View style={[dot, s]} />
      <Animated.View style={[dot, s]} />
      <Animated.View style={[dot, s]} />
    </View>
  );
}

function ErrorMessageView({ text }: { text: string }) {
  const { colors, fonts, radius } = useTheme();
  return (
    <View style={[styles.errorMessage, { backgroundColor: '#ef444420', borderRadius: radius.sm, borderLeftColor: '#ef4444' }]}>
      <AlertTriangle size={13} color={'#ef4444'} strokeWidth={2} />
      <Text style={{ color: '#ef4444', fontSize: 12, fontFamily: fonts.mono.regular, flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}

function ThinkingIndicatorView({ label = "Thinking..." }: { label?: string }) {
  const { fonts } = useTheme();

  return (
    <View style={styles.thinkingMessage}>
      <SnakeDotsLoader />
      <Text style={[styles.thinkingText, { color: "#9a9a9a", fontFamily: fonts.sans.medium }]}>
        {label}
      </Text>
    </View>
  );
}

const SNAKE_PATH_ORDER = [2, 1, 0, 3, 6, 7, 8, 5, 4, 1] as const;
const GRID_POSITIONS = [
  [0, 0], [1, 0], [2, 0],
  [0, 1], [1, 1], [2, 1],
  [0, 2], [1, 2], [2, 2],
] as const;

function SnakeDotsLoader({
  radius = 1.6,
  spacing = 3.8,
  padding = 0.9,
}: {
  radius?: number;
  spacing?: number;
  padding?: number;
}) {
  const [step, setStep] = useState(0);
  const canvasSize = radius * 6 + spacing * 2 + padding * 2;
  const stepSize = radius * 2 + spacing;
  const totalSteps = SNAKE_PATH_ORDER.length;

  useEffect(() => {
    const id = setInterval(() => {
      setStep((current) => (current + 1) % totalSteps);
    }, 130);
    return () => clearInterval(id);
  }, [totalSteps]);

  const getDistanceFromHead = (dotIndex: number) => {
    const pathIndex = SNAKE_PATH_ORDER.indexOf(dotIndex as (typeof SNAKE_PATH_ORDER)[number]);
    if (pathIndex < 0) return totalSteps;
    return (step - pathIndex + totalSteps) % totalSteps;
  };

  const getDotOpacity = (dotIndex: number) => {
    const distance = getDistanceFromHead(dotIndex);
    if (distance === 0) return 1;
    if (distance === 1) return 0.74;
    if (distance === 2) return 0.5;
    if (distance === 3) return 0.34;
    return 0.22;
  };

  const getDotColor = (dotIndex: number) => {
    const distance = getDistanceFromHead(dotIndex);
    return distance === 0 ? "#ececec" : "#a8a8a8";
  };

  return (
    <Canvas style={{ width: canvasSize, height: canvasSize }}>
      {GRID_POSITIONS.map(([x, y], index) => {
        const distance = getDistanceFromHead(index);
        const cx = padding + radius + x * stepSize;
        const cy = padding + radius + y * stepSize;

        return (
          <React.Fragment key={index}>
            <Circle
              cx={cx}
              cy={cy}
              r={radius}
              color={getDotColor(index)}
              opacity={getDotOpacity(index)}
            />
          </React.Fragment>
        );
      })}
    </Canvas>
  );
}

function deriveActivityLabelFromPart(part: AIPart): string | null {
  if (part.type === "reasoning") return i18n.t('aiPanel.activityThinking');
  if (part.type === "plan") return i18n.t('aiPanel.activityPlanning');
  if (part.type === "activity") {
    const kind = String(part.activityKind || "").toLowerCase();
    const labels: Record<string, string> = {
      retry: i18n.t('aiPanel.activityRetry'),
      contextcompaction: i18n.t(part.state === 'completed' ? 'aiPanel.activityCompacted' : 'aiPanel.activityCompacting'),
      websearch: i18n.t('aiPanel.activityWebSearch'),
      mcptoolcall: i18n.t('aiPanel.activityCallingMcp'),
      dynamictoolcall: i18n.t('aiPanel.activityCallingTool'),
      functioncalloutput: i18n.t('aiPanel.activityToolResult'),
      collabagenttoolcall: i18n.t('aiPanel.activityStartingAgent'),
      subagentactivity: i18n.t('aiPanel.activityAgentUpdate'),
      imagegeneration: i18n.t('aiPanel.activityGeneratingImage'),
      imageview: i18n.t('aiPanel.activityViewingImage'),
      sleep: i18n.t('aiPanel.activitySleep'),
      enteredreviewmode: i18n.t('aiPanel.activityReviewing'),
      exitedreviewmode: i18n.t('aiPanel.activityReviewDone'),
      hookprompt: i18n.t('aiPanel.activityHook'),
      waitingapproval: i18n.t('aiPanel.activityWaitingApproval'),
      turnfailed: i18n.t('aiPanel.activityError'),
      turnstopped: i18n.t('aiPanel.activityStopped'),
    };
    return labels[kind] ?? (part.title as string | undefined) ?? i18n.t('aiPanel.activityWorking');
  }
  if (part.type !== "tool" && part.type !== "tool-call" && part.type !== "tool-result") return null;

  const inputRaw = typeof part.input === "string"
    ? part.input
    : (part.input && typeof part.input === "object")
      ? JSON.stringify(part.input)
      : "";
  const outputRaw = typeof part.output === "string"
    ? part.output
    : "";
  const raw = `${String(part.toolName || "")} ${String(part.name || "")} ${inputRaw} ${outputRaw}`.toLowerCase();
  if (!raw) return i18n.t('aiPanel.activityWorking');

  if (
    raw.includes("search")
    || raw.includes("grep")
    || raw.includes("ripgrep")
    || raw.includes("glob")
    || raw.includes("find")
    || raw.includes("scan")
    || raw.includes("list_files")
    || raw.includes("listfiles")
    || raw.includes("ls ")
    || raw.includes("ls\n")
    || raw.includes("tree")
    || raw.includes("read")
    || raw.includes("cat ")
    || raw.includes("cat\n")
    || raw.includes("open file")
    || raw.includes("open_file")
    || raw.includes("view file")
  ) {
    return i18n.t('aiPanel.activitySearching');
  }

  if (
    raw.includes("edit")
    || raw.includes("write")
    || raw.includes("patch")
    || raw.includes("file-change")
    || raw.includes("filechange")
    || raw.includes("diff")
  ) {
    return i18n.t('aiPanel.activityWorking');
  }

  if (raw.includes("command") || raw.includes("exec")) {
    return i18n.t('aiPanel.activityWorking');
  }

  return i18n.t('aiPanel.activityWorking');
}

type MessageDisplayItem =
  | { kind: "part"; key: string; part: AIPart }
  | { kind: "command-group"; key: string; parts: AIPart[] }
  | { kind: "command-run-group"; key: string; parts: AIPart[] }
  | { kind: "exploration-group"; key: string; parts: AIPart[] };

function getPartToolName(part: AIPart): string {
  return String(part.name || part.toolName || "").trim().toLowerCase();
}

function getToolInputRecord(part: AIPart): Record<string, unknown> {
  return part.input && typeof part.input === "object"
    ? part.input as Record<string, unknown>
    : {};
}

function readToolInputString(input: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

function getExplorationKind(part: AIPart): "read" | "search" | null {
  if (part.type !== "tool" && part.type !== "tool-call" && part.type !== "tool-result") return null;
  const toolName = getPartToolName(part);
  if (!toolName) return null;

  if (
    toolName.includes("read")
    || toolName.includes("open_file")
    || toolName.includes("openfile")
    || toolName.includes("view_file")
    || toolName.includes("cat")
  ) {
    return "read";
  }

  if (
    toolName.includes("glob")
    || toolName.includes("search")
    || toolName.includes("grep")
    || toolName.includes("find")
    || toolName.includes("ls")
    || toolName.includes("tree")
    || toolName.includes("list")
  ) {
    return "search";
  }

  return null;
}

function isExplorationPart(part: AIPart): boolean {
  return getExplorationKind(part) !== null;
}

function formatExplorationEntry(part: AIPart): string | null {
  const kind = getExplorationKind(part);
  if (!kind) return null;

  const toolName = getPartToolName(part);
  const input = getToolInputRecord(part);
  const path = readToolInputString(input, ["path", "file_path", "filePath", "dir", "directory", "cwd"]);
  const pattern = readToolInputString(input, ["pattern", "glob", "query", "search", "needle"]);

  if (kind === "read") {
    const label = path || pattern;
    return label ? `${i18n.t('aiPanel.toolRead')}  ${label}` : i18n.t('aiPanel.toolRead');
  }

  if (toolName.includes("glob")) {
    const g = i18n.t('aiPanel.toolGlob');
    if (path && pattern) return `${g}  ${path} / pattern=${pattern}`;
    if (pattern) return `${g}  pattern=${pattern}`;
    if (path) return `${g}  ${path}`;
    return g;
  }

  if (toolName.includes("grep") || toolName.includes("search") || toolName.includes("find")) {
    const s = i18n.t('aiPanel.toolSearch');
    if (path && pattern) return `${s}  ${path} / pattern=${pattern}`;
    if (pattern) return `${s}  pattern=${pattern}`;
    if (path) return `${s}  ${path}`;
    return s;
  }

  if (toolName.includes("tree") || toolName === "ls" || toolName.includes("list")) {
    return path ? `${i18n.t('aiPanel.toolBrowse')}  ${path}` : i18n.t('aiPanel.toolBrowse');
  }

  return path || pattern ? `${toolName}  ${path || pattern}` : toolName;
}

function buildExplorationSummary(parts: AIPart[]): string {
  const readEntries = new Set<string>();
  const searchEntries = new Set<string>();
  for (const part of parts) {
    const kind = getExplorationKind(part);
    const line = formatExplorationEntry(part) ?? String((part as any).id || "");
    if (kind === "read") readEntries.add(line);
    else if (kind === "search") searchEntries.add(line);
  }
  const labels: string[] = [];
  if (readEntries.size > 0) labels.push(`${readEntries.size} Read${readEntries.size === 1 ? "" : "s"}`);
  if (searchEntries.size > 0) labels.push(`${searchEntries.size} Search${searchEntries.size === 1 ? "" : "es"}`);
  const eventCount = parts.length;
  return labels.length > 0 ? `${eventCount} Event${eventCount === 1 ? "" : "s"} · ${labels.join(", ")}` : `${eventCount} Event${eventCount === 1 ? "" : "s"} · Explored`;
}

function isGroupablePart(part: AIPart): boolean {
  if (part.type === "reasoning") {
    const text = ((part.text as string) || (typeof part.reasoning === "string" ? part.reasoning : "")).trim();
    if (isHiddenAssistantMetaText(text)) return false;
    return text.length > 0;
  }
  return part.type === "step-start" || part.type === "step-finish";
}

function isCommandToolPart(part: AIPart): boolean {
  if (part.type !== "tool" && part.type !== "tool-call" && part.type !== "tool-result") {
    return false;
  }

  const toolName = getPartToolName(part);
  if (!toolName) return false;

  return toolName === "command"
    || toolName.includes("bash")
    || toolName.includes("shell")
    || toolName.includes("terminal")
    || toolName.includes("exec");
}

function isHiddenMetaPart(part: AIPart): boolean {
  if (part.type === "step-start" || part.type === "step-finish") return true;
  if (part.type === "text") {
    const text = (part.text as string) || "";
    if (!text.trim()) return true;
    return isHiddenAssistantMetaText(text);
  }
  if (part.type === "reasoning") {
    const text = ((part.text as string) || (typeof part.reasoning === "string" ? part.reasoning : "")).trim();
    if (!text) return true;
    return isHiddenAssistantMetaText(text);
  }
  if (part.type === "plan") {
    const text = ((part.text as string) || "").trim();
    return !text;
  }
  return false;
}

function isHiddenAssistantMetaText(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return normalized === "responding"
    || normalized === "responding..."
    || normalized.startsWith("responding to ");
}

function buildToolGroupLabel(parts: AIPart[]): string {
  let thinkingCount = 0;
  let toolCount = 0;
  for (const p of parts) {
    if (p.type === "reasoning") thinkingCount += 1;
    else if (p.type === "tool" || p.type === "tool-call" || p.type === "tool-result" || p.type === "file-change") toolCount += 1;
  }
  const eventCount = parts.length;
  if (thinkingCount > 0 && toolCount > 0) return `${eventCount} Event${eventCount === 1 ? "" : "s"} · Thinking, ${toolCount} Tool${toolCount !== 1 ? "s" : ""}`;
  if (thinkingCount > 0) return `${eventCount} Event${eventCount === 1 ? "" : "s"} · Thinking`;
  if (toolCount > 0) return `${eventCount} Event${eventCount === 1 ? "" : "s"} · ${toolCount} Tool${toolCount !== 1 ? "s" : ""}`;
  return `${eventCount} Event${eventCount === 1 ? "" : "s"}`;
}

function buildCommandGroupLabel(parts: AIPart[]): string {
  const commandCount = parts.filter((part) => isCommandToolPart(part)).length;
  const eventCount = parts.length;
  if (commandCount > 0) {
    return `${eventCount} Event${eventCount === 1 ? "" : "s"} · ${commandCount} Command${commandCount === 1 ? "" : "s"}`;
  }
  return `${eventCount} Event${eventCount === 1 ? "" : "s"}`;
}

function isEventDisplayPart(part: AIPart): boolean {
  if (isHiddenMetaPart(part)) return false;
  if (part.type === "activity") return false;
  if (part.type === "reasoning" || part.type === "plan") return true;
  if (part.type === "tool" || part.type === "tool-call" || part.type === "tool-result" || part.type === "file-change") {
    return true;
  }
  return false;
}

function buildMessageDisplayItems(parts: AIPart[]): MessageDisplayItem[] {
  const items: MessageDisplayItem[] = [];
  let i = 0;
  while (i < parts.length) {
    const part = parts[i];
    if (isHiddenMetaPart(part)) {
      i += 1;
      continue;
    }
    if (isEventDisplayPart(part)) {
      const runStart = i;
      const runParts: AIPart[] = [];
      while (i < parts.length) {
        const current = parts[i];
        if (isHiddenMetaPart(current)) {
          i += 1;
          continue;
        }
        if (!isEventDisplayPart(current)) break;
        runParts.push(current);
        i += 1;
      }
      if (runParts.length > 1) {
        items.push({
          kind: "command-group",
          key: `tool-group-${String((runParts[0] as any).id || runStart)}`,
          parts: runParts,
        });
      } else {
        items.push({
          kind: "part",
          key: String((runParts[0] as any).id || `part-${runStart}`),
          part: runParts[0],
        });
      }
    } else {
      items.push({
        kind: "part",
        key: String((part as any).id || `part-${i}`),
        part,
      });
      i += 1;
    }
  }
  return items;
}

function previewPartText(value: unknown, maxLength = 80): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.length <= maxLength ? normalized : `${normalized.slice(0, maxLength - 3)}...`;
}

function summarizeMessagesForDebug(messages: AIMessage[]) {
  return messages.map((message) => {
    const parts = Array.isArray(message.parts) ? message.parts : [];
    const displayItems = buildMessageDisplayItems(parts);
    return {
      id: message.id,
      role: message.role,
      partCount: parts.length,
      displayItems: displayItems.map((item) => (
        item.kind === "part"
          ? {
              kind: "part",
              id: String((item.part as any).id || ""),
              type: item.part.type,
              name: String(item.part.name || item.part.toolName || ""),
              state: String(item.part.state || ""),
              text: previewPartText(item.part.text ?? item.part.output ?? item.part.reasoning),
            }
          : {
              kind: item.kind,
              count: item.parts.length,
              ids: item.parts.map((part) => String((part as any).id || "")),
              types: item.parts.map((part) => part.type),
              names: item.parts.map((part) => String(part.name || part.toolName || "")),
            }
      )),
      parts: parts.map((part, index) => ({
        index,
        id: String((part as any).id || ""),
        type: part.type,
        name: String(part.name || part.toolName || ""),
        state: String(part.state || ""),
        text: previewPartText(part.text),
        reasoning: previewPartText((part as any).reasoning),
        output: previewPartText(part.output),
      })),
    };
  });
}

function logLoadedChatState(source: string, sessionId: string, backend: AiBackend, messages: AIMessage[]) {
  logger.info("ai-panel", "loaded chat state", {
    source,
    sessionId,
    backend,
    messageCount: messages.length,
    partCount: messages.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
    messages: summarizeMessagesForDebug(messages),
  });
}

function logMergedChatState(source: string, backend: AiBackend, originalMessages: AIMessage[], mergedMessages: AIMessage[]) {
  logger.info("ai-panel", "merged chat state", {
    source,
    backend,
    originalMessageCount: originalMessages.length,
    originalPartCount: originalMessages.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
    mergedMessageCount: mergedMessages.length,
    mergedPartCount: mergedMessages.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
    originalMessages: summarizeMessagesForDebug(originalMessages),
    mergedMessages: summarizeMessagesForDebug(mergedMessages),
  });
}

function isEventOnlyAssistantPart(part: AIPart): boolean {
  if (isHiddenMetaPart(part)) return true;
  if (part.type === "activity") return true;
  if (part.type === "reasoning" || part.type === "plan") return true;
  if (part.type === "tool" || part.type === "tool-call" || part.type === "tool-result" || part.type === "file-change") {
    return true;
  }
  return false;
}

function isEventOnlyAssistantMessage(message: AIMessage): boolean {
  if (message.role !== "assistant") return false;
  const parts = message.parts || [];
  if (parts.length === 0) return false;
  return parts.every((part) => isEventOnlyAssistantPart(part));
}

function isVisibleAssistantTextPart(part: AIPart): boolean {
  if (part.type !== "text") return false;
  const text = typeof part.text === "string" ? part.text : "";
  return text.trim().length > 0 && !isHiddenAssistantMetaText(text);
}

function splitLeadingAssistantEventParts(message: AIMessage): { leading: AIPart[]; trailing: AIPart[] } | null {
  if (message.role !== "assistant") return null;
  const parts = message.parts || [];
  const firstVisibleTextIndex = parts.findIndex((part) => isVisibleAssistantTextPart(part));
  if (firstVisibleTextIndex <= 0) return null;

  const leading = parts.slice(0, firstVisibleTextIndex);
  const trailing = parts.slice(firstVisibleTextIndex);
  const hasEventLeadingPart = leading.some((part) => isEventDisplayPart(part));
  const leadingIsEventOnly = leading.every((part) => isHiddenMetaPart(part) || isEventDisplayPart(part));

  if (!hasEventLeadingPart || !leadingIsEventOnly) return null;
  return { leading, trailing };
}

function mergeAssistantActivityMessages(messages: AIMessage[]): AIMessage[] {
  const merged: AIMessage[] = [];
  let pendingAssistantCluster: AIMessage | null = null;

  const flushPending = () => {
    if (!pendingAssistantCluster) return;
    merged.push(pendingAssistantCluster);
    pendingAssistantCluster = null;
  };

  for (const message of messages) {
    if (message.role !== "assistant") {
      flushPending();
      merged.push(message);
      continue;
    }

    const splitMessage = pendingAssistantCluster ? splitLeadingAssistantEventParts(message) : null;
    if (pendingAssistantCluster && splitMessage) {
      const cluster: AIMessage = pendingAssistantCluster;
      const previousCluster: AIMessage = {
        ...cluster,
        parts: [...(cluster.parts || []), ...splitMessage.leading],
        time: {
          created: cluster.time?.created ?? message.time?.created ?? Date.now(),
          updated: message.time?.updated ?? cluster.time?.updated ?? cluster.time?.created ?? Date.now(),
        },
        metadata: {
          ...(cluster.metadata || {}),
          mergedMessageIds: [
            ...(((cluster.metadata?.mergedMessageIds as string[] | undefined) || [])),
            `${message.id}:leading-events`,
          ],
        },
      };
      pendingAssistantCluster = previousCluster;
      flushPending();
      merged.push({
        ...message,
        id: `${message.id}:reply`,
        parts: splitMessage.trailing,
      });
      continue;
    }

    if (!isEventOnlyAssistantMessage(message)) {
      flushPending();
      merged.push(message);
      continue;
    }

    if (!pendingAssistantCluster) {
      pendingAssistantCluster = {
        ...message,
        id: `merged-${message.id}`,
        parts: [...(message.parts || [])],
        metadata: {
          ...(message.metadata || {}),
          mergedMessageIds: [message.id],
        },
      };
      continue;
    }

    pendingAssistantCluster = {
      ...pendingAssistantCluster,
      parts: [...(pendingAssistantCluster.parts || []), ...(message.parts || [])],
      time: {
        created: pendingAssistantCluster.time?.created ?? message.time?.created ?? Date.now(),
        updated: message.time?.updated ?? pendingAssistantCluster.time?.updated ?? pendingAssistantCluster.time?.created ?? Date.now(),
      },
      metadata: {
        ...(pendingAssistantCluster.metadata || {}),
        mergedMessageIds: [
          ...(((pendingAssistantCluster.metadata?.mergedMessageIds as string[] | undefined) || [])),
          message.id,
        ],
      },
    };
  }

  flushPending();
  return merged;
}

// ============================================================================
// Message Bubble
// ============================================================================

function MessageBubble({
  message,
  colors,
  fonts,
  radius,
  chatSkin,
  showDetailedView,
  pendingPermission,
  onPermissionReply,
}: {
  message: AIMessage;
  colors: any;
  fonts: any;
  radius: any;
  chatSkin: boolean;
  showDetailedView: boolean;
  pendingPermission?: AIPermission | null;
  onPermissionReply?: (response: PermissionResponse) => void;
}) {
  const { t } = useTranslation();
  const isUser = message.role === "user";
  const parts = message.parts || [];
  const displayItems = useMemo(() => buildMessageDisplayItems(parts), [parts]);

  const handleCopy = async () => {
    const text = messageText(message);
    if (text) await Clipboard.setStringAsync(text);
  };

      if (isUser) {
        const localStatus = typeof message.metadata?.localStatus === "string" ? message.metadata.localStatus : undefined;
        const isSending = localStatus === "sending" || (localStatus == null && message.id.startsWith("opt-"));
        const safeParts = parts.filter((part): part is AIPart => !!part && typeof part === "object");
        const userItems: ({ type: "bubble"; parts: AIPart[]; key: string } | { type: "image"; part: AIPart; key: string })[] = [];
        let bubbleParts: AIPart[] = [];
        const flushBubbleParts = () => {
          if (bubbleParts.length === 0) return;
          userItems.push({
            type: "bubble",
            parts: bubbleParts,
            key: `bubble-${userItems.length}`,
          });
          bubbleParts = [];
        };

        safeParts.forEach((part, index) => {
          if (isImageFilePart(part)) {
            flushBubbleParts();
            userItems.push({
              type: "image",
              part,
              key: String((part as any).id || `image-${index}`),
            });
            return;
          }
          bubbleParts.push(part);
        });
        flushBubbleParts();

        return (
          <View style={{ alignSelf: "flex-end", alignItems: "flex-end", marginVertical: 7, gap: 4 }}>
        {userItems.map((item) => (
          item.type === "image" ? (
            <FilePartView key={item.key} part={item.part} />
          ) : (
            <TouchableOpacity
              key={item.key}
              onLongPress={handleCopy}
              activeOpacity={0.8}
              style={[
                styles.userBubble,
                chatSkin && styles.skinUserBubble,
                {
                  backgroundColor: colors.bg.raised,
                  borderRadius: chatSkin ? 22 : 10,
                },
              ]}
            >
              {item.parts.map((part, i) => (
                <View key={i} style={i > 0 ? getMessagePartSpacingStyle(item.parts[i - 1], part, styles) : undefined}>
                  <MessagePartView
                    part={part}
                    isUser={true}
                    colors={colors}
                    fonts={fonts}
                    radius={radius}
                    showDetailedView={showDetailedView}
                    isOnlyMessagePart={item.parts.length === 1}
                  />
                </View>
              ))}
            </TouchableOpacity>
          )
        ))}
        {isSending ? <PulsingDots color={colors.fg.subtle} /> : null}
        {localStatus === "failed" || localStatus === "outcome-unknown" ? (
          <View style={styles.localPromptStatus}>
            <Text accessibilityLiveRegion="polite" style={{
              color: localStatus === "failed" ? colors.git.deleted : colors.fg.muted,
              fontSize: 12, fontFamily: fonts.sans.medium, textAlign: "right",
            }}>
              {t(localStatus === "failed" ? "aiPanel.promptNotSent" : "aiPanel.promptOutcomeUnknown")}
            </Text>
            {localStatus === "failed" && typeof message.metadata?.sendError === "string" ? (
              <Text selectable style={{ color: colors.fg.muted, fontSize: 12, textAlign: "right" }}>
                {message.metadata.sendError}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  // Assistant: full-width, no bubble bg
  return (
    <TouchableOpacity
      onLongPress={handleCopy}
      activeOpacity={1}
      style={[styles.assistantMessage, chatSkin && styles.skinAssistantMessage]}
    >
      {displayItems.map((item, i) => (
        <View
          key={item.key}
          style={i > 0 ? getDisplayItemSpacingStyle(displayItems[i - 1], item, styles) : undefined}
        >
          {item.kind === "command-group" ? (
            <CommandPartsDropdown
              commandParts={item.parts}
              colors={colors}
              fonts={fonts}
              radius={radius}
              showDetailedView={showDetailedView}
              pendingPermission={pendingPermission}
              onPermissionReply={onPermissionReply}
            />
          ) : item.kind === "command-run-group" ? (
            <CommandRunGroup
              commandParts={item.parts}
              colors={colors}
              fonts={fonts}
              radius={radius}
              showDetailedView={showDetailedView}
              pendingPermission={pendingPermission}
              onPermissionReply={onPermissionReply}
            />
          ) : item.kind === "exploration-group" ? (
            <ExplorationGroup
              parts={item.parts}
              colors={colors}
              fonts={fonts}
            />
          ) : (
            <MessagePartView
              part={item.part}
              isUser={false}
              colors={colors}
              fonts={fonts}
              radius={radius}
              showDetailedView={showDetailedView}
              pendingPermission={pendingPermission}
              onPermissionReply={onPermissionReply}
              isOnlyMessagePart={displayItems.length === 1}
            />
          )}
        </View>
      ))}
    </TouchableOpacity>
  );
}

function getMessagePartSpacingStyle(previous: AIPart | undefined, current: AIPart | undefined, styles: any) {
  if (!previous || !current) return undefined;

  const previousHasTextOutput = partHasTextOutput(previous);
  const currentHasTextOutput = partHasTextOutput(current);

  if (previousHasTextOutput || currentHasTextOutput) {
    return styles.messagePartSpacingLoose;
  }

  return styles.messagePartSpacingTight;
}

function partHasTextOutput(part: AIPart | undefined | null) {
  if (!part || typeof part !== "object") return false;
  if (part.type === "text" || part.type === "reasoning") return true;
  if ((part.type === "tool" || part.type === "tool-call" || part.type === "tool-result" || part.type === "file-change") && typeof part.output === "string") {
    return part.output.trim().length > 0;
  }
  return false;
}

function getDisplayItemSpacingStyle(previous: MessageDisplayItem, current: MessageDisplayItem, styles: any) {
  if (
    (previous.kind === "command-group" || previous.kind === "command-run-group")
    && (current.kind === "command-group" || current.kind === "command-run-group")
  ) {
    return styles.messagePartSpacingGroups;
  }
  if (previous.kind === "exploration-group" || current.kind === "exploration-group") {
    return styles.messagePartSpacingLoose;
  }

  const previousHasTextOutput = itemHasTextOutput(previous);
  const currentHasTextOutput = itemHasTextOutput(current);

  if (previousHasTextOutput || currentHasTextOutput) {
    return styles.messagePartSpacingLoose;
  }

  return styles.messagePartSpacingTight;
}

function itemHasTextOutput(item: MessageDisplayItem) {
  if (
    item.kind === "command-group"
    || item.kind === "command-run-group"
    || item.kind === "exploration-group"
  ) {
    return false;
  }
  return partHasTextOutput(item.part);
}

function ExplorationGroup({
  parts,
  colors,
  fonts,
}: {
  parts: AIPart[];
  colors: any;
  fonts: any;
}) {
  const [expanded, setExpanded] = useState(false);
  const summary = buildExplorationSummary(parts);
  const entries = useMemo(() => {
    const seen = new Set<string>();
    const lines: Array<{ kind: "read" | "search"; line: string }> = [];
    for (const part of parts) {
      const kind = getExplorationKind(part);
      const line = formatExplorationEntry(part);
      if (!kind || !line || seen.has(line)) continue;
      seen.add(line);
      lines.push({ kind, line });
    }
    return lines;
  }, [parts]);
  return (
    <View style={styles.commandGroupContainer}>
      <TouchableOpacity
        onPress={() => setExpanded((value) => !value)}
        activeOpacity={0.7}
        style={[styles.commandGroupHeader, expanded ? { backgroundColor: colors.bg.raised } : null]}
      >
        <View style={styles.commandGroupHeaderLeft}>
          <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
            <SquaresSubtract size={15} color={colors.fg.muted} strokeWidth={2} />
          </View>
          <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.medium, flex: 1 }}>
            {summary}
          </Text>
        </View>
      </TouchableOpacity>
      {expanded ? (
        <View style={styles.explorationGroupBody}>
          {entries.map((entry, index) => (
            <View key={`${entry.line}:${index}`} style={styles.groupListRow}>
              <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
                {entry.kind === "read"
                  ? <BookOpen size={15} color={colors.fg.muted} strokeWidth={2} />
                  : <Search size={15} color={colors.fg.muted} strokeWidth={2} />}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
                <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.regular }}>
                  {entry.line}
                </Text>
              </ScrollView>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function CommandPartsDropdown({
  commandParts,
  colors,
  fonts,
  radius,
  showDetailedView,
  pendingPermission,
  onPermissionReply,
}: {
  commandParts: AIPart[];
  colors: any;
  fonts: any;
  radius: any;
  showDetailedView: boolean;
  pendingPermission?: AIPermission | null;
  onPermissionReply?: (response: PermissionResponse) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = buildToolGroupLabel(commandParts);

  return (
    <View style={styles.commandGroupContainer}>
      <TouchableOpacity
        onPress={() => setExpanded((value) => !value)}
        activeOpacity={0.7}
        style={[styles.commandGroupHeader, expanded ? { backgroundColor: colors.bg.raised } : null]}
      >
        <View style={styles.commandGroupHeaderLeft}>
          <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
            <SquaresSubtract size={15} color={colors.fg.muted} strokeWidth={2} />
          </View>
          <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.medium, flex: 1 }}>
            {label}
          </Text>
        </View>
      </TouchableOpacity>
      {expanded ? (
        <View style={styles.commandGroupBody}>
          {commandParts.map((part, index) => (
            <View key={String((part as any).id || `command-part-${index}`)} style={styles.groupListRowWrap}>
              <MessagePartView
                part={part}
                isUser={false}
                colors={colors}
                fonts={fonts}
                radius={radius}
                showDetailedView={showDetailedView}
                pendingPermission={pendingPermission}
                onPermissionReply={onPermissionReply}
                groupedRow
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function CommandRunGroup({
  commandParts,
  colors,
  fonts,
  radius,
  showDetailedView,
  pendingPermission,
  onPermissionReply,
}: {
  commandParts: AIPart[];
  colors: any;
  fonts: any;
  radius: any;
  showDetailedView: boolean;
  pendingPermission?: AIPermission | null;
  onPermissionReply?: (response: PermissionResponse) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = buildCommandGroupLabel(commandParts);

  return (
    <View style={styles.commandGroupContainer}>
      <TouchableOpacity
        onPress={() => setExpanded((value) => !value)}
        activeOpacity={0.7}
        style={[styles.commandGroupHeader, expanded ? { backgroundColor: colors.bg.raised } : null]}
      >
        <View style={styles.commandGroupHeaderLeft}>
          <View style={[styles.commandGroupIconFrame, { borderColor: `${colors.fg.subtle}4D` }]}>
            <SquaresSubtract size={15} color={colors.fg.muted} strokeWidth={2} />
          </View>
          <Text style={{ color: colors.fg.muted, fontSize: typography.subHeading, fontFamily: fonts.sans.medium, flex: 1 }}>
            {label}
          </Text>
        </View>
      </TouchableOpacity>
      {expanded ? (
        <View style={styles.commandGroupBody}>
          {commandParts.map((part, index) => (
            <View key={String((part as any).id || `command-run-part-${index}`)} style={styles.groupListRowWrap}>
              <MessagePartView
                part={part}
                isUser={false}
                colors={colors}
                fonts={fonts}
                radius={radius}
                showDetailedView={showDetailedView}
                pendingPermission={pendingPermission}
                onPermissionReply={onPermissionReply}
                groupedRow
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function MessagePartView({
  part,
  isUser,
  colors,
  fonts,
  radius,
  showDetailedView,
  pendingPermission,
  onPermissionReply,
  groupedRow = false,
  isOnlyMessagePart = false,
}: {
  part: AIPart;
  isUser: boolean;
  colors: any;
  fonts: any;
  radius: any;
  showDetailedView: boolean;
  pendingPermission?: AIPermission | null;
  onPermissionReply?: (response: PermissionResponse) => void;
  groupedRow?: boolean;
  isOnlyMessagePart?: boolean;
}) {
  switch (part.type) {
    case "text":
      return <TextPartView part={part} isUser={isUser} />;
    case "file":
      return <FilePartView part={part} enforceBottomSpacing={isOnlyMessagePart} />;
    case "tool":
    case "tool-call":
    case "tool-result":
      return (
        <ToolCall
          part={part}
          colors={colors}
          fonts={fonts}
          radius={radius}
          permission={pendingPermission}
          onPermissionReply={onPermissionReply}
          groupedRow={groupedRow}
        />
      );
    case "file-change":
      return (
        <FileChange
          part={part}
          colors={colors}
          fonts={fonts}
          radius={radius}
        />
      );
    case "reasoning":
      return <ReasoningPartView part={part} />;
    case "plan":
      return <PlanPartView part={part} />;
    case "activity":
      return <ActivityPartView part={part} />;
    case "step-start":
      return null;
    case "step-finish":
      return <StepFinishView part={part} showDetailedView={showDetailedView} />;
    default:
      return null;
  }
}

// ============================================================================
// Permission Sheet
// ============================================================================

function PermissionSheet({
  visible,
  permission,
  colors,
  radius,
  fonts,
  onReply,
}: {
  visible: boolean;
  permission: AIPermission;
  colors: any;
  radius: any;
  fonts: any;
  onReply: (response: PermissionResponse) => void;
}) {
  const [modalVisible, setModalVisible] = useState(false);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(SCREEN_HEIGHT);
  const { t } = useTranslation();
  const fields = getPermissionFields(permission);

  const hideModal = useCallback(() => setModalVisible(false), []);

  useEffect(() => {
    if (visible) {
      setModalVisible(true);
      backdropOpacity.value = 0;
      sheetTranslateY.value = SCREEN_HEIGHT;
      backdropOpacity.value = withTiming(1, {
        duration: 220,
        easing: Easing.out(Easing.cubic),
      });
      sheetTranslateY.value = withTiming(0, {
        duration: 260,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      backdropOpacity.value = withTiming(0, {
        duration: 200,
        easing: Easing.out(Easing.cubic),
      });
      sheetTranslateY.value = withTiming(
        SCREEN_HEIGHT,
        {
          duration: 240,
          easing: Easing.out(Easing.cubic),
        },
        (finished) => {
          if (finished) runOnJS(hideModal)();
        }
      );
    }
  }, [visible, backdropOpacity, sheetTranslateY, hideModal]);

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));
  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  if (!modalVisible) return null;

  return (
    <Modal transparent animationType="none" visible onRequestClose={() => {}}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>
          <Animated.View style={[styles.sheetBackdrop, backdropAnimatedStyle]} pointerEvents="none" />
          <Animated.View
            style={[
              styles.sheetContainer,
              {
                backgroundColor: colors.bg.raised,
                borderTopLeftRadius: 20,
                borderTopRightRadius: 20,
                minHeight: 320,
                maxHeight: SCREEN_HEIGHT * 0.62,
              },
              sheetAnimatedStyle,
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={{ color: colors.fg.default, fontSize: 20, fontFamily: fonts.sans.semibold, flex: 1 }}>
                {t('aiPanel.permissionRequest')}
              </Text>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}
              keyboardDismissMode="on-drag"
            >
              <Text style={{ color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.semibold }}>
                {permission.title || permission.type}
              </Text>

              {fields.length > 0 ? (
                <View style={{ gap: 10 }}>
                  {fields.map((field) => (
                    <View key={field.label} style={{ gap: 4 }}>
                      <Text style={{ color: colors.fg.subtle, fontSize: 14, fontFamily: fonts.sans.medium }}>
                        {field.label}
                      </Text>
                      <Text
                        style={{
                          color: colors.fg.default,
                          fontSize: 14,
                          fontFamily: field.label === "Command" || field.label === "Directory"
                            ? fonts.mono.regular
                            : fonts.sans.regular,
                        }}
                      >
                        {field.value}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={{ gap: 8, paddingTop: 2 }}>
                <TouchableOpacity
                  onPress={() => onReply("once")}
                  style={[styles.permissionSheetPrimaryButton, { backgroundColor: colors.accent.default, borderRadius: radius.xl }]}
                  activeOpacity={0.75}
                >
                  <Text style={{ color: '#ffffff', fontSize: 14, fontFamily: fonts.sans.semibold }}>{t('aiPanel.allowOnce')}</Text>
                </TouchableOpacity>
                <View style={{ gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => onReply("always")}
                    style={[styles.permissionSheetSecondaryButton, { backgroundColor: colors.bg.base, borderRadius: radius.xl, borderColor: colors.border.secondary }]}
                    activeOpacity={0.75}
                  >
                    <Text style={{ color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.semibold }}>{t('aiPanel.alwaysAllow')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => onReply("reject")}
                    style={[styles.permissionSheetSecondaryButton, { backgroundColor: colors.bg.base, borderRadius: radius.xl, borderColor: colors.border.secondary }]}
                    activeOpacity={0.75}
                  >
                    <Text style={{ color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.semibold }}>{t('aiPanel.deny')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </ScrollView>
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

function QuestionDialog({ questionRequest, colors, radius, fonts, onSubmit, onReject }: {
  questionRequest: AIQuestion;
  colors: any;
  radius: any;
  fonts: any;
  onSubmit: (answers: string[][]) => void;
  onReject: () => void;
}) {
  const { t } = useTranslation();
  const questions = Array.isArray(questionRequest.questions) ? questionRequest.questions : [];
  const [selectedIndices, setSelectedIndices] = useState<Record<number, number | null>>(() =>
    Object.fromEntries(questions.map((question, index) => [index, Array.isArray(question?.options) && question.options.length > 0 ? 0 : null]))
  );
  const [freeformAnswers, setFreeformAnswers] = useState<Record<number, string>>({});

  const handleSubmit = () => {
    const answers = questions.map((question, index) => {
      const baseOptions = Array.isArray(question?.options) ? question.options : [];
      const options = question?.isOther
        ? [...baseOptions, { label: "__other__", description: "Enter a custom answer." }]
        : baseOptions;
      const selectedIndex = selectedIndices[index];
      const selectedLabel = selectedIndex != null ? options[selectedIndex]?.label : undefined;
      const typedValue = (freeformAnswers[index] || "").trim();

      if (selectedLabel === "__other__") {
        return typedValue ? [typedValue] : [];
      }

      if (selectedLabel) {
        return [selectedLabel];
      }

      return typedValue ? [typedValue] : [];
    });

    if (answers.every((entry) => entry.length > 0)) {
      onSubmit(answers);
    }
  };

  const canSubmit = questions.length > 0 && questions.every((question, index) => {
    const baseOptions = Array.isArray(question?.options) ? question.options : [];
    const options = question?.isOther
      ? [...baseOptions, { label: "__other__", description: "Enter a custom answer." }]
      : baseOptions;
    const selectedIndex = selectedIndices[index];
    const selectedLabel = selectedIndex != null ? options[selectedIndex]?.label : undefined;
    const typedValue = (freeformAnswers[index] || "").trim();

    if (selectedLabel === "__other__") {
      return typedValue.length > 0;
    }
    if (selectedLabel) {
      return true;
    }
    return typedValue.length > 0;
  });

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onReject}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.bg.raised, borderRadius: radius.md, borderColor: colors.bg.raised }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <Sparkles size={20} color={colors.accent.default} strokeWidth={2} />
              <Text style={{ color: colors.fg.default, fontSize: 15, fontFamily: fonts.sans.semibold }}>{t('aiPanel.inputNeeded')}</Text>
            </View>
            <ScrollView
              style={{ maxHeight: 420 }}
              contentContainerStyle={{ gap: 16, paddingBottom: 8 }}
              keyboardShouldPersistTaps="handled"
            >
            {questions.map((question, questionIndex) => {
              const baseOptions = Array.isArray(question?.options) ? question.options : [];
              const options = question?.isOther
                ? [...baseOptions, { label: "__other__", description: "Enter a custom answer." }]
                : baseOptions;
              const selectedIndex = selectedIndices[questionIndex];
              const selectedLabel = selectedIndex != null ? options[selectedIndex]?.label : undefined;
              const shouldShowFreeform = options.length === 0 || selectedLabel === "__other__";

              return (
                <View key={question.id || `${question.header}:${questionIndex}`}>
                  <Text style={{ color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.semibold, marginBottom: 6 }}>
                    {question?.header || `Question ${questionIndex + 1}`}
                  </Text>
                  <Text style={{ color: colors.fg.muted, fontSize: 13, fontFamily: fonts.sans.regular, marginBottom: 14 }}>
                    {question?.question || "The agent needs your input to continue."}
                  </Text>
                  {options.length > 0 ? (
                    <View style={{ gap: 8, marginBottom: shouldShowFreeform ? 12 : 0 }}>
                      {options.map((option, optionIndex) => {
                        const active = selectedIndex === optionIndex;
                        const label = option.label === "__other__" ? t('aiPanel.other') : option.label;
                        return (
                          <TouchableOpacity
                            key={`${label}:${optionIndex}`}
                            onPress={() => setSelectedIndices((prev) => ({ ...prev, [questionIndex]: optionIndex }))}
                            style={{
                              borderWidth: 1,
                              borderColor: active ? colors.accent.default : colors.bg.raised,
                              backgroundColor: colors.bg.raised,
                              borderRadius: radius.md,
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                            }}
                            activeOpacity={0.7}
                          >
                            <Text style={{ color: colors.fg.default, fontSize: 13, fontFamily: fonts.sans.semibold }}>
                              {label}
                            </Text>
                            {!!option.description && (
                              <Text style={{ color: colors.fg.muted, fontSize: 12, fontFamily: fonts.sans.regular, marginTop: 4 }}>
                                {option.description}
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : null}
                  {shouldShowFreeform ? (
                    <TextInput
                      value={freeformAnswers[questionIndex] || ""}
                      onChangeText={(value) => setFreeformAnswers((prev) => ({ ...prev, [questionIndex]: value }))}
                      placeholder={t('aiPanel.answerPlaceholder')}
                      placeholderTextColor={colors.fg.muted}
                      multiline={!question?.isSecret}
                      secureTextEntry={!!question?.isSecret}
                      style={{
                        color: colors.fg.default,
                        backgroundColor: colors.bg.raised,
                        borderRadius: radius.md,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        minHeight: question?.isSecret ? undefined : 96,
                        textAlignVertical: question?.isSecret ? "center" : "top",
                      }}
                    />
                  ) : null}
                </View>
              );
            })}
            </ScrollView>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <TouchableOpacity
                onPress={onReject}
                style={[styles.permissionBtn, { backgroundColor: colors.bg.raised, borderRadius: radius.sm }]}
                activeOpacity={0.7}
              >
                <Text style={{ color: colors.fg.default, fontSize: 13, fontFamily: fonts.sans.semibold }}>{t('aiPanel.dismiss')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSubmit}
                style={[styles.permissionBtn, { backgroundColor: colors.accent.default, borderRadius: radius.sm, opacity: canSubmit ? 1 : 0.5 }]}
                activeOpacity={0.7}
                disabled={!canSubmit}
              >
                <Text style={{ color: '#ffffff', fontSize: 13, fontFamily: fonts.sans.semibold }}>{t('aiPanel.submit')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

// ============================================================================
// API Key Setup
// ============================================================================

function ApiKeySetup({ providers, colors, radius, fonts, onSetKey }: {
  providers: AIProvider[];
  colors: any;
  radius: any;
  fonts: any;
  onSetKey: (providerId: string, key: string) => void;
}) {
  const { t } = useTranslation();
  const [selectedProvider, setSelectedProvider] = useState<string>(providers[0]?.id || "");
  const [keyInput, setKeyInput] = useState("");

  return (
    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24 }}>
      <Key size={40} color={colors.fg.muted} strokeWidth={1.5} />
      <Text style={{ color: colors.fg.default, fontSize: 16, fontFamily: fonts.sans.semibold, marginTop: 16, marginBottom: 8 }}>
        API Key Required
      </Text>
      <Text style={{ color: colors.fg.muted, fontSize: 13, fontFamily: fonts.sans.regular, textAlign: "center", marginBottom: 24 }}>
        Configure an API key for your AI provider to get started.
      </Text>

      {providers.map((p) => (
        <TouchableOpacity
          key={p.id}
          onPress={() => setSelectedProvider(p.id)}
          style={{
            flexDirection: "row", alignItems: "center", gap: 8,
            padding: 12, marginBottom: 8, width: "100%",
            backgroundColor: selectedProvider === p.id ? colors.bg.raised : colors.bg.raised,
            borderRadius: radius.sm, borderWidth: 1, borderColor: colors.bg.raised,
          }}
          activeOpacity={0.7}
        >
          <View style={{
            width: 16, height: 16, borderRadius: 8,
            borderWidth: 2, borderColor: selectedProvider === p.id ? colors.accent.default : colors.fg.muted,
            backgroundColor: selectedProvider === p.id ? colors.accent.default : "transparent",
          }} />
          <Text style={{ color: colors.fg.default, fontSize: 13, fontFamily: fonts.sans.regular }}>{p.name || p.id}</Text>
        </TouchableOpacity>
      ))}

      <TextInput
        style={{
          width: "100%", padding: 12, marginTop: 8,
          backgroundColor: colors.bg.raised, borderRadius: radius.sm,
          color: colors.fg.default, fontSize: 13, fontFamily: fonts.mono.regular,
        }}
        placeholder={t('aiPanel.apiKeyPlaceholder')}
        placeholderTextColor={colors.fg.subtle}
        value={keyInput}
        onChangeText={setKeyInput}
        secureTextEntry
        autoCapitalize="none"
      />

      <TouchableOpacity
        onPress={() => {
          if (selectedProvider && keyInput.trim()) {
            onSetKey(selectedProvider, keyInput.trim());
            setKeyInput("");
          }
        }}
        style={{
          marginTop: 16, paddingHorizontal: 24, paddingVertical: 12,
          backgroundColor: keyInput.trim() ? colors.accent.default : colors.bg.raised,
          borderRadius: radius.md,
        }}
        disabled={!keyInput.trim()}
        activeOpacity={0.7}
      >
        <Text style={{ color: keyInput.trim() ? '#ffffff' : colors.fg.subtle, fontSize: 14, fontFamily: fonts.sans.semibold }}>
          Save Key
        </Text>
      </TouchableOpacity>
    </View>
  );
}

// ============================================================================
// Backend Picker Sheet
// ============================================================================

// ============================================================================
// Bottom Sheet Picker
// ============================================================================

function ConfigureSheet({
  visible,
  backend,
  modelOptions,
  selectedModelId,
  onSelectModel,
  onClose,
  colors,
  fonts,
}: {
  visible: boolean;
  backend: AiBackend;
  modelOptions: { id: string; name: string; badges?: string[]; detail?: string }[];
  selectedModelId: string;
  onSelectModel: (id: string) => void;
  onClose: () => void;
  colors: any;
  fonts: any;
}) {
  const { t } = useTranslation();
  return (
    <InfoSheet visible={visible} onClose={onClose} title={t('aiPanel.modelTitle')} description={t('aiPanel.modelDesc')}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 0, paddingBottom: 48, gap: 12 }}
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: 6 }}>
          {modelOptions.length > 0 ? modelOptions.map((option) => {
            const selected = option.id === selectedModelId;
            return (
              <Pressable
                key={option.id}
                style={({ pressed }) => [
                  styles.sheetRow,
                  {
                    backgroundColor: selected ? colors.bg.raised : pressed ? colors.bg.raised : "transparent",
                    borderRadius: 8,
                  },
                ]}
                onPress={() => onSelectModel(option.id)}
              >
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={{ color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.regular }}>
                    {option.name}
                  </Text>
                  {!!option.detail && (
                    <Text numberOfLines={1} style={{ color: colors.fg.muted, fontSize: 11, fontFamily: fonts.sans.regular, marginTop: 2 }}>
                      {option.detail}
                    </Text>
                  )}
                </View>
                {!!option.badges?.length && (
                  <View style={{ flexDirection: "row", gap: 6, flexShrink: 0 }}>
                    {option.badges.slice(0, 3).map((badge) => (
                      <View key={badge} style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.bg.default }}>
                        <Text style={{ color: colors.fg.muted, fontSize: 10, fontFamily: fonts.sans.medium }}>
                          {badge}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </Pressable>
            );
          }) : (
            <View style={[styles.backendOption, { backgroundColor: colors.bg.raised, borderRadius: 10, opacity: 0.7 }]}>
              <Text style={{ color: colors.fg.muted, fontSize: 12, fontFamily: fonts.sans.regular }}>
                {backend === "codex" ? t('aiPanel.modelAuto') : t('aiPanel.modelNone')}
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </InfoSheet>
  );
}

function formatCount(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  if (value >= 1000000) return `${Math.round(value / 100000) / 10}M`;
  if (value >= 1000) return `${Math.round(value / 1000)}K`;
  return String(value);
}

function modelBadges(model: AIModel, isDefault: boolean): string[] {
  const badges: string[] = [];
  if (isDefault) badges.push(i18n.t('aiPanel.badgeDefault'));
  if (model.capabilities?.reasoning || model.supportedReasoningEfforts?.length || model.variants) badges.push(i18n.t('aiPanel.badgeReasoning'));
  if (model.capabilities?.attachment) badges.push(i18n.t('aiPanel.badgeFiles'));
  if (model.options?.serviceTier || model.id.toLowerCase().includes("fast")) badges.push(i18n.t('aiPanel.badgeFast'));
  return badges;
}

function modelDetail(model: AIModel): string | undefined {
  const parts: string[] = [];
  const context = formatCount(model.limit?.context);
  const output = formatCount(model.limit?.output);
  const variants = model.supportedReasoningEfforts?.map((effort) => effort.reasoningEffort)
    ?? (model.variants ? Object.keys(model.variants) : []);
  if (context) parts.push(`${context} ctx`);
  if (output) parts.push(`${output} out`);
  if (variants.length > 0) parts.push(variants.join(", "));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function parseModelOptionId(optionId: string): { providerID: string; modelID: string } | undefined {
  const separator = optionId.indexOf(":");
  if (separator <= 0) return undefined;
  return {
    providerID: optionId.slice(0, separator),
    modelID: optionId.slice(separator + 1),
  };
}

function pocketModelOptionId(model: string, options: { id: string }[]): string {
  const exact = `codex:${model}`;
  const withoutProvider = model.startsWith("openai/") ? `codex:${model.slice("openai/".length)}` : exact;
  if (options.some(option => option.id === exact)) return exact;
  return options.some(option => option.id === withoutProvider) ? withoutProvider : exact;
}

function AttachmentSheet({
  visible,
  onClose,
  onAfterClose,
  onGallery,
  onCamera,
  onFile,
  colors,
  fonts,
}: {
  visible: boolean;
  onClose: () => void;
  onAfterClose: () => void;
  onGallery: () => void;
  onCamera: () => void;
  onFile: () => void;
  colors: any;
  fonts: any;
}) {
  const { t } = useTranslation();
  const labelStyle = {
    color: colors.fg.default,
    fontSize: 14,
    fontFamily: fonts.sans.regular,
  };
  const iconSlotStyle = {
    width: 18,
    alignItems: "center" as const,
  };
  const rowStyle = {
    ...styles.sheetRow,
    paddingHorizontal: 0,
    backgroundColor: "transparent",
    borderRadius: 8,
  };

  return (
    <InfoSheet visible={visible} onClose={onClose} onAfterClose={onAfterClose} title={t('aiPanel.attachTitle')} description={t('aiPanel.attachDesc')}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 0, paddingBottom: 48, gap: 12 }}
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: 6 }}>
          <TouchableOpacity
            onPress={onGallery}
            activeOpacity={0.7}
            style={rowStyle}
          >
            <View style={iconSlotStyle}>
              <Foundation name="photo" size={16} color={colors.fg.default} />
            </View>
            <Text style={labelStyle}>{t('aiPanel.attachGallery')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onCamera}
            activeOpacity={0.7}
            style={rowStyle}
          >
            <View style={iconSlotStyle}>
              <Feather name="camera" size={16} color={colors.fg.default} />
            </View>
            <Text style={labelStyle}>{t('aiPanel.attachCamera')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onFile}
            activeOpacity={0.7}
            style={rowStyle}
          >
            <View style={iconSlotStyle}>
              <Fontisto name="paperclip" size={13} color={colors.fg.default} />
            </View>
            <Text style={labelStyle}>{t('aiPanel.attachFile')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </InfoSheet>
  );
}

function TuneSheet({
  visible,
  onClose,
  backend,
  pocket,
  agents,
  selectedAgent,
  onAgentChange,
  reasoningEffort,
  onReasoningChange,
  reasoningOptions,
  speed,
  onSpeedChange,
  speedOptions,
  permissionMode,
  permissionOptions,
  onPermissionChange,
  colors,
  fonts,
}: {
  visible: boolean;
  onClose: () => void;
  backend: AiBackend;
  pocket: boolean;
  agents: { id: string; name: string }[];
  selectedAgent: string;
  onAgentChange: (id: string) => void;
  reasoningEffort: string;
  onReasoningChange: (v: string) => void;
  reasoningOptions: { id: string; label: string }[];
  speed: string;
  onSpeedChange: (v: string) => void;
  speedOptions: { id: string; label: string }[];
  permissionMode: NonNullable<CodexPromptOptions["permissionMode"]>;
  permissionOptions: TurnPermissionOption[];
  onPermissionChange: (v: NonNullable<CodexPromptOptions["permissionMode"]>) => void;
  colors: any;
  fonts: any;
}) {
  const { t } = useTranslation();
  const sectionStyle = { marginBottom: 20, width: "100%" as const, alignSelf: "stretch" as const };
  const sectionLabelStyle = { color: colors.fg.subtle, fontSize: 11, fontFamily: fonts.sans.medium, marginBottom: 8 };
  const renderOptionGroup = <Id extends string,>(
    label: string,
    options: { id: Id; label: string }[],
    selectedValue: string,
    onSelect: (value: Id) => void,
  ) => (
    <View style={sectionStyle}>
      <Text style={sectionLabelStyle}>{label}</Text>
      <View style={{ flexDirection: "row", width: "100%", ...(pocket && { flexWrap: "wrap", gap: 6 }) }}>
        {options.map((option, index) => {
          const active = selectedValue === option.id;
          return (
            <TouchableOpacity
              key={option.id}
              onPress={() => onSelect(option.id)}
              activeOpacity={0.7}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              style={{
                flex: pocket ? undefined : 1,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: active ? colors.bg.raised : "transparent",
                alignItems: "center",
                marginRight: pocket || index === options.length - 1 ? 0 : 6,
              }}
            >
              <Text style={{ color: active ? colors.fg.default : colors.fg.muted, fontSize: 13, fontFamily: fonts.sans.regular }}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  return (
    <InfoSheet visible={visible} onClose={onClose} title={t("aiPanel.configureTitle")} description={t(pocket ? "aiPanel.pocketTurnOptionsDesc" : "aiPanel.configureDesc")}>
      <ScrollView
        style={{ width: "100%" }}
        contentContainerStyle={{ paddingBottom: 48 }}
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {!pocket && renderOptionGroup(
          t("aiPanel.configureMode"),
          agents.map(agent => ({ id: agent.id, label: agent.name })),
          selectedAgent,
          onAgentChange,
        )}
        {reasoningOptions.length > 0 && renderOptionGroup(t("aiPanel.configureReasoning"), reasoningOptions, reasoningEffort, onReasoningChange)}
        {backend === "codex" && speedOptions.length > 1 && renderOptionGroup(t("aiPanel.configureSpeed"), speedOptions, speed, onSpeedChange)}
        {backend === "codex" && renderOptionGroup(t("aiPanel.configurePermission"), permissionOptions, permissionMode, onPermissionChange)}
      </ScrollView>
    </InfoSheet>
  );
}

const AnimatedAITab = memo(
  ({
    tab,
    isActiveTab,
    isLast,
    showDivider,
    targetWidth,
    onPress,
    onClose,
    isNew,
    showIcon = true,
    colors,
    radius,
  }: {
    tab: AITab;
    isActiveTab: boolean;
    isLast: boolean;
    showDivider: boolean;
    targetWidth: number;
    onPress: () => void;
    onClose: () => void;
    isNew: boolean;
    showIcon?: boolean;
    colors: any;
    radius: any;
  }) => {
    const { fonts } = useTheme();
    const width = useSharedValue(isNew ? 0 : targetWidth);
    const opacity = useSharedValue(isNew ? 0 : 1);

    useEffect(() => {
      width.value = withSpring(targetWidth, { damping: 20, stiffness: 220, mass: 0.8 });
      opacity.value = withTiming(1, { duration: 150, easing: Easing.out(Easing.cubic) });
    }, [targetWidth, width, opacity]);

    const animatedStyle = useAnimatedStyle(() => ({
      width: width.value,
      opacity: opacity.value,
    }));

    return (
      <Animated.View style={[animatedStyle, { overflow: "hidden", height: "100%" }]}>
        <TouchableOpacity
          onPress={onPress}
          activeOpacity={0.8}
          style={{
            height: "100%",
            paddingLeft: 12,
            paddingRight: 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: isActiveTab ? colors.bg.base : "transparent",
            borderRightWidth: isLast ? 0 : 0.5,
            borderRightColor: colors.bg.raised,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 6 }}>
            {showIcon ? (
              <Sparkles
                size={14}
                color={isActiveTab ? colors.fg.default : colors.fg.muted}
                strokeWidth={2}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                fontFamily: isActiveTab ? fonts.sans.semibold : fonts.sans.regular,
                color: isActiveTab ? colors.fg.default : colors.fg.muted,
                flex: 1,
              }}
            >
              {tab.title}
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <X size={13} color={isActiveTab ? colors.fg.default : colors.fg.muted} strokeWidth={2} />
          </TouchableOpacity>
        </TouchableOpacity>
      </Animated.View>
    );
  }
);

// ============================================================================
// Main AI Panel
// ============================================================================

export default function AIPanel({ instanceId, isActive, bottomBarHeight }: PluginPanelProps) {
  const { t } = useTranslation();
  const { colors, radius, fonts, chatSkin } = useTheme();
  const isChatSkin = chatSkin === "gpt";
  const { settings } = useAppSettings();
  const headerHeight = useHeaderHeight();
  const { status, sessionState, sessionCode, pocketServer, pocketWorkspaceId, activeConnectionId, capabilities, selectPocketWorkspace } = useConnection();
  const { fs } = useApi();
  const searchWorkspaceFiles = fs.searchFiles;
  const readWorkspaceFile = fs.read;
  const { register, unregister } = useSessionRegistryActions();
  const drawerStatus = useDrawerStatus();
  const isDrawerOpen = drawerStatus === "open";

  // Session state
  const [sessionTabs, setSessionTabs] = useState<AITab[]>([]);
  const [draftTabs, setDraftTabs] = useState<AITab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [pendingBackend, setPendingBackend] = useState<AiBackend | null>(null);
  const [messagesMap, setMessagesMap] = useState<Record<string, AIMessage[]>>({});
  const [localPromptAttempts, setLocalPromptAttempts] = useState<LocalPromptAttempt[]>([]);

  // Config state
  const [agentsByBackend, setAgentsByBackend] = useState<Record<AiBackend, { id: string; name: string; icon?: React.ComponentType<any> }[]>>({
    opencode: DEFAULT_OPENCODE_AGENTS,
    codex: DEFAULT_CODEX_AGENTS,
  });
  const [modelOptionsByBackend, setModelOptionsByBackend] = useState<Record<AiBackend, { id: string; name: string; badges?: string[]; detail?: string }[]>>({
    opencode: [],
    codex: [],
  });
  const [selectedAgentByBackend, setSelectedAgentByBackend] = useState<Record<AiBackend, string>>({
    opencode: "build",
    codex: "default",
  });
  const [selectedModelByBackend, setSelectedModelByBackend] = useState<Record<AiBackend, string>>({
    opencode: "",
    codex: "",
  });
  const [codexReasoningEffort, setCodexReasoningEffort] = useState<NonNullable<CodexPromptOptions["reasoningEffort"]>>("medium");
  const [codexSpeed, setCodexSpeed] = useState<string>("default");
  const [pocketTurnOptions, setPocketTurnOptions] = useState<Record<string, CodexPromptOptions & { model?: string }>>({});
  const [codexPermissionMode, setCodexPermissionMode] = useState<NonNullable<CodexPromptOptions["permissionMode"]>>("default");
  const [providersByBackend, setProvidersByBackend] = useState<Record<AiBackend, AIProvider[]>>({
    opencode: [],
    codex: [],
  });

  // UI state
  const submittingPromptRef = useRef(false);
  const [submittingPrompt, setSubmittingPrompt] = useState(false);
  const attachmentPicker = useRef<(() => Promise<void>) | null>(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [atMentionActive, setAtMentionActive] = useState(false);
  const [atMentionQuery, setAtMentionQuery] = useState("");
  const [workspaceFileMatches, setWorkspaceFileMatches] = useState<string[]>([]);
  const [workspaceFilesLoading, setWorkspaceFilesLoading] = useState(false);
  const [streamingBySession, setStreamingBySession] = useState<Record<string, true>>({});
  const [sessionStatuses, setSessionStatuses] = useState<
    Record<string, "running" | "completed" | "error">
  >({});
  const sessionStatusesRef = useRef<Record<string, "running" | "completed" | "error">>({});
  const [pocketActiveTurns, setPocketActiveTurns] = useState<Record<string, string>>({});
  const observedPocketTurns = useRef(new Map<string, Set<string>>());
  const [stoppingBySession, setStoppingBySession] = useState<Record<string, true>>({});
  const [pendingPermission, setPendingPermission] = useState<AIPermission | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<AIQuestion | null>(null);
  const [activeSheet, setActiveSheet] = useState<ComposerSheet>(null);
  const [popoverPage, setPopoverPage] = useState<"reasoning" | "models" | "permissions">("reasoning");
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [skillCatalog, setSkillCatalog] = useState<{ rows: CodexSkill[]; notice?: string }>({ rows: [] });
  const closeComposerSheet = useCallback(() => {
    setActiveSheet(null);
    setPopoverPage("reasoning");
  }, []);
  useEffect(() => {
    if (!isActive || isDrawerOpen || !isChatSkin) {
      setActiveSheet(current => current === "popover" ? null : current);
    }
  }, [isActive, isDrawerOpen, isChatSkin]);
  const [backendPickerVisible, setBackendPickerVisible] = useState(false);
  const [folderPickerConnection, setFolderPickerConnection] = useState<string | null>(null);
  const [inputHeight, setInputHeight] = useState(52);
  const [composerHeight, setComposerHeight] = useState(104);
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [isVoiceBusy, setIsVoiceBusy] = useState(false);
  const voiceBusySpinSV = useSharedValue(0);
  const voiceBusySpinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${voiceBusySpinSV.value}deg` }],
  }));
  useEffect(() => {
    if (isVoiceBusy) {
      voiceBusySpinSV.value = 0;
      voiceBusySpinSV.value = withRepeat(
        withTiming(360, { duration: 900, easing: Easing.linear }),
        -1,
        false,
      );
    } else {
      voiceBusySpinSV.value = 0;
    }
  }, [isVoiceBusy, voiceBusySpinSV]);
  const [voiceDurationMs, setVoiceDurationMs] = useState(0);
  const [voiceWave, setVoiceWave] = useState<number[]>(
    () => Array.from({ length: VOICE_WAVE_BAR_COUNT }, () => VOICE_WAVE_IDLE_LEVEL)
  );
  const [needsApiKeyByBackend, setNeedsApiKeyByBackend] = useState<Record<AiBackend, boolean>>({
    opencode: false,
    codex: false,
  });
  const [isInitialized, setIsInitialized] = useState(false);
  const [isInitialSessionsLoading, setIsInitialSessionsLoading] = useState(false);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [errorMessages, setErrorMessages] = useState<Record<string, string[]>>({});
  const [showDetailedView, setShowDetailedView] = useState(false);
  const [messageSelection, setMessageSelection] = useState<{ start?: MessageSelectionAnchor; end?: MessageSelectionAnchor } | null>(null);
  const [sessionActivityLabels, setSessionActivityLabels] = useState<Record<string, string>>({});
  const inputHeightSV = useSharedValue(52);
  const voiceLayerOpacitySV = useSharedValue(0);
  const { height: keyboardHeightSV } = useReanimatedKeyboardAnimation();

  // Refs
  const inputRef = useRef<TextInput>(null);
  const recordingRef = useRef<Audio.Recording | null>(null);
  const latestVoiceLevelRef = useRef(VOICE_WAVE_IDLE_LEVEL);
  const voiceWaveIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const messagesListRef = useRef<FlashListRef<MessageListItem>>(null);
  const messagesMapRef = useRef<Record<string, AIMessage[]>>({});
  const streamingBySessionRef = useRef<Record<string, true>>({});
  const stoppingSessionIdsRef = useRef<Set<string>>(new Set());
  const codexFinalSyncInFlightRef = useRef<Set<string>>(new Set());
  const isNearBottomRef = useRef(true);
  const keepBottomOnResizeRef = useRef(true);
  const userDraggingMessagesRef = useRef(false);
  const prevStreamingRef = useRef(false);
  const contentHeightRef = useRef(0);
  const listViewportHeightRef = useRef(0);
  const pendingHistoryOffsetRef = useRef<number | null>(null);
  const lastContentHeightRef = useRef(0);
  const scrollFrameRef = useRef<number | null>(null);
  const scrollCorrectionFrameRef = useRef<number | null>(null);
  const refreshSessionMessagesRef = useRef<(sessionId: string, backend: AiBackend, force?: boolean, background?: boolean) => Promise<void>>(
    async () => {}
  );
  const messageRefreshInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const queuedMessageRefreshRef = useRef<Map<string, { force: boolean; background: boolean }>>(new Map());
  // A slow request must never overwrite a newer history snapshot.  The
  // Pocket API is polled, so two refreshes can overlap while a phone wakes
  // from background or the user returns to a cached tab.
  const messageSyncVersionRef = useRef<Record<string, number>>({});
  const previousDrawerStatusRef = useRef(drawerStatus);
  const generalRefreshFailuresRef = useRef<Record<string, number>>({});
  const deletedSessionKeysRef = useRef<Set<string>>(new Set());
  const clearScheduledScroll = useCallback(() => {
    if (scrollFrameRef.current != null) {
      cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
    if (scrollCorrectionFrameRef.current != null) {
      cancelAnimationFrame(scrollCorrectionFrameRef.current);
      scrollCorrectionFrameRef.current = null;
    }
  }, []);
  const getBottomScrollOffset = useCallback(() => {
    const viewportHeight = listViewportHeightRef.current;
    return Math.max(0, contentHeightRef.current - viewportHeight);
  }, []);
  const scheduleMessageScroll = useCallback((getOffset: () => number, animated: boolean, correctAfterScroll: boolean) => {
    clearScheduledScroll();
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      messagesListRef.current?.scrollToOffset({ offset: getOffset(), animated });
      if (!correctAfterScroll) return;
      // Correct any late list re-measure without kicking off a second animation.
      scrollCorrectionFrameRef.current = requestAnimationFrame(() => {
        scrollCorrectionFrameRef.current = null;
        messagesListRef.current?.scrollToOffset({ offset: getOffset(), animated: false });
      });
    });
  }, [clearScheduledScroll]);
  const scrollToLatest = useCallback((animated: boolean, correctAfterScroll = false) => {
    pendingHistoryOffsetRef.current = null;
    scheduleMessageScroll(getBottomScrollOffset, animated, correctAfterScroll);
  }, [getBottomScrollOffset, scheduleMessageScroll]);
  const tabs = useMemo(() => sortTabsByUpdatedAt([...sessionTabs, ...draftTabs]), [sessionTabs, draftTabs]);
  const activeSessionId = useMemo(() => {
    return tabs.find((t) => t.id === activeTabId)?.sessionId || null;
  }, [tabs, activeTabId]);
  useEffect(() => {
    if (pocketServer && activeSessionId) selectPocketWorkspace(activeSessionId);
  }, [activeSessionId, pocketServer, selectPocketWorkspace]);
  const isAnySessionStreaming = useMemo(
    () => Object.keys(streamingBySession).length > 0,
    [streamingBySession],
  );
  const isActiveSessionStreaming = !!activeSessionId && !!streamingBySession[activeSessionId];
  const isActiveSessionStopping = !!activeSessionId && !!stoppingBySession[activeSessionId];
  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) ?? null, [tabs, activeTabId]);
  const activeBackend: AiBackend = activeTab?.backend ?? pendingBackend ?? (pocketServer ? "codex" : "opencode");
  const agents = agentsByBackend[activeBackend] || [];
  const modelOptions = modelOptionsByBackend[activeBackend] || [];
  const pocketOptionsKey = activeTabId ?? "";
  const pocketOptions = pocketTurnOptions[pocketOptionsKey];
  const selectedAgent = pocketOptions?.mode ?? selectedAgentByBackend[activeBackend] ?? "";
  const selectedModel = pocketServer ? pocketOptions?.model ?? "" : selectedModelByBackend[activeBackend] || "";
  const draftScope = pocketServer ? `pocket:${pocketServer}` : `lunel:${sessionCode ?? ""}`;
  const draftKey = JSON.stringify([draftScope, activeBackend, activeSessionId ?? "new"]);
  const { setConversationScope } = usePlugins();
  const conversationTitle = activeTab?.sessionId ? activeTab.title : t("aiPanel.newSessionTitle");
  useEffect(() => {
    setConversationScope(status === "connected" || (pocketServer && sessionState === "active") ? {
      key: draftKey, host: draftScope, threadId: activeSessionId,
      workspaceThreadId: pocketServer ? activeSessionId ?? pocketWorkspaceId : undefined,
      title: conversationTitle,
    } : null);
  }, [activeSessionId, conversationTitle, draftKey, draftScope, pocketServer, pocketWorkspaceId, setConversationScope, sessionState, status]);
  useEffect(() => () => setConversationScope(null), [setConversationScope]);
  const drafts = useComposerDrafts();
  const { text: inputText, cwd: draftDirectory, attachments: pendingAttachments, taggedFiles, skills: selectedSkills } = getComposerDraft(draftKey);
  const changeDraft = useCallback((key: string, update: (draft: ComposerDraft) => ComposerDraft) => {
    void updateComposerDraft(key, update).catch(error => {
      logger.error("ai-panel", "could not save draft", { message: String(error) });
    });
  }, []);
  const setInputText = useCallback((change: React.SetStateAction<string>) => {
    changeDraft(draftKey, draft => {
      const text = typeof change === "function" ? change(draft.text) : change;
      return text === draft.text ? draft : { ...draft, text };
    });
  }, [changeDraft, draftKey]);
  const setTaggedFiles = useCallback((change: (files: ComposerDraft["taggedFiles"]) => ComposerDraft["taggedFiles"]) => {
    changeDraft(draftKey, draft => ({ ...draft, taggedFiles: change(draft.taggedFiles) }));
  }, [changeDraft, draftKey]);
  const hasComposerContent = Boolean(inputText.trim() || pendingAttachments.length);
  const remainingPocketImages = POCKET_IMAGE_LIMIT - pendingAttachments.filter(file => file.mime.startsWith("image/")).length;
  const unconfirmedPrompt = localPromptAttempts.find(attempt =>
    attempt.bucketId === activeSessionId && attempt.message.metadata?.localStatus === "outcome-unknown"
  );
  const pocketAvailable = !pocketServer || status === "connected";
  const canSendPrompt = drafts !== null && hasComposerContent && !unconfirmedPrompt && pocketAvailable;
  const showsStopAction = isActiveSessionStreaming && !hasComposerContent && (!pocketServer || !!(activeSessionId && pocketActiveTurns[activeSessionId]));
  let sendBackground = colors.bg.base;
  if (isChatSkin && (showsStopAction || canSendPrompt)) sendBackground = CHAT_SKIN_SEND_COLOR;
  else if (showsStopAction) sendBackground = "transparent";
  else if (canSendPrompt) sendBackground = colors.accent.default;
  const inheritedModel = pocketServer && activeTab?.model
    ? pocketModelOptionId(activeTab.model, modelOptions)
    : pocketServer ? selectedModelByBackend[activeBackend] || "" : "";
  const effectiveModel = selectedModel || inheritedModel;
  const selectedReasoning = pocketServer
    ? pocketOptions?.reasoningEffort ?? (selectedModel ? undefined : activeTab?.reasoningEffort) ?? ""
    : codexReasoningEffort;
  const selectedPermission = pocketServer ? pocketOptions?.permissionMode ?? "default" : codexPermissionMode;
  const providers = providersByBackend[activeBackend] || [];
  const selectedModelInfo = useMemo(() => {
    const parsed = parseModelOptionId(effectiveModel);
    if (!parsed) return undefined;
    const provider = providers.find((p) => p.id === parsed.providerID);
    return provider?.models?.[parsed.modelID];
  }, [providers, effectiveModel]);
  const reasoningOptions = useMemo(() => {
    if (activeBackend === "opencode") {
      return Object.keys(selectedModelInfo?.variants ?? {}).map((variant) => ({
        id: variant,
        label: variant.charAt(0).toUpperCase() + variant.slice(1),
      }));
    }
    const efforts = selectedModelInfo?.supportedReasoningEfforts ?? [];
    if (pocketServer && efforts.length === 0) return [];
    if (efforts.length === 0) {
      const current = codexReasoningEffort || selectedModelInfo?.defaultReasoningEffort;
      return current
        ? [{ id: current, label: current.charAt(0).toUpperCase() + current.slice(1) }]
        : [];
    }
    const options = efforts.map((effort) => ({
      id: effort.reasoningEffort,
      label: effort.reasoningEffort.charAt(0).toUpperCase() + effort.reasoningEffort.slice(1),
      description: effort.description,
    }));
    return pocketServer
      ? [{ id: "", label: t('common.default'), description: undefined }, ...options]
      : options;
  }, [activeBackend, codexReasoningEffort, selectedModelInfo, pocketServer, t]);
  const codexSpeedOptions = useMemo(() => {
    if (activeBackend !== "codex") return [];
    const tiers = selectedModelInfo?.additionalSpeedTiers ?? [];
    return [
      { id: "default", label: t('common.default') },
      ...tiers.map((tier) => ({
        id: tier,
        label: tier.charAt(0).toUpperCase() + tier.slice(1),
      })),
    ];
  }, [activeBackend, selectedModelInfo]);
  const needsApiKey = needsApiKeyByBackend[activeBackend] || false;
  const isActiveSessionLoading =
    !!activeSessionId &&
    loadingSessionId === activeSessionId &&
    messagesMap[activeSessionId] === undefined;
  const composerBottomOffset = composerHeight;

  useEffect(() => {
    if (pocketServer || (activeBackend !== "codex" && activeBackend !== "opencode") || reasoningOptions.length === 0) return;
    const supported = reasoningOptions.map((option) => option.id);
    if (supported.includes(codexReasoningEffort)) return;
    const defaultEffort = selectedModelInfo?.defaultReasoningEffort;
    setCodexReasoningEffort(defaultEffort && supported.includes(defaultEffort) ? defaultEffort : supported[0]);
  }, [activeBackend, codexReasoningEffort, reasoningOptions, selectedModelInfo, pocketServer]);

  useEffect(() => {
    if (activeBackend !== "codex" || codexSpeedOptions.length === 0) return;
    const supported = codexSpeedOptions.map((option) => option.id);
    if (supported.includes(codexSpeed)) return;
    setCodexSpeed("default");
  }, [activeBackend, codexSpeed, codexSpeedOptions]);

  useEffect(() => {
    messagesMapRef.current = messagesMap;
  }, [messagesMap]);

  useEffect(() => {
    streamingBySessionRef.current = streamingBySession;
  }, [streamingBySession]);

  useEffect(() => {
    sessionStatusesRef.current = sessionStatuses;
  }, [sessionStatuses]);

  const setSessionStatus = useCallback((
    sessionId: string,
    status: "running" | "completed" | "error",
    authoritative = false,
  ) => {
    if (!sessionId) return;
    // A failed Codex turn emits turn/failed, session.idle and session.error in
    // that order. Keep the error until the next turn starts.
    if (
      !authoritative && status === "completed"
      && sessionStatusesRef.current[sessionId] === "error"
      && streamingBySessionRef.current[sessionId] !== true
    ) {
      return;
    }
    if (sessionStatusesRef.current[sessionId] === status) return;
    const next = { ...sessionStatusesRef.current, [sessionId]: status };
    sessionStatusesRef.current = next;
    setSessionStatuses(next);
  }, []);

  // AI hook with event handling
  const ai = useAI({
    onEvent: useCallback((event: AIEvent) => {
      const props = event.properties || {};

      switch (event.type) {
        case "message.updated": {
          // OpenCode: properties = { info: { sessionID, id, role, time, error, ... } }
          const info = (props.info || props) as Record<string, unknown>;
          const sessId = (info.sessionID as string) || (info.sessionId as string);
          const msgId = info.id as string;
          const role = (info.role as string) === "user" ? "user" : "assistant";
          const timeInfo = info.time as Record<string, unknown> | undefined;
          const created = typeof timeInfo?.created === "number" ? timeInfo.created : undefined;
          const updated = typeof timeInfo?.updated === "number" ? timeInfo.updated : undefined;
          const messageTime = created != null || updated != null
            ? {
                created: created ?? (updated as number),
                updated: updated ?? (created as number),
              }
            : undefined;
          if (sessId && msgId) {
            setMessagesMap((prev) => {
              let existing = prev[sessId] || [];
              // When a real user message arrives, remove the optimistic placeholder
              if (role === "user") {
                existing = existing.filter((m) => !m.id.startsWith("opt-"));
              }
              const idx = existing.findIndex((m) => m.id === msgId);
              if (idx >= 0) {
                // Update metadata but preserve parts (parts come via message.part.updated)
                const updated = [...existing];
                updated[idx] = {
                  ...updated[idx],
                  role: role as "user" | "assistant",
                  time: messageTime ?? updated[idx].time,
                };
                return { ...prev, [sessId]: updated };
              }
              // New message shell — parts will arrive via message.part.updated
              return {
                ...prev,
                [sessId]: [...existing, { id: msgId, role: role as "user" | "assistant", parts: [], time: messageTime }],
              };
            });
          }
          break;
        }
        case "message.part.updated": {
          // OpenCode: properties = { part: { id, sessionID, messageID, type, text, ... }, message?: { sessionID, id, ... } }
          const part = props.part as (AIPart & { id?: string; sessionID?: string; messageID?: string }) | undefined;
          const msgInfo = props.message as Record<string, unknown> | undefined;
          const sessId = (part?.sessionID as string) || (msgInfo?.sessionID as string) || (props.sessionID as string);
          const msgId = (part?.messageID as string) || (msgInfo?.id as string) || (props.messageID as string);
          const partId = part?.id as string | undefined;
          const shouldReplaceStreamingText = event.backend === "codex" && !!partId;
          if (sessId && msgId && part != null) {
            const nextActivityLabel = deriveActivityLabelFromPart(part);
            if (nextActivityLabel && !stoppingSessionIdsRef.current.has(sessId)) {
              setSessionActivityLabels((prev) => ({ ...prev, [sessId]: nextActivityLabel }));
            }
            setMessagesMap((prev) => {
              const existing = prev[sessId] || [];
              const msgIdx = existing.findIndex((m) => m.id === msgId);
              if (msgIdx >= 0) {
                const updated = [...existing];
                const msg = { ...updated[msgIdx], parts: [...(updated[msgIdx].parts || [])] };
                // Match by part id when available. Some streaming backends send
                // partial updates without stable ids; in that case merge by type
                // so we don't render noisy chunk-by-chunk duplicates.
                const existingPartIdx = partId
                  ? msg.parts.findIndex((p) => (p as any).id === partId)
                  : findStreamingPartIndex(msg.parts, part);
                if (existingPartIdx >= 0) {
                  msg.parts[existingPartIdx] = mergePartUpdate(msg.parts[existingPartIdx], part, {
                    replaceText: shouldReplaceStreamingText,
                  });
                } else {
                  msg.parts.push(part);
                }
                updated[msgIdx] = msg;
                return { ...prev, [sessId]: updated };
              }
              // Message doesn't exist yet — create shell with this part
              const role = (msgInfo?.role as string) === "user" ? "user" : "assistant";
              return {
                ...prev,
                [sessId]: [...existing, { id: msgId, role: role as "user" | "assistant", parts: [part] }],
              };
            });
          }
          break;
        }
        case "message.part.removed": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          const msgId = props.messageID as string | undefined;
          const partId = (props.partID as string) || (props.partId as string);
          if (!sessId || !msgId || !partId) break;
          setMessagesMap((prev) => {
            const existing = prev[sessId] || [];
            const msgIdx = existing.findIndex((m) => m.id === msgId);
            if (msgIdx < 0) return prev;
            const updated = [...existing];
            updated[msgIdx] = {
              ...updated[msgIdx],
              parts: (updated[msgIdx].parts || []).filter((part) => (part as any).id !== partId),
            };
            return { ...prev, [sessId]: updated };
          });
          break;
        }
        case "session.updated": {
          const info = (props.info || props) as Record<string, unknown>;
          const backend = (event.backend ?? "opencode") as AiBackend;
          const sessId = info.id as string;
          const deletedKey = `${backend}:${sessId}`;
          if (sessId && deletedSessionKeysRef.current.has(deletedKey)) {
            break;
          }
          const title = info.title as string;
          const updatedAt = (info.time as Record<string, unknown> | undefined)?.updated as number | undefined;
          const modelSettings = {
            ...("model" in info && { model: typeof info.model === "string" ? info.model : undefined }),
            ...("reasoningEffort" in info && { reasoningEffort: typeof info.reasoningEffort === "string" ? info.reasoningEffort : undefined }),
          };
          const cwd = [info.cwd, info.directory].find((path): path is string => typeof path === "string" && !!path);
          if (sessId) {
            setSessionTabs((prev) => {
              const existingIndex = prev.findIndex((t) => t.sessionId === sessId && t.backend === backend);
              if (existingIndex >= 0) {
                const updated = [...prev];
                updated[existingIndex] = {
                  ...updated[existingIndex],
                  ...modelSettings,
                  cwd: cwd ?? updated[existingIndex].cwd,
                  title: title || updated[existingIndex].title,
                };
                updated.sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
                return updated;
              }

              return mergeSessionTabs(prev, [{
                id: sessId,
                ...modelSettings,
                cwd,
                title: title || t('aiPanel.defaultConversationTitle'),
                backend,
                time: {
                  created: Date.now(),
                  updated: typeof updatedAt === "number" ? updatedAt : Date.now(),
                },
              }]);
            });
          }
          break;
        }
        case "session.deleted": {
          const info = (props.info || props) as Record<string, unknown>;
          const backend = (event.backend ?? "opencode") as AiBackend;
          const sessId = (info.id as string) || (props.sessionID as string) || (props.sessionId as string);
          if (!sessId) break;
          deletedSessionKeysRef.current.add(`${backend}:${sessId}`);
          setSessionTabs((prev) => prev.filter((t) => !(t.sessionId === sessId && t.backend === backend)));
          setMessagesMap((prev) => {
            const next = { ...prev };
            delete next[sessId];
            return next;
          });
          setErrorMessages((prev) => {
            const next = { ...prev };
            delete next[sessId];
            return next;
          });
          setSessionActivityLabels((prev) => {
            const next = { ...prev };
            delete next[sessId];
            return next;
          });
          setActiveTabId((prev) => (prev === sessId ? null : prev));
          setStreamingBySession((prev) => {
            if (!prev[sessId]) return prev;
            const next = { ...prev };
            delete next[sessId];
            return next;
          });
          setSessionStatuses((prev) => {
            if (!(sessId in prev)) return prev;
            const next = { ...prev };
            delete next[sessId];
            sessionStatusesRef.current = next;
            return next;
          });
          break;
        }
        case "session.status": {
          // OpenCode: properties = { sessionID, status: { type: "idle" | "busy" | "retry" } }
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          const statusObj = props.status as Record<string, unknown> | string | undefined;
          const streaming = isAiStatusRunning(statusObj);
          if (sessId) {
            setStreamingBySession((prev) => {
              if (streaming) {
                if (prev[sessId]) return prev;
                return { ...prev, [sessId]: true };
              }
              if (!prev[sessId]) return prev;
              const next = { ...prev };
              delete next[sessId];
              return next;
            });
            if (!streaming && !stoppingSessionIdsRef.current.has(sessId)) {
              setStoppingBySession((prev) => {
                if (!prev[sessId]) return prev;
                const next = { ...prev };
                delete next[sessId];
                return next;
              });
            }
          }
          if (sessId && streaming) {
            setSessionActivityLabels((prev) => {
              const current = prev[sessId];
              if (
                current === i18n.t('aiPanel.activitySearching')
                || current === i18n.t('aiPanel.activityWaitingApproval')
                || current === i18n.t('aiPanel.activityWaitingInput')
                || current === i18n.t('aiPanel.activityStopping')
              ) {
                return prev;
              }
              return {
                ...prev,
                [sessId]: i18n.t('aiPanel.activityThinking'),
              };
            });
          }
          if (sessId) setSessionStatus(sessId, streaming ? "running" : "completed");
          break;
        }
        case "session.idle": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          const backend = (event.backend ?? "opencode") as AiBackend;
          if (sessId) {
            logger.info("ai-panel", "session idle received", {
              sessionId: sessId,
              backend,
              hadStreaming: Boolean(streamingBySessionRef.current[sessId]),
              currentMessageCount: (messagesMapRef.current[sessId] || []).length,
              currentPartCount: (messagesMapRef.current[sessId] || []).reduce((sum, message) => sum + (message.parts?.length || 0), 0),
            });
            setStreamingBySession((prev) => {
              if (!prev[sessId]) return prev;
              const next = { ...prev };
              delete next[sessId];
              return next;
            });
            if (!stoppingSessionIdsRef.current.has(sessId)) {
              setStoppingBySession((prev) => {
                if (!prev[sessId]) return prev;
                const next = { ...prev };
                delete next[sessId];
                return next;
              });
            }
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityDone') }));
            if (settings.agentNotificationsEnabled && !props.turnFailed) {
              void notifyAgentEvent({
                key: `idle:${Date.now()}`,
                sessionId: sessId,
                event: "complete",
                title: i18n.t('aiPanel.activityDone'),
                body: tabs.find(tab => tab.sessionId === sessId)?.title || sessId,
                soundEnabled: settings.agentNotificationSoundEnabled,
              }).catch(() => {});
            }
            // Codex streams partial deltas; after completion force a canonical
            // re-read so final rendering is clean and fully normalized.
            if (backend === "codex" && !codexFinalSyncInFlightRef.current.has(sessId)) {
              logger.info("ai-panel", "starting codex final sync", {
                sessionId: sessId,
                beforeMessageCount: (messagesMapRef.current[sessId] || []).length,
                beforePartCount: (messagesMapRef.current[sessId] || []).reduce((sum, message) => sum + (message.parts?.length || 0), 0),
              });
              codexFinalSyncInFlightRef.current.add(sessId);
              void refreshSessionMessagesRef.current(sessId, "codex", true).finally(() => {
                codexFinalSyncInFlightRef.current.delete(sessId);
                logger.info("ai-panel", "finished codex final sync", {
                  sessionId: sessId,
                  afterMessageCount: (messagesMapRef.current[sessId] || []).length,
                  afterPartCount: (messagesMapRef.current[sessId] || []).reduce((sum, message) => sum + (message.parts?.length || 0), 0),
                });
              });
            }
            // turn/failed is followed by session.error; that final event flips
            // this to error below.
            setSessionStatus(sessId, "completed");
          }
          break;
        }
        case "permission.updated": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (sessId) {
            setSessionStatus(sessId, "running");
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityWaitingApproval') }));
          }
          setPendingPermission(props as unknown as AIPermission);
          if (sessId && settings.agentNotificationsEnabled) {
            void notifyAgentEvent({
              key: String(props.id || 'permission'),
              sessionId: sessId,
              event: "permission",
              title: i18n.t('aiPanel.activityWaitingApproval'),
              body: String(props.title || tabs.find(tab => tab.sessionId === sessId)?.title || sessId),
              soundEnabled: settings.agentNotificationSoundEnabled,
            }).catch(() => {});
          }
          break;
        }
        case "permission.replied": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (sessId) {
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityWorking') }));
          }
          setPendingPermission(null);
          break;
        }
        case "question.asked": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (sessId) {
            setSessionStatus(sessId, "running");
            setStreamingBySession((prev) => (
              prev[sessId]
                ? prev
                : { ...prev, [sessId]: true }
            ));
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityWaitingInput') }));
          }
          setPendingQuestion(props as unknown as AIQuestion);
          if (sessId && settings.agentNotificationsEnabled) {
            void notifyAgentEvent({
              key: String(props.id || 'question'),
              sessionId: sessId,
              event: "question",
              title: i18n.t('aiPanel.activityWaitingInput'),
              body: tabs.find(tab => tab.sessionId === sessId)?.title || sessId,
              soundEnabled: settings.agentNotificationSoundEnabled,
            }).catch(() => {});
          }
          break;
        }
        case "session.retry": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (!sessId) break;
          setSessionStatus(sessId, "running");
          setStreamingBySession((prev) => prev[sessId] ? prev : { ...prev, [sessId]: true });
          setStoppingBySession((prev) => {
            if (!prev[sessId]) return prev;
            const next = { ...prev };
            delete next[sessId];
            return next;
          });
          setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityRetry') }));
          if (settings.agentNotificationsEnabled) {
            const error = typeof props.error === 'string' ? props.error : i18n.t('aiPanel.activityNetworkError');
            void notifyAgentEvent({
              key: String(props.retryKey || props.turnId || 'retry'),
              sessionId: sessId,
              event: "retry",
              title: i18n.t('aiPanel.activityRetry'),
              body: error,
              soundEnabled: settings.agentNotificationSoundEnabled,
            }).catch(() => {});
          }
          break;
        }
        case "question.replied":
        case "question.rejected": {
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (sessId) {
            setStreamingBySession((prev) => (
              prev[sessId]
                ? prev
                : { ...prev, [sessId]: true }
            ));
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityWorking') }));
          }
          setPendingQuestion(null);
          break;
        }
        case "session.error":
        case "prompt_error": {
          if (event.type === "session.error" && (props.willRetry === true || props.will_retry === true)) break;
          const rawErr = props.error;
          const errMsg = typeof rawErr === 'string' ? rawErr : (rawErr && typeof rawErr === 'object' ? ((rawErr as any).message || (rawErr as any).name || JSON.stringify(rawErr)) : null) || t('aiPanel.anErrorOccurred');
          const sessId = (props.sessionID as string) || (props.sessionId as string);
          if (sessId) {
            if (stoppingSessionIdsRef.current.has(sessId) && isAbortLikeError(rawErr)) {
              setSessionActivityLabels((prev) => ({ ...prev, [sessId]: "Interrupted" }));
              setSessionStatus(sessId, "completed");
              break;
            }
            setSessionStatus(sessId, "error");
            setStreamingBySession((prev) => {
              if (!prev[sessId]) return prev;
              const next = { ...prev };
              delete next[sessId];
              return next;
            });
            setSessionActivityLabels((prev) => ({ ...prev, [sessId]: i18n.t('aiPanel.activityError') }));
            setErrorMessages((prev) => ({
              ...prev,
              [sessId]: [...(prev[sessId] || []), errMsg],
            }));
            if (settings.agentNotificationsEnabled) {
              void notifyAgentEvent({
                key: String(props.turnId || 'error') + ':' + errMsg,
                sessionId: sessId,
                event: "error",
                title: i18n.t('aiPanel.activityError'),
                body: errMsg,
                soundEnabled: settings.agentNotificationSoundEnabled,
              }).catch(() => {});
            }
          } else {
            Alert.alert(i18n.t('aiPanel.aiError'), errMsg);
          }
          break;
        }
      }
    }, [settings.agentNotificationsEnabled, settings.agentNotificationSoundEnabled]),
  });

  // Initialize on connection
  useEffect(() => {
    if (status !== "connected" || isInitialized) return;

    const init = async () => {
      setIsInitialized(true);
      setIsInitialSessionsLoading(true);
      try {
        void Promise.allSettled((["opencode", "codex"] as AiBackend[]).map(async (backend) => {
          try {
            const agentsList = await ai.getAgents(backend);
            if (Array.isArray(agentsList) && agentsList.length > 0) {
              const filteredAgents = backend === "opencode"
                ? (agentsList as AIAgent[]).filter((a) => {
                    const normalized = (a.mode || a.name || "").trim().toLowerCase();
                    return normalized === "build" || normalized === "plan";
                  })
                : (agentsList as AIAgent[]);
              const mapped = filteredAgents.map((a) => {
                const raw = a.name || a.mode;
                const id = (a.mode || a.name || "").trim().toLowerCase();
                return {
                  id: id || raw,
                  name: raw.charAt(0).toUpperCase() + raw.slice(1),
                  icon: a.mode === "plan" ? MapIcon : Hammer,
                };
              });
              const resolvedAgents = mapped.length === 0
                ? (backend === "codex" ? DEFAULT_CODEX_AGENTS : DEFAULT_OPENCODE_AGENTS)
                : mapped;
              setAgentsByBackend((prev) => ({ ...prev, [backend]: resolvedAgents }));
              setSelectedAgentByBackend((prev) => ({ ...prev, [backend]: resolvedAgents[0]?.id || "" }));
            } else if (backend === "codex") {
              setAgentsByBackend((prev) => ({ ...prev, codex: DEFAULT_CODEX_AGENTS }));
              setSelectedAgentByBackend((prev) => ({ ...prev, codex: "default" }));
            }
          } catch {
            if (backend === "codex") {
              setAgentsByBackend((prev) => ({ ...prev, codex: DEFAULT_CODEX_AGENTS }));
              setSelectedAgentByBackend((prev) => ({ ...prev, codex: "default" }));
            }
          }

          try {
            const result = await ai.getProviders(backend);
            const providersList = result.providers;
            const defaults = result.defaults || {};
            if (Array.isArray(providersList)) {
              setProvidersByBackend((prev) => ({ ...prev, [backend]: providersList as AIProvider[] }));
              const models: { id: string; name: string; badges?: string[]; detail?: string }[] = [];
              let hasConfiguredKey = false;
              let defaultModelId = "";

              for (const p of providersList as AIProvider[]) {
                if ((p as any).key || (p as any).source === "env") {
                  hasConfiguredKey = true;
                }
                if (p.models) {
                  const defaultForProvider = defaults[p.id];
                  for (const [modelId, model] of Object.entries(p.models)) {
                    const typedModel = model as AIModel;
                    const isDefault = Boolean(defaultForProvider && modelId === defaultForProvider);
                    const optionId = `${p.id}:${modelId}`;
                    models.push({
                      id: optionId,
                      name: typedModel.name || modelId,
                      badges: modelBadges(typedModel, isDefault),
                      detail: modelDetail(typedModel),
                    });
                    if (isDefault) {
                      defaultModelId = optionId;
                    }
                  }
                }
              }

              setModelOptionsByBackend((prev) => ({ ...prev, [backend]: models }));
              setSelectedModelByBackend((prev) => ({
                ...prev,
                [backend]: defaultModelId || (pocketServer ? "" : models[0]?.id ?? ""),
              }));
              setNeedsApiKeyByBackend((prev) => ({
                ...prev,
                [backend]: !hasConfiguredKey && models.length === 0,
              }));
            }
          } catch {
            setProvidersByBackend((prev) => ({ ...prev, [backend]: [] }));
            setModelOptionsByBackend((prev) => ({ ...prev, [backend]: [] }));
            setSelectedModelByBackend((prev) => ({ ...prev, [backend]: "" }));
            setNeedsApiKeyByBackend((prev) => ({ ...prev, [backend]: false }));
          }
        }));

        // Fetch existing sessions from all backends. A host switch can queue a
        // target thread; open it after the full session list has been merged.
        try {
          const sessions = await ai.listSessions();
          if (Array.isArray(sessions) && sessions.length > 0) {
            const sessionTabs = mergeSessionTabs([], sessions as AISession[]);
            setSessionTabs(sessionTabs);
            const pendingSessionId = consumePendingPocketSession(activeConnectionId);
            const latestTab = pendingSessionId
              ? sessionTabs.find(tab => tab.sessionId === pendingSessionId)
              : sessionTabs[sessionTabs.length - 1];
            if (!latestTab) {
              if (pendingSessionId) {
                setErrorMessages(prev => ({
                  ...prev,
                  [pendingSessionId]: [...(prev[pendingSessionId] || []), t('aiPanel.sessionNotFound')],
                }));
              }
              return;
            }
            setActiveTabId(latestTab.id);
            if (pocketServer && latestTab.sessionId) selectPocketWorkspace(latestTab.sessionId);

            try {
              setLoadingSessionId(latestTab.sessionId!);
              const msgs = await ai.getMessages(latestTab.sessionId!, latestTab.backend);
              if (Array.isArray(msgs)) {
                logLoadedChatState("init-latest-session", latestTab.sessionId!, latestTab.backend, msgs as AIMessage[]);
                setMessagesMap((prev) => ({ ...prev, [latestTab.sessionId!]: msgs as AIMessage[] }));
              }
            } catch {
              // ok
            } finally {
              setLoadingSessionId((prev) => (prev === latestTab.sessionId ? null : prev));
            }
          }
          const missingSessionId = consumePendingPocketSession(activeConnectionId);
          if (missingSessionId) {
            setErrorMessages(prev => ({
              ...prev,
              [missingSessionId]: [...(prev[missingSessionId] || []), t('aiPanel.sessionNotFound')],
            }));
          }
        } catch {
          const pendingSessionId = consumePendingPocketSession(activeConnectionId);
          if (pendingSessionId) {
            setErrorMessages(prev => ({
              ...prev,
              [pendingSessionId]: [...(prev[pendingSessionId] || []), t('aiPanel.anErrorOccurred')],
            }));
          }
        } finally {
          setIsInitialSessionsLoading(false);
        }
      } catch (err) {
        console.error("AI init error:", err);
        setIsInitialSessionsLoading(false);
      }
    };

    init();
  }, [status, isInitialized, ai, activeConnectionId, pocketServer, selectPocketWorkspace]);

  // Reset on disconnect
  useEffect(() => {
    if (status === "disconnected" || sessionState === "ended" || sessionState === "expired") {
      setIsInitialized(false);
      setIsInitialSessionsLoading(false);
      setLoadingSessionId(null);
    }
  }, [status, sessionState]);

  const refreshSessionMessagesNow = useCallback(async (sessionId: string, backend: AiBackend, force: boolean, background: boolean) => {
    const version = (messageSyncVersionRef.current[sessionId] ?? 0) + 1;
    messageSyncVersionRef.current[sessionId] = version;
    try {
      const beforeMessages = messagesMapRef.current[sessionId] || [];
      logger.info("ai-panel", "refresh session messages requested", {
        sessionId,
        backend,
        force,
        beforeMessageCount: beforeMessages.length,
        beforePartCount: beforeMessages.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
        beforeRoles: beforeMessages.map((message) => message.role),
      });
      if (!background) setLoadingSessionId(sessionId);
      const { messages: incoming, pocketThread } = await ai.getMessageSnapshot(sessionId, backend);
      if (!Array.isArray(incoming) || messageSyncVersionRef.current[sessionId] !== version) return;
      if (pocketThread) {
        const latestTurn = pocketThread.latestTurn;
        const activeTurnId = latestTurn?.status === "inProgress" ? latestTurn.id : undefined;
        const observed = observedPocketTurns.current.get(sessionId) ?? new Set<string>();
        for (const message of incoming) {
          const stoppedTurnId = message.metadata?.pocketStoppedTurnId;
          if (typeof stoppedTurnId === "string" && observed.delete(stoppedTurnId) && settings.agentNotificationsEnabled) {
            void notifyAgentEvent({
              key: stoppedTurnId, sessionId, event: "stopped",
              title: i18n.t('aiPanel.activityStopped'), body: pocketThread.name || pocketThread.preview || sessionId,
              soundEnabled: settings.agentNotificationSoundEnabled,
            }).catch(() => {});
          }
        }
        // A newer turn header can become visible before the earlier turn's
        // final state is readable. Keep recently observed IDs until reconciled.
        if (activeTurnId) observed.add(activeTurnId);
        if (latestTurn && latestTurn.status !== "inProgress") observed.delete(latestTurn.id);
        if (observed.size > 16) observed.delete(observed.values().next().value!);
        if (observed.size) observedPocketTurns.current.set(sessionId, observed);
        else observedPocketTurns.current.delete(sessionId);
        setPocketActiveTurns(prev => {
          if (prev[sessionId] === activeTurnId) return prev;
          const next = { ...prev };
          if (activeTurnId) next[sessionId] = activeTurnId;
          else delete next[sessionId];
          return next;
        });
        const state = pocketSessionStatus(pocketThread);
        setSessionStatus(sessionId, state, true);
        setStreamingBySession(prev => {
          if (state === "running") return prev[sessionId] ? prev : { ...prev, [sessionId]: true };
          if (!prev[sessionId]) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
      }
      logger.info("ai-panel", "refresh session messages fetched", {
        sessionId,
        backend,
        force,
        fetchedMessageCount: incoming.length,
        fetchedPartCount: incoming.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
        fetchedRoles: incoming.map((message) => message.role),
        fetchedPartTypes: incoming.flatMap((message) => (message.parts || []).map((part) => part.type)),
      });
      logLoadedChatState("refresh-fetch", sessionId, backend, incoming);
      setMessagesMap((prev) => {
        if (messageSyncVersionRef.current[sessionId] !== version) return prev;
        const next = backend === "codex" && !pocketServer
          ? incoming.map((msg) => {
              const existingMsg = (prev[sessionId] || []).find((m) => m.id === msg.id);
              if (!existingMsg) return msg;
              return {
                ...msg,
                parts: mergeMessagePartsPreservingRichState(existingMsg.parts || [], msg.parts || []),
              };
            })
          : incoming;
        const unchanged = pocketServer
          ? JSON.stringify(prev[sessionId]) === JSON.stringify(next)
          : sameMessagesShape(prev[sessionId], next);
        if (!force && unchanged) {
          logger.info("ai-panel", "refresh session messages skipped", {
            sessionId,
            backend,
            force,
            reason: "same_shape",
          });
          return prev;
        }
        logger.info("ai-panel", "refresh session messages applying", {
          sessionId,
          backend,
          force,
          appliedMessageCount: next.length,
          appliedPartCount: next.reduce((sum, message) => sum + (message.parts?.length || 0), 0),
          appliedRoles: next.map((message) => message.role),
          appliedPartTypes: next.flatMap((message) => (message.parts || []).map((part) => part.type)),
          previousMessageCount: (prev[sessionId] || []).length,
          previousPartCount: (prev[sessionId] || []).reduce((sum, message) => sum + (message.parts?.length || 0), 0),
        });
        logLoadedChatState("refresh-apply", sessionId, backend, next);
        return { ...prev, [sessionId]: next };
      });
      generalRefreshFailuresRef.current[sessionId] = 0;
    } catch (error) {
      generalRefreshFailuresRef.current[sessionId] = Math.min(
        (generalRefreshFailuresRef.current[sessionId] ?? 0) + 1,
        4,
      );
      logger.warn("ai-panel", "session message refresh failed", {
        sessionId,
        backend,
        error: error instanceof Error ? error.message : String(error),
      });
      if (!pocketServer && settings.agentNotificationsEnabled) {
        const message = error instanceof Error ? error.message : String(error);
        void notifyAgentEvent({
          key: `network:${message}`,
          sessionId,
          event: "network",
          title: i18n.t('aiPanel.activityNetworkError'),
          body: message,
          soundEnabled: settings.agentNotificationSoundEnabled,
        }).catch(() => {});
      }
    }
  }, [ai, pocketServer, setSessionStatus, settings.agentNotificationSoundEnabled, settings.agentNotificationsEnabled]);

  const refreshSessionStatus = useCallback(async (sessionId: string, backend: AiBackend) => {
    try {
      const statuses = await ai.getStatuses(backend);
      if (messageSyncVersionRef.current[sessionId] == null) return;
      if (Object.prototype.hasOwnProperty.call(statuses, sessionId)) {
          const running = isAiStatusRunning(statuses[sessionId]);
          setStreamingBySession((prev) => {
            if (running) return prev[sessionId] ? prev : { ...prev, [sessionId]: true };
            if (!prev[sessionId]) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
          if (running) {
            setSessionStatus(sessionId, "running");
            setSessionActivityLabels((prev) => ({ ...prev, [sessionId]: prev[sessionId] || "Thinking..." }));
          } else if (!stoppingSessionIdsRef.current.has(sessionId)) {
            setSessionStatus(sessionId, "completed");
            setStoppingBySession((prev) => {
              if (!prev[sessionId]) return prev;
              const next = { ...prev };
              delete next[sessionId];
              return next;
            });
          }
      }
    } catch {
      // Older CLIs may not expose status snapshots yet.
    }
  }, [ai, setSessionStatus]);

  const refreshSessionMessages = useCallback((sessionId: string, backend: AiBackend, force = false, background = false) => {
    const key = `${backend}:${sessionId}`;
    const active = messageRefreshInFlightRef.current.get(key);
    let foregroundRequested = !background;
    if (!background) setLoadingSessionId(sessionId);
    if (active) {
      const queued = queuedMessageRefreshRef.current.get(key);
      queuedMessageRefreshRef.current.set(key, {
        force: force || queued?.force || false,
        // A foreground request must win over any refresh already queued by a
        // background poll. Otherwise its loading indicator has no finalizer.
        background: background && queued?.background !== false,
      });
      return active;
    }

    const run = (async () => {
      let first = true;
      while (first || queuedMessageRefreshRef.current.has(key)) {
        const options = first
          ? { force, background }
          : queuedMessageRefreshRef.current.get(key) ?? { force: false, background: true };
        if (!options.background) foregroundRequested = true;
        queuedMessageRefreshRef.current.delete(key);
        first = false;
        const messages = refreshSessionMessagesNow(sessionId, backend, options.force, options.background);
        if (pocketServer) {
          await messages;
        } else {
          await Promise.allSettled([messages, refreshSessionStatus(sessionId, backend)]);
        }
      }
    })().finally(() => {
      if (messageRefreshInFlightRef.current.get(key) === run) {
        messageRefreshInFlightRef.current.delete(key);
        queuedMessageRefreshRef.current.delete(key);
        if (foregroundRequested) setLoadingSessionId((prev) => (prev === sessionId ? null : prev));
      }
    });
    messageRefreshInFlightRef.current.set(key, run);
    return run;
  }, [pocketServer, refreshSessionMessagesNow, refreshSessionStatus]);

  const notifyHistoryState = useCallback((sessionId: string, messages: AIMessage[]) => {
    if (!settings.agentNotificationsEnabled || !pocketServer) return;
    const title = tabs.find(tab => tab.sessionId === sessionId)?.title || sessionId;
    for (const activity of messages.flatMap(message => message.parts || []).filter(part => part.type === "activity")) {
      const kind = String(activity.activityKind || "").toLowerCase();
      if (kind !== "retry" && kind !== "waitingapproval" && kind !== "turnfailed") continue;
      if (kind === "turnfailed" && activity.currentFailure !== true) continue;
      const key = String(activity.id || `${kind}:${activity.text || ""}`);
      const event = kind === "retry" ? "retry" : kind === "waitingapproval" ? "blocked" : "error";
      void notifyAgentEvent({
        key,
        sessionId,
        event,
        title: deriveActivityLabelFromPart(activity) || kind,
        body: typeof activity.text === "string" && activity.text.trim() ? activity.text : title,
        soundEnabled: settings.agentNotificationSoundEnabled,
      }).catch(() => {});
    }
  }, [pocketServer, settings.agentNotificationSoundEnabled, settings.agentNotificationsEnabled, tabs]);

  useEffect(() => {
    if (!activeSessionId) return;
    notifyHistoryState(activeSessionId, messagesMap[activeSessionId] || []);
  }, [activeSessionId, messagesMap, notifyHistoryState]);

  useEffect(() => {
    if (status !== "connected" || !isInitialized || !isActive || drawerStatus !== "open") return;

    let cancelled = false;
    const refreshSessions = async () => {
      try {
        const sessions = await ai.listSessions();
        if (cancelled || !Array.isArray(sessions)) return;
        setSessionTabs((prev) => {
          const nextTabs = reconcileSessionTabs(prev, sessions as AISession[]);
          setActiveTabId((prevActive) => {
            if (!prevActive) return prevActive;
            return nextTabs.some((t) => t.id === prevActive) || draftTabs.some((t) => t.id === prevActive)
              ? prevActive
              : (nextTabs[nextTabs.length - 1]?.id ?? null);
          });
          return nextTabs;
        });
      } catch {
        // best effort refresh
      }
    };

    void refreshSessions();
    return () => {
      cancelled = true;
    };
  }, [status, isInitialized, isActive, drawerStatus, ai, draftTabs]);

  useEffect(() => {
    if (!isDrawerOpen) return;
    // Keep sidebar as the active keyboard target while drawer is visible.
    inputRef.current?.blur();
  }, [isDrawerOpen]);

  useEffect(() => {
    if (status !== "connected" || !isInitialized || !isActive || activeBackend !== "opencode" || !activeSessionId) return;
    void refreshSessionMessages(activeSessionId, activeBackend, false);
  }, [status, isInitialized, isActive, activeBackend, activeSessionId, refreshSessionMessages]);

  useEffect(() => {
    if (status !== "connected" || !isInitialized || !isActive) return;

    let cancelled = false;
    const refreshOpenCodeActiveSession = async () => {
      if (cancelled || isActiveSessionStreaming || activeBackend !== "opencode" || !activeSessionId) {
        return;
      }
      await refreshSessionMessages(activeSessionId, activeBackend, false);
    };

    const interval = setInterval(refreshOpenCodeActiveSession, 12000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [status, isInitialized, isActive, isActiveSessionStreaming, activeBackend, activeSessionId, refreshSessionMessages]);

  useEffect(() => {
    if (activeBackend !== "codex" || pocketServer || status !== "connected" || !isActive || !activeSessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (cancelled) return;
      const failures = generalRefreshFailuresRef.current[activeSessionId] ?? 0;
      const delay = failures > 0
        ? Math.min(8000, 2000 * 2 ** (failures - 1))
        : streamingBySessionRef.current[activeSessionId] ? 1300 : 2500;
      timer = setTimeout(refresh, delay);
      if (AppState.currentState === "active") {
        await refreshSessionMessagesRef.current(activeSessionId, "codex", false, true);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeBackend, pocketServer, status, isActive, activeSessionId]);

  useEffect(() => {
    if (!pocketServer || status !== "connected" || !activeSessionId) return;
    let cancelled = false;
    let refreshing = false;
    let appState = AppState.currentState;
    let refreshOnResume = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (cancelled || refreshing || appState !== "active") return;
      refreshing = true;
      try {
        await refreshSessionMessagesRef.current(activeSessionId, "codex", false, true);
      } finally {
        refreshing = false;
        if (cancelled || appState !== "active") return;
        const failures = generalRefreshFailuresRef.current[activeSessionId] ?? 0;
        const delay = refreshOnResume ? 0 : failures > 0
          ? Math.min(8000, 2000 * 2 ** (failures - 1))
          : streamingBySessionRef.current[activeSessionId] ? 1300 : 2500;
        refreshOnResume = false;
        timer = setTimeout(refresh, delay);
      }
    };
    const subscription = AppState.addEventListener("change", nextState => {
      appState = nextState;
      clearTimeout(timer);
      if (nextState === "active") {
        if (refreshing) refreshOnResume = true;
        else void refresh();
      }
    });
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [pocketServer, status, activeSessionId]);

  useEffect(() => {
    const wasOpen = previousDrawerStatusRef.current === "open";
    previousDrawerStatusRef.current = drawerStatus;
    if (wasOpen && drawerStatus !== "open" && pocketServer && isActive && activeSessionId) {
      void refreshSessionMessagesRef.current(activeSessionId, "codex", false, true);
    }
  }, [drawerStatus, pocketServer, isActive, activeSessionId]);


  useEffect(() => {
    const loadDetailedViewPreference = async () => {
      try {
        const stored = await AsyncStorage.getItem(AI_DETAILED_VIEW_STORAGE_KEY);
        if (stored != null) {
          setShowDetailedView(stored === "true");
        }
      } catch {
        // Keep default value on storage read errors.
      }
    };
    loadDetailedViewPreference();
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(AI_DETAILED_VIEW_STORAGE_KEY, showDetailedView ? "true" : "false").catch(() => {
      // Ignore persistence failures.
    });
  }, [showDetailedView]);

  // Scroll to bottom on new messages
  const activeMessageBucketId = useMemo(() => {
    if (activeSessionId) return activeSessionId;
    const tab = tabs.find((t) => t.id === activeTabId);
    if (tab && !tab.sessionId) return tab.id;
    return null;
  }, [activeSessionId, tabs, activeTabId]);
  const historyMessages = activeMessageBucketId ? messagesMap[activeMessageBucketId] : undefined;
  const historySubmissionIds = useMemo(() => new Set(
    historyMessages?.map(message => message.metadata?.clientSubmissionId).filter(Boolean),
  ), [historyMessages]);
  const currentMessages = useMemo(() => [
    ...(historyMessages || []),
    ...localPromptAttempts
      .filter(({ bucketId, message }) => bucketId === activeMessageBucketId
        && !historySubmissionIds.has(message.metadata?.clientSubmissionId))
      .map(({ message }) => message),
  ], [activeMessageBucketId, historyMessages, historySubmissionIds, localPromptAttempts]);

  const clearSubmittedDraft = useCallback(({ draftKey: key, draftText, attachments, taggedFiles: submittedTags, skills }:
    Omit<LocalPromptAttempt, "message" | "bucketId">
  ) => {
    changeDraft(key, draft => ({
      text: draft.text === draftText ? "" : draft.text,
      attachments: draft.attachments.filter(file => !attachments.includes(file)),
      taggedFiles: draft.taggedFiles === submittedTags ? [] : draft.taggedFiles,
      skills: draft.skills === skills && draft.text === draftText ? [] : draft.skills,
    }));
  }, [changeDraft]);

  useEffect(() => {
    const confirmed = localPromptAttempts.filter(attempt => attempt.bucketId === activeMessageBucketId
      && historySubmissionIds.has(attempt.message.metadata?.clientSubmissionId));
    if (!confirmed.length) return;
    for (const attempt of confirmed) {
      if (attempt.message.metadata?.localStatus !== "sent") clearSubmittedDraft(attempt);
    }
    const confirmedIds = new Set(confirmed.map(attempt => attempt.message.id));
    setLocalPromptAttempts(previous => previous.filter(({ message }) => !confirmedIds.has(message.id)));
  }, [activeMessageBucketId, clearSubmittedDraft, historySubmissionIds, localPromptAttempts]);

  const { getPromptSubmission, listCodexSkills } = ai;
  const skillMention = activeBackend === "codex" && composerFocused
    ? /(?:^|\s)[$＄]([\w:.-]*)$/.exec(inputText) : null;
  const showSkillMenu = activeBackend === "codex" && (skillsOpen || skillMention !== null);
  useEffect(() => {
    if (!showSkillMenu) return;
    let cancelled = false;
    setSkillCatalog({ rows: [], notice: t("aiPanel.codexLoadingSkills") });
    void listCodexSkills(activeSessionId ?? undefined).then(rows => {
      if (!cancelled) setSkillCatalog({ rows, notice: rows.length ? undefined : t("aiPanel.codexNoSkills") });
    }).catch(error => {
      if (!cancelled) setSkillCatalog({ rows: [], notice: error instanceof Error ? error.message : String(error) });
    });
    return () => { cancelled = true; };
  }, [activeSessionId, listCodexSkills, showSkillMenu, t]);
  useEffect(() => { setSkillsOpen(false); }, [draftKey]);
  useEffect(() => {
    const submissionId = unconfirmedPrompt?.message.metadata?.clientSubmissionId;
    if (!unconfirmedPrompt || typeof submissionId !== "string" || !pocketServer || status !== "connected") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const result = await getPromptSubmission(unconfirmedPrompt.bucketId, submissionId).catch(() => null);
      if (cancelled) return;
      if (result?.state !== "accepted" && result?.state !== "failed") {
        timer = setTimeout(check, 3000);
        return;
      }
      const accepted = result.state === "accepted";
      if (accepted) clearSubmittedDraft(unconfirmedPrompt);
      setLocalPromptAttempts(previous => previous.map(attempt => attempt !== unconfirmedPrompt ? attempt : {
        ...attempt,
        message: {
          ...attempt.message,
          metadata: { ...attempt.message.metadata, localStatus: accepted ? "sent" : "failed", sendError: result.message },
        },
      }));
      if (accepted) void refreshSessionMessagesRef.current(unconfirmedPrompt.bucketId, "codex", false, true);
    };
    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [clearSubmittedDraft, getPromptSubmission, pocketServer, status, unconfirmedPrompt]);
  const renderedMessages = useMemo(
    () => {
      if (activeBackend !== "opencode") return currentMessages;
      const merged = mergeAssistantActivityMessages(currentMessages);
      logMergedChatState("render-list", activeBackend, currentMessages, merged);
      return merged;
    },
    [activeBackend, currentMessages],
  );
  useEffect(() => setMessageSelection(null), [activeConnectionId, activeMessageBucketId]);

  const selectedMessages = useMemo(() => {
    if (!messageSelection?.start) return [];
    const start = renderedMessages.findIndex(message => matchesMessageAnchor(message, messageSelection.start!));
    const end = messageSelection.end
      ? renderedMessages.findIndex(message => matchesMessageAnchor(message, messageSelection.end!))
      : start;
    if (start < 0 && end < 0) return [];
    if (start < 0 || end < 0) return [renderedMessages[Math.max(start, end)]];
    return renderedMessages.slice(Math.min(start, end), Math.max(start, end) + 1);
  }, [messageSelection, renderedMessages]);
  const selectedMessageIds = useMemo(() => new Set(selectedMessages.map(message => message.id)), [selectedMessages]);
  const canCopySelection = selectedMessages.some(message => Boolean(messageText(message)));
  const selectMessage = useCallback((message: AIMessage) => {
    const partId = message.parts?.[0]?.id;
    const anchor = { messageId: message.id, partId: typeof partId === "string" ? partId : undefined };
    setMessageSelection(previous => {
      if (!previous) return previous;
      if (!previous.start || previous.end) return { start: anchor };
      if (matchesMessageAnchor(message, previous.start)) return {};
      return { ...previous, end: anchor };
    });
  }, []);
  const copyMessageSelection = async () => {
    const text = selectedMessages.map(messageText).filter(Boolean).join("\n\n");
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      setMessageSelection(null);
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : String(error));
    }
  };
  const currentErrors = activeMessageBucketId ? errorMessages[activeMessageBucketId] || [] : [];
  const selectedModelNameFull = modelOptions.find(model => model.id === effectiveModel)?.name
    || (pocketServer && parseModelOptionId(effectiveModel)?.modelID)
    || t(pocketServer || activeBackend !== "codex" ? "aiPanel.modelSelect" : "aiPanel.modelAuto");
  const selectedModelName = isChatSkin ? selectedModelNameFull : truncateButtonLabel(selectedModelNameFull);
  const selectedReasoningLabel = reasoningOptions.find(option => option.id === selectedReasoning)?.label;
  const combinedConfigLabel = selectedModelName;
  useEffect(() => {
    isNearBottomRef.current = true;
    keepBottomOnResizeRef.current = true;
    pendingHistoryOffsetRef.current = null;
    clearScheduledScroll();
    setShowScrollToBottom(false);
  }, [activeMessageBucketId, clearScheduledScroll]);

  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;

    if (!settings.brainrotAiChatIntegration) {
      prevStreamingRef.current = isAnySessionStreaming;
      return;
    }

    if (!wasStreaming && isAnySessionStreaming) {
      innerApi.showBrainrot();
    } else if (wasStreaming && !isAnySessionStreaming) {
      innerApi.showAIChat();
    }

    prevStreamingRef.current = isAnySessionStreaming;
  }, [isAnySessionStreaming, settings.brainrotAiChatIntegration]);

  const inputWrapperAnimatedStyle = useAnimatedStyle(() => ({
    minHeight: inputHeightSV.value,
  }));
  const voiceLayerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: voiceLayerOpacitySV.value,
  }));
  const rootAnimatedStyle = useAnimatedStyle(() => ({
    marginBottom: isDrawerOpen ? 0 : Math.max(0, -keyboardHeightSV.value - bottomBarHeight),
  }));

  const dismissKeyboard = useCallback(() => Keyboard.dismiss(), []);

  const swipeDownGesture = Gesture.Pan()
    .activeOffsetY(10)
    .onEnd((e) => {
      if (e.translationY > 20 && e.velocityY > 0) {
        runOnJS(dismissKeyboard)();
      }
    });

  // Tab management
  const getTabWidth = useCallback(() => 120, []);
  const markSessionAsUserActive = useCallback((sessionId: string, backend: AiBackend) => {
    const now = Date.now();
    setSessionTabs((prev) => prev.map((tab) => (
      tab.sessionId === sessionId && tab.backend === backend
        ? { ...tab, updatedAt: now }
        : tab
    )));
  }, []);

  const createNewTab = () => {
    if (pocketServer) {
      if (activeConnectionId && status === "connected") setFolderPickerConnection(activeConnectionId);
    }
    else setBackendPickerVisible(true);
  };

  const chooseDraftDirectory = (cwd?: string) => {
    if (!pocketServer || !drafts || submittingPromptRef.current || folderPickerConnection !== activeConnectionId) return;
    const newDraftKey = JSON.stringify([draftScope, "codex", "new"]);
    changeDraft(newDraftKey, draft => draft.cwd === cwd ? draft : { ...draft, cwd });
    setFolderPickerConnection(null);
    void createNewTabWithBackend("codex");
  };

  const createNewTabWithBackend = async (backend: "opencode" | "codex") => {
    const previousActiveTabId = activeTabId;
    const existingDraft = draftTabs.find(tab => tab.backend === backend);
    if (existingDraft) {
      setBackendPickerVisible(false);
      setActiveTabId(existingDraft.id);
      return;
    }
    const draftTabId = `draft-${backend}-${Date.now().toString(36)}`;
    const draftTab: AITab = {
      id: draftTabId,
      title: formatBackendSessionTitle(backend),
      backend,
      updatedAt: Date.now(),
    };

    setBackendPickerVisible(false);
    setPendingBackend(null);
    setDraftTabs((prev) => [...prev, draftTab]);
    setMessagesMap((prev) => ({ ...prev, [draftTabId]: prev[draftTabId] || [] }));
    setActiveTabId(draftTabId);

    try {
      const availableBackends = await ai.getBackends();
      if (!availableBackends.includes(backend)) {
        setDraftTabs((prev) => prev.filter((tab) => tab.id !== draftTabId));
        setMessagesMap((prev) => {
          const next = { ...prev };
          delete next[draftTabId];
          return next;
        });
        setActiveTabId((prev) => (prev === draftTabId ? previousActiveTabId : prev));
        showBackendMissingInstallAlert(backend);
        return;
      }
    } catch {
      // If backend discovery fails, we still allow the flow and handle errors on session creation.
    }
  };

  const deleteTab = useCallback((tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);

    // Optimistic update — remove immediately
    setSessionTabs((prev) => prev.filter((t) => t.id !== tabId));
    setDraftTabs((prev) => prev.filter((t) => t.id !== tabId));
    if (tab?.sessionId) {
      setMessagesMap((prev) => {
        const next = { ...prev };
        delete next[tab.sessionId];
        return next;
      });
      setErrorMessages((prev) => {
        const next = { ...prev };
        delete next[tab.sessionId];
        return next;
      });
    }
    const newTabs = tabs.filter((t) => t.id !== tabId);
    if (activeTabId === tabId && newTabs.length > 0) {
      const index = tabs.findIndex((t) => t.id === tabId);
      const newActiveTab = newTabs[Math.max(0, index - 1)];
      setActiveTabId(newActiveTab.id);
    } else if (newTabs.length === 0) {
      setActiveTabId(null);
    }

    // Fire-and-forget delete — rollback on failure
    if (tab?.sessionId) {
      void (async () => {
        try {
          const deleted = await ai.deleteSession(tab.sessionId, tab.backend);
          if (!deleted) {
            setSessionTabs((prev) => [...prev, tab]);
            Alert.alert(t('aiPanel.unableDelete'), "The session could not be deleted.");
          }
        } catch (err) {
          setSessionTabs((prev) => [...prev, tab]);
          const message = err instanceof Error ? err.message : "The session could not be deleted.";
          Alert.alert(t('aiPanel.unableDelete'), message);
        }
      })();
    }
  }, [tabs, activeTabId, ai]);

  const closeTab = useCallback((tabId: string) => {
    Alert.alert(
      t('aiPanel.deleteSessionTitle'),
      t('aiPanel.deleteSessionDesc'),
      [
        { text: t('common.cancel'), style: "cancel" },
        {
          text: t('common.delete'),
          style: "destructive",
          onPress: () => deleteTab(tabId),
        },
      ],
    );
  }, [deleteTab]);

  const renameTab = (tabId: string, nextTitle: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab?.sessionId) return;
    const trimmed = nextTitle.trim();
    if (!trimmed) return;

    const previousTitle = tab.title;
    setSessionTabs((prev) => prev.map((t) => (
      t.id === tabId ? { ...t, title: trimmed } : t
    )));

    void (async () => {
      try {
        const renamed = await ai.renameSession(tab.sessionId!, trimmed, tab.backend);
        const finalTitle = (renamed.title || "").trim() || trimmed;
        setSessionTabs((prev) => prev.map((t) => (
          t.id === tabId ? { ...t, title: finalTitle } : t
        )));
      } catch (err) {
        setSessionTabs((prev) => prev.map((t) => (
          t.id === tabId ? { ...t, title: previousTitle } : t
        )));
        const message = err instanceof Error ? err.message : t('aiPanel.failedRenameSession');
        Alert.alert(t('aiPanel.renameFailed'), message);
      }
    })();
  };

  const handleTabPress = useCallback((tabId: string) => {
    setPendingBackend(null);
    setActiveTabId(tabId);
    const tab = tabs.find((t) => t.id === tabId);
    const sessionId = tab?.sessionId;
    if (!sessionId) return;
    if (messagesMap[sessionId] !== undefined) return;

    // A tab switch is local. Only the first visit to a session without a
    // history snapshot needs a request; active-session polling owns updates
    // after that. Own the loading state here so a queued background refresh
    // cannot leave this session stuck on the skeleton.
    setLoadingSessionId(sessionId);
    generalRefreshFailuresRef.current[sessionId] = 0;
    void refreshSessionMessagesRef.current(sessionId, tab.backend, false, true)
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err ?? "");
        if (!/session not found/i.test(message) && !/NotFoundError/i.test(message)) return;
        setSessionTabs((prev) => prev.filter((t) => !(t.sessionId === sessionId && t.backend === tab.backend)));
        setMessagesMap((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setErrorMessages((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
      })
      .finally(() => {
        setLoadingSessionId((prev) => (prev === sessionId ? null : prev));
      });
  }, [tabs, messagesMap]);

  const clearReconnectTransientAiState = useCallback((sessionId?: string, preserveStatusState = false) => {
    setWorkspaceFilesLoading(false);
    setIsVoiceBusy(false);
    setPendingPermission(null);
    setPendingQuestion(null);
    if (preserveStatusState) return;
    if (!sessionId) {
      streamingBySessionRef.current = {};
      setStreamingBySession({});
      setStoppingBySession({});
      setSessionActivityLabels({});
      return;
    }
    if (streamingBySessionRef.current[sessionId]) {
      const nextStreamingRef = { ...streamingBySessionRef.current };
      delete nextStreamingRef[sessionId];
      streamingBySessionRef.current = nextStreamingRef;
    }
    setStreamingBySession((prev) => {
      if (!prev[sessionId]) return prev;
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
    setStoppingBySession((prev) => {
      if (!prev[sessionId]) return prev;
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
    setSessionActivityLabels((prev) => {
      if (!prev[sessionId]) return prev;
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  }, []);

  const reconnectRefreshSession = useCallback(async (tabId: string) => {
    setIsInitialSessionsLoading(false);
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab?.sessionId) {
      clearReconnectTransientAiState();
      setLoadingSessionId(null);
      return;
    }
    clearReconnectTransientAiState(tab.sessionId, !!pocketServer);
    try {
      await refreshSessionMessages(tab.sessionId, tab.backend, true);
    } finally {
      clearReconnectTransientAiState(tab.sessionId, true);
      setLoadingSessionId((current) => (current === tab.sessionId ? null : current));
    }
  }, [clearReconnectTransientAiState, pocketServer, refreshSessionMessages, tabs]);

  const reconnectRefreshAll = useCallback(async () => {
    setIsInitialSessionsLoading(false);
    clearReconnectTransientAiState(undefined, true);
    try {
      const sessions = await ai.listSessions();
      if (Array.isArray(sessions)) {
        setSessionTabs((prev) => {
          const nextTabs = reconcileSessionTabs(prev, sessions as AISession[]);
          setActiveTabId((prevActive) => {
            if (!prevActive) return prevActive;
            return nextTabs.some((tab) => tab.id === prevActive) || draftTabs.some((tab) => tab.id === prevActive)
              ? prevActive
              : (nextTabs[nextTabs.length - 1]?.id ?? null);
          });
          return nextTabs;
        });
      }
    } finally {
      setIsInitialSessionsLoading(false);
      setLoadingSessionId(null);
      clearReconnectTransientAiState(undefined, true);
    }
  }, [ai, clearReconnectTransientAiState, draftTabs]);

  useEffect(() => {
    refreshSessionMessagesRef.current = refreshSessionMessages;
  }, [refreshSessionMessages]);

  // Get selected model ref
  const getModelRef = useCallback((): ModelRef | undefined => {
    return parseModelOptionId(selectedModel);
  }, [selectedModel]);

  const getCodexPromptOptions = useCallback((): CodexPromptOptions | undefined => {
    if (activeBackend === "opencode") {
      const supported = reasoningOptions.map((option) => option.id);
      return supported.includes(codexReasoningEffort)
        ? { reasoningEffort: codexReasoningEffort }
        : undefined;
    }
    if (activeBackend !== "codex") return undefined;
    if (pocketServer) return {
      reasoningEffort: pocketOptions?.reasoningEffort,
      permissionMode: selectedPermission,
      mode: pocketOptions?.mode,
    };
    return {
      reasoningEffort: codexReasoningEffort,
      speed: codexSpeed,
      permissionMode: codexPermissionMode,
      mode: pocketOptions?.mode,
    };
  }, [activeBackend, codexPermissionMode, codexReasoningEffort, codexSpeed, reasoningOptions, pocketServer, selectedPermission, pocketOptions?.reasoningEffort, pocketOptions?.mode]);

  const updatePocketOptions = (next: Partial<CodexPromptOptions & { model: string }>) => {
    setPocketTurnOptions(prev => ({ ...prev, [pocketOptionsKey]: { ...prev[pocketOptionsKey], ...next } }));
  };

  const selectPermission = (permissionMode: NonNullable<CodexPromptOptions["permissionMode"]>) => {
    if (!pocketServer) {
      setCodexPermissionMode(permissionMode);
      return;
    }
    if (permissionMode !== "full-access") {
      updatePocketOptions({ permissionMode });
      return;
    }
    Alert.alert(t('aiPanel.permissionFullAccess'), t('aiPanel.pocketFullAccessConfirm'), [
      { text: t('common.cancel'), style: "cancel" },
      { text: t('aiPanel.pocketApply'), onPress: () => updatePocketOptions({ permissionMode }) },
    ]);
  };

  // Permission reply
  const handlePermissionReply = async (response: PermissionResponse) => {
    if (!pendingPermission || !activeSessionId) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    try {
      await ai.replyPermission(activeSessionId, pendingPermission.id, response, activeTab?.backend ?? "opencode");
    } catch (err) {
      console.error("Permission reply error:", err);
    }
    setPendingPermission(null);
  };

  const handleQuestionReply = async (answers: string[][]) => {
    if (!pendingQuestion || !activeSessionId) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    try {
      await ai.replyQuestion(activeSessionId, pendingQuestion.id, answers, activeTab?.backend ?? "opencode");
    } catch (err) {
      console.error("Question reply error:", err);
    }
    setPendingQuestion(null);
  };

  const handleQuestionReject = async () => {
    if (!pendingQuestion || !activeSessionId) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    try {
      await ai.rejectQuestion(activeSessionId, pendingQuestion.id, activeTab?.backend ?? "opencode");
    } catch (err) {
      console.error("Question reject error:", err);
    }
    setPendingQuestion(null);
  };

  const updateEqualizer = useCallback((metering?: number) => {
    const normalized = typeof metering === "number"
      ? Math.max(0, Math.min(1, (metering + 40) / 40))
      : VOICE_WAVE_IDLE_LEVEL;
    // Apply noise gate — suppress low-level background noise
    const gated = normalized < 0.25 ? 0 : normalized;
    latestVoiceLevelRef.current = Math.max(
      VOICE_WAVE_IDLE_LEVEL,
      Math.min(1, gated * (0.9 + Math.random() * 0.2))
    );
  }, []);

  const resetEqualizer = useCallback(() => {
    latestVoiceLevelRef.current = VOICE_WAVE_IDLE_LEVEL;
    setVoiceWave(Array.from({ length: VOICE_WAVE_BAR_COUNT }, () => VOICE_WAVE_IDLE_LEVEL));
  }, []);

  const stopRecording = useCallback(async (): Promise<string | null> => {
    const recording = recordingRef.current;
    if (!recording) return null;
    recordingRef.current = null;
    if (voiceWaveIntervalRef.current) {
      clearInterval(voiceWaveIntervalRef.current);
      voiceWaveIntervalRef.current = null;
    }
    try {
      await recording.stopAndUnloadAsync();
    } catch {
      // noop
    }
    recording.setOnRecordingStatusUpdate(null);
    const uri = recording.getURI();
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
    } catch {
      // noop
    }
    resetEqualizer();
    setVoiceDurationMs(0);
    return uri;
  }, [resetEqualizer]);

  const handleAttachment = useCallback(() => {
    if (!drafts || attachmentPicker.current || submittingPromptRef.current) return;
    Keyboard.dismiss();
    setAtMentionActive(false);
    setActiveSheet(null);
    setShowAttachMenu(true);
  }, [drafts]);

  const queueAttachmentPicker = useCallback((picker: () => Promise<void>) => {
    if (attachmentPicker.current) return;
    attachmentPicker.current = picker;
    setShowAttachMenu(false);
  }, []);

  const openQueuedPicker = useCallback(() => {
    requestAnimationFrame(() => {
      const picker = attachmentPicker.current;
      if (!picker) return;
      void picker().finally(() => {
        if (attachmentPicker.current === picker) attachmentPicker.current = null;
      });
    });
  }, []);

  useEffect(() => {
    if (!isActive) attachmentPicker.current = null;
  }, [isActive]);

  const removePendingAttachment = useCallback((url: string) => {
    changeDraft(draftKey, draft => ({ ...draft, attachments: draft.attachments.filter(file => file.url !== url) }));
  }, [changeDraft, draftKey]);

  const canAddPhoto = () => {
    if (!pocketServer || remainingPocketImages > 0) return true;
    Alert.alert(t("aiPanel.attachTitle"), t("aiPanel.pocketImageLimit", { count: POCKET_IMAGE_LIMIT }));
    return false;
  };

  const addAttachments = async (files: AIFileAttachment[]) => {
    const seen = new Set(pendingAttachments.map(file => file.url));
    const accepted: AIFileAttachment[] = [];
    const unsupported: string[] = [];
    let remaining = remainingPocketImages;
    let exceeded = false;
    for (const file of files) {
      if (seen.has(file.url)) continue;
      seen.add(file.url);
      if (pocketServer && file.mime.startsWith("image/")) {
        if (!POCKET_IMAGE_TYPE.test(file.mime)) {
          unsupported.push(file.filename || file.mime);
          continue;
        }
        if (remaining === 0) {
          exceeded = true;
          continue;
        }
        remaining--;
      }
      accepted.push(file);
    }
    const { saved, failed } = accepted.length ? await copyComposerAttachments(accepted) : { saved: [], failed: 0 };
    if (saved.length) {
      await updateComposerDraft(draftKey, draft => ({ ...draft, attachments: [...draft.attachments, ...saved] }));
    }
    const notices = [
      ...(failed ? [t("aiPanel.failedPickFile")] : []),
      ...(unsupported.length ? [t("aiPanel.pocketUnsupportedImages", { files: unsupported.join(", ") })] : []),
      ...(exceeded ? [t("aiPanel.pocketImageLimit", { count: POCKET_IMAGE_LIMIT })] : []),
    ];
    if (notices.length) Alert.alert(t("aiPanel.attachTitle"), notices.join("\n"));
  };

  const photoAttachment = (asset: ImagePicker.ImagePickerAsset): AIFileAttachment => ({
    type: "file",
    mime: inferImageMime(asset.uri, asset.mimeType).replace("image/jpg", "image/jpeg"),
    filename: asset.fileName || asset.uri.split("/").pop() || "image",
    url: asset.uri,
  });

  const handleAttachGallery = async () => {
    if (!canAddPhoto()) return;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('aiPanel.photosPermTitle'), t('aiPanel.photosPermDesc'));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.9,
        base64: false,
        allowsMultipleSelection: true,
        ...(pocketServer && { selectionLimit: remainingPocketImages }),
        presentationStyle: Platform.OS === "ios" ? ImagePicker.UIImagePickerPresentationStyle.FULL_SCREEN : undefined,
        preferredAssetRepresentationMode: Platform.OS === "ios"
          ? ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible
          : undefined,
        shouldDownloadFromNetwork: Platform.OS === "ios",
      });
      if (!result.canceled) await addAttachments(result.assets.map(photoAttachment));
    } catch (err) {
      console.error("Gallery pick error:", err);
      Alert.alert(t('common.error'), t('aiPanel.failedPickImage'));
    }
  };

  const handleAttachCamera = async () => {
    if (!canAddPhoto()) return;
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('aiPanel.cameraPermTitle'), t('aiPanel.cameraPermDesc'));
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.9,
        base64: false,
        presentationStyle: Platform.OS === "ios" ? ImagePicker.UIImagePickerPresentationStyle.FULL_SCREEN : undefined,
      });
      if (!result.canceled) await addAttachments(result.assets.map(photoAttachment));
    } catch (err) {
      console.error("Camera error:", err);
      Alert.alert(t('common.error'), t('aiPanel.failedTakePhoto'));
    }
  };

  const handleAttachFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: true,
      });
      if (result.canceled) return;
      await addAttachments(result.assets.map(asset => {
        const extension = /\.(png|jpe?g|webp)$/i.exec(asset.name)?.[1].toLowerCase();
        const reported = asset.mimeType?.toLowerCase();
        const mime = !reported || reported === "application/octet-stream"
          ? extension ? `image/${extension === "jpg" ? "jpeg" : extension}` : "application/octet-stream"
          : reported === "image/jpg" ? "image/jpeg" : reported;
        return { type: "file", mime, filename: asset.name, url: asset.uri };
      }));
    } catch (err) {
      console.error("Document pick error:", err);
      Alert.alert(t('common.error'), t('aiPanel.failedPickFile'));
    }
  };

  const abortSessionGracefully = useCallback(async (sessionId: string, backend: AiBackend) => {
    if (stoppingSessionIdsRef.current.has(sessionId)) {
      return;
    }

    const turnId = pocketActiveTurns[sessionId];
    if (pocketServer && (!turnId || !pocketAvailable)) return;
    stoppingSessionIdsRef.current.add(sessionId);
    setSessionStatus(sessionId, "running");
    setStoppingBySession((prev) => ({ ...prev, [sessionId]: true }));
    setStreamingBySession((prev) => ({ ...prev, [sessionId]: true }));

    try {
      await ai.abort(sessionId, backend, pocketServer ? turnId : undefined);
      if (pocketServer) return; // An accepted request is not a confirmed stop.
      if (backend === "opencode") {
        await refreshSessionMessagesRef.current(sessionId, backend, true);
      }
      setSessionActivityLabels((prev) => ({ ...prev, [sessionId]: "Interrupted" }));
      setSessionStatus(sessionId, "completed");
      setStreamingBySession((prev) => {
        if (!prev[sessionId]) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to abort session";
      Alert.alert(i18n.t('aiPanel.stopFailed'), message);
    } finally {
      if (pocketServer) void refreshSessionMessagesRef.current(sessionId, backend, false, true);
      stoppingSessionIdsRef.current.delete(sessionId);
      setStoppingBySession((prev) => {
        if (!prev[sessionId]) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
    }
  }, [ai, pocketActiveTurns, pocketAvailable, pocketServer, setSessionStatus]);

  // Send message / handle slash commands
  const submitMessage = async (draftText: string, attachments: AIFileAttachment[], followUp: boolean) => {
    let text = draftText.trim();
    const command = activeBackend === "codex" ? parseCodexCommand(text) : undefined;
    const inlinePlan = command?.name === "plan" && Boolean(command.argument);
    if (inlinePlan && command) {
      updatePocketOptions({ mode: "plan" });
      text = command.argument;
    }
    const displayText = text;
    if (inlinePlan && followUp) {
      Alert.alert(t("common.error"), t("aiPanel.codexCommandBusy"));
      return;
    }
    const nativeCommand = inlinePlan ? undefined : command;
    const submittedDraft = { draftKey, draftText, attachments, taggedFiles, skills: selectedSkills };

    // Inject @mentioned file contents as context when the transport supports file access.
    const mentionMatches = [...text.matchAll(/@([\w.\-]+)/g)];
    if (!nativeCommand && !pocketServer && mentionMatches.length > 0) {
      const fileSections: string[] = [];
      for (const match of mentionMatches) {
        const mentionedName = match[1];
        const taggedFile = taggedFiles.find((file) => file.name === mentionedName);
        let filePath = taggedFile?.path;
        if (!filePath) {
          const matches = await searchWorkspaceFiles(mentionedName, FILE_MENTION_RESULT_LIMIT);
          filePath = matches.find((file) => (file.path.split("/").pop() ?? file.path) === mentionedName)?.path;
        }
        if (!filePath) continue;
        try {
          const fileContent = await readWorkspaceFile(filePath);
          if (fileContent.encoding === "utf8") {
            fileSections.push(`<file path="${filePath}">\n${fileContent.content}\n</file>`);
          }
        } catch {}
      }
      if (fileSections.length > 0) {
        text = fileSections.join("\n\n") + "\n\n" + text;
      }
    }

    if (!followUp && nativeCommand?.name !== "skills") Keyboard.dismiss();
    setAtMentionActive(false);

    const clearCommandText = () => setInputText(current => current === draftText ? "" : current);
    if (nativeCommand) {
      switch (nativeCommand.name) {
        case "skills":
          clearCommandText();
          setSkillsOpen(true);
          return;
        case "model":
        case "permissions":
          clearCommandText();
          setPopoverPage(nativeCommand.name === "model" ? "models" : "permissions");
          setActiveSheet("popover");
          return;
        case "new":
          clearCommandText();
          if (pocketServer) createNewTab();
          else await createNewTabWithBackend("codex");
          return;
        case "plan": {
          const mode = selectedAgent === "plan" ? "default" : "plan";
          updatePocketOptions({ mode });
          clearCommandText();
          Alert.alert(t(mode === "plan" ? "aiPanel.codexPlanEnabled" : "aiPanel.codexPlanDisabled"));
          return;
        }
        case "status":
          Alert.alert(t("aiPanel.codexStatus"), [
            activeTab?.title, selectedModelNameFull, selectedReasoningLabel,
            selectedAgent === "plan" ? t("aiPanel.codexPlanEnabled") : undefined,
            isActiveSessionStreaming ? t("aiPanel.activityThinking") : undefined,
          ].filter(Boolean).join("\n"));
          clearCommandText();
          return;
        case "stop":
          if (activeSessionId) await abortSessionGracefully(activeSessionId, "codex");
          clearCommandText();
          return;
        default:
          break;
      }
    }

    // Resolve backend + transient draft context
    const messageBackend: "opencode" | "codex" = activeTab?.backend ?? pendingBackend ?? (pocketServer ? "codex" : "opencode");
    const selectedAgentForBackend = inlinePlan ? "plan" : selectedAgent || undefined;
    let sessId = activeSessionId;
    let localDraftTabId: string | null = activeTab && !activeTab.sessionId ? activeTab.id : null;
    if (!sessId && !localDraftTabId) {
      localDraftTabId = `draft-send-${Date.now().toString(36)}`;
      const draftTab: AITab = {
        id: localDraftTabId,
        title: messageBackend === "codex" ? "Codex" : "OpenCode",
        backend: messageBackend,
        updatedAt: Date.now(),
      };
      setDraftTabs((prev) => [...prev, draftTab]);
      setMessagesMap((prev) => ({ ...prev, [localDraftTabId!]: prev[localDraftTabId!] || [] }));
      setActiveTabId(localDraftTabId);
    }

    const ensureSession = async (): Promise<string | null> => {
      if (sessId) return sessId;
      try {
        const session = await ai.createSession(undefined, messageBackend, pocketServer ? draftDirectory : undefined);
        sessId = session.id;
        if (pocketOptions || inlinePlan) {
          setPocketTurnOptions(prev => {
            const next = { ...prev, [session.id]: { ...prev[pocketOptionsKey], ...(inlinePlan && { mode: "plan" as const }) } };
            delete next[pocketOptionsKey];
            return next;
          });
        }
        const derivedTitle = displayText.replace(/@[\w.\-]+\s*/g, "").trim().slice(0, 40) || displayText.trim().slice(0, 40);
        const sessionTitle = (session.title || "").trim() || derivedTitle || (messageBackend === "codex" ? "Codex" : "OpenCode");
        setSessionTabs((prev) => mergeSessionTabs(prev, [{ ...session, backend: messageBackend } as AISession]));
        setPendingBackend(null);
        const currentActiveTabId = localDraftTabId ?? activeTabId;
        setDraftTabs((prev) => prev.filter((t) => t.id !== currentActiveTabId));
        setMessagesMap((prev) => {
          if (!currentActiveTabId || currentActiveTabId === session.id) return prev;
          const draftMessages = prev[currentActiveTabId];
          if (!draftMessages) return prev;
          const next = { ...prev };
          delete next[currentActiveTabId];
          next[session.id] = draftMessages;
          return next;
        });
        setSessionTabs((prev) => {
          const existing = prev.find((t) => t.sessionId === session.id && t.backend === messageBackend);
          if (!existing) return prev;
          return prev.map((t) => (
            t.sessionId === session.id && t.backend === messageBackend
              ? { ...t, title: sessionTitle }
              : t
          ));
        });
        const sessionDraftKey = JSON.stringify([draftScope, messageBackend, session.id]);
        await moveComposerDraft(draftKey, sessionDraftKey).catch(error => {
          logger.error("ai-panel", "could not save draft", { message: String(error) });
        });
        moveToolRecords(draftKey, {
          key: sessionDraftKey, host: draftScope, threadId: session.id,
          workspaceThreadId: pocketServer ? session.id : undefined, title: sessionTitle,
        });
        submittedDraft.draftKey = sessionDraftKey;
        setLocalPromptAttempts(previous => previous.map(attempt =>
          attempt.bucketId === currentActiveTabId ? { ...attempt, bucketId: session.id, draftKey: sessionDraftKey } : attempt
        ));
        setActiveTabId(session.id);
        return sessId;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err ?? "");
        if (isBackendUnavailableError(message)) {
          showBackendMissingInstallAlert(messageBackend);
        } else {
          Alert.alert(t('aiPanel.failedCreateSession'), message || undefined);
        }
        return null;
      }
    };

    if (nativeCommand) {
      const { name, argument } = nativeCommand;
      const updateGoal = (goal: CodexGoal | null | undefined, key: string, id: string) => {
        if (!goal) {
          Alert.alert(t("aiPanel.codexGoal"), t("aiPanel.codexNoGoal"));
          return;
        }
        const statusLabel = t("aiPanel.codexGoalStates." + goal.status, { defaultValue: goal.status });
        const toggle = goal.status === "active" ? "pause" : "resume";
        Alert.alert(t("aiPanel.codexGoal"), [goal.objective, statusLabel,
          goal.tokenBudget != null ? `${goal.tokensUsed} / ${goal.tokenBudget} tokens` : null,
        ].filter(Boolean).join("\n\n"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("aiPanel.codexEditGoal"), onPress: () => {
            changeDraft(key, draft => ({ ...draft, text: "/goal " + goal.objective }));
            inputRef.current?.focus();
          } },
          { text: t("aiPanel.codexCommands.goal-" + toggle), onPress: () => {
            void ai.runCodexCommand(id, "goal", toggle).then(result => updateGoal(result.goal, key, id))
              .catch(error => Alert.alert(t("common.error"), error.message));
          } },
        ]);
      };
      if (name !== "goal" && name !== "review" && name !== "fork" && name !== "compact") return;
      if (!sessId && (name !== "goal" || !argument || ["edit", "pause", "resume", "clear"].includes(argument))) {
        Alert.alert(t("common.error"), t("aiPanel.codexCommandNeedsChat"));
        return;
      }
      if (attachments.length && (name === "review" || (name === "goal" && argument && !["edit", "pause", "resume", "clear"].includes(argument)))) {
        Alert.alert(t("common.error"), t("aiPanel.codexCommandAttachments"));
        return;
      }
      if (name !== "goal" && isActiveSessionStreaming) {
        Alert.alert(t("common.error"), t("aiPanel.codexCommandBusy"));
        return;
      }
      if (name === "review" && !argument) {
        const scope = await new Promise<"workingTree" | "custom" | null>(resolve => Alert.alert(
          t("aiPanel.codexReview"), t("aiPanel.codexReviewScope"), [
            { text: t("common.cancel"), style: "cancel", onPress: () => resolve(null) },
            { text: t("aiPanel.codexReviewCustom"), onPress: () => resolve("custom") },
            { text: t("aiPanel.codexReviewWorkingTree"), onPress: () => resolve("workingTree") },
          ], { cancelable: true, onDismiss: () => resolve(null) },
        ));
        if (!scope) return;
        if (scope === "custom") {
          setInputText("/review ");
          inputRef.current?.focus();
          return;
        }
      }
      try {
        const id = await ensureSession();
        if (!id) return;
        if (name === "goal" && argument && !["edit", "pause", "resume", "clear"].includes(argument)) {
          const { goal } = await ai.runCodexCommand(id, "goal");
          if (goal && goal.objective !== argument) {
            const replace = await new Promise<boolean>(resolve => Alert.alert(
              t("aiPanel.codexReplaceGoal"), goal.objective, [
                { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
                { text: t("aiPanel.codexReplace"), onPress: () => resolve(true) },
              ], { cancelable: true, onDismiss: () => resolve(false) },
            ));
            if (!replace) return;
          }
        }
        const result = await ai.runCodexCommand(id, name, argument);
        changeDraft(submittedDraft.draftKey, draft => draft.text === draftText ? { ...draft, text: "" } : draft);
        if (name === "goal") {
          if (argument === "edit" && result.goal) {
            changeDraft(submittedDraft.draftKey, draft => ({ ...draft, text: "/goal " + result.goal!.objective }));
            inputRef.current?.focus();
          } else if (argument === "clear") {
            Alert.alert(t("aiPanel.codexGoal"), t("aiPanel.codexNoGoal"));
          } else {
            updateGoal(result.goal, submittedDraft.draftKey, id);
          }
        }
        if (result.session) {
          setSessionTabs(previous => mergeSessionTabs(previous, [{ ...result.session!, backend: "codex" }]));
          setActiveTabId(result.session.id);
        }
        void refreshSessionMessagesRef.current(id, "codex", true, true);
      } catch (error) {
        Alert.alert(t("common.error"), error instanceof Error ? error.message : String(error));
      }
      return;
    }

    // Handle slash commands
    if (!pocketServer && text.startsWith("/") && !attachments.length) {
      const ensured = await ensureSession();
      if (!ensured) return;
      markSessionAsUserActive(ensured, messageBackend);
      const cmd = text.slice(1).split(" ")[0].toLowerCase();
      try {
        switch (cmd) {
          case "undo": {
            if (messageBackend === "codex") {
              throw new Error(t('aiPanel.codexUndoNotSupported'));
            }
            const msgs = messagesMap[ensured] || [];
            const lastUserMsg = [...msgs].reverse().find((m) => m.role === "user");
            if (lastUserMsg) await ai.revert(ensured, lastUserMsg.id, messageBackend);
            break;
          }
          case "redo":
            if (messageBackend === "codex") {
              throw new Error(t('aiPanel.codexRedoNotSupported'));
            }
            await ai.unrevert(ensured, messageBackend);
            break;
          case "abort":
            await abortSessionGracefully(ensured, messageBackend);
            break;
          case "init":
            if (messageBackend === "codex") {
              throw new Error(t('aiPanel.codexInitNotSupported'));
            }
            await ai.runCommand(ensured, "init", messageBackend);
            break;
          default:
            await ai.sendPrompt(
              ensured,
              text,
              getModelRef(),
              selectedAgentForBackend,
              messageBackend,
              undefined,
              getCodexPromptOptions(),
              followUp,
            );
            setSessionActivityLabels((prev) => ({ ...prev, [ensured]: i18n.t('aiPanel.activityThinking') }));
            setSessionStatus(ensured, "running");
            setStreamingBySession((prev) => ({ ...prev, [ensured]: true }));
        }
        clearSubmittedDraft(submittedDraft);
      } catch (err) {
        Alert.alert(t('common.error'), (err as Error).message);
      }
      return;
    }

    // Regular prompt
    const bucketId = sessId ?? localDraftTabId;
    if (!bucketId) return;
    const submissionId = pocketServer ? randomUUID() : undefined;
    const created = Date.now();
    const optimisticParts: AIPart[] = attachments.map(file => ({ ...file }));
    if (displayText) optimisticParts.push({ type: "text", text: displayText });
    const optimisticMsg: AIMessage = {
      id: `opt-${randomUUID()}`,
      role: "user",
      parts: optimisticParts,
      metadata: { localStatus: "sending", clientSubmissionId: submissionId, clientCreatedAt: created },
      time: { created, updated: created },
    };
    const updateAttempt = (localStatus: "sent" | "failed" | "outcome-unknown", sendError?: string, confirmedId = submissionId) => {
      setLocalPromptAttempts(previous => previous.map(attempt => attempt.message.id !== optimisticMsg.id ? attempt : {
        ...attempt,
        message: {
          ...attempt.message,
          metadata: { ...optimisticMsg.metadata, localStatus, clientSubmissionId: confirmedId, sendError },
        },
      }));
    };
    keepBottomOnResizeRef.current = true;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setLocalPromptAttempts(previous => [...previous, { bucketId, message: optimisticMsg, ...submittedDraft }]);
    scrollToLatest(true, true);

    try {
      const uploads: AIFileAttachment[] = [];
      const documents: { name: string; content: string }[] = [];
      let documentBytes = 0;
      for (const file of attachments) {
        if (messageBackend === "codex" && !file.mime.startsWith("image/")) {
          const name = file.filename || t("aiPanel.attachment");
          const info = await FileSystem.getInfoAsync(file.url);
          if (!info.exists || info.isDirectory) throw new Error(t("aiPanel.failedPickFile"));
          documentBytes += info.size;
          if (documentBytes > TEXT_ATTACHMENT_LIMIT) throw new Error(t("aiPanel.textAttachmentTooLarge"));
          const content = await FileSystem.readAsStringAsync(file.url, { encoding: FileSystem.EncodingType.UTF8 });
          if (/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFD]/.test(content)) {
            throw new Error(t("aiPanel.codexAttachmentType", { name }));
          }
          documents.push({ name, content });
        } else {
          uploads.push({
            ...file,
            url: `data:${file.mime};base64,${await FileSystem.readAsStringAsync(file.url, { encoding: FileSystem.EncodingType.Base64 })}`,
          });
        }
      }
      if (documents.length) {
        const context = documents.map(({ name, content }) => {
          const safeName = name.replace(/[<>"\r\n]/g, "_");
          return `<file path="${safeName}">\n${content}\n</file>`;
        }).join("\n");
        text = `${context}\n\n${text}${text ? "\n\n" : ""}${t("aiPanel.sentDocuments", { names: documents.map(file => file.name).join(", ") })}`;
      }
      const ensured = await ensureSession();
      if (!ensured) {
        updateAttempt("failed");
        return;
      }
      markSessionAsUserActive(ensured, messageBackend);

      const confirmedId = await ai.sendPrompt(
        ensured,
        text,
        getModelRef(),
        selectedAgentForBackend,
        messageBackend,
        uploads.length ? uploads : undefined,
        inlinePlan ? { ...getCodexPromptOptions(), mode: "plan" } : getCodexPromptOptions(),
        followUp,
        submissionId,
        messageBackend === "codex" ? selectedSkills.filter(skill =>
          [...displayText.matchAll(/(?:^|\s)\$([\w:.-]+)/g)].some(match => match[1] === skill.name)
        ).map(({ name, path }) => ({ name, path })) : undefined,
      );
      if (pocketServer) {
        updateAttempt("sent", undefined, confirmedId);
      } else {
        setLocalPromptAttempts(previous => previous.filter(attempt => attempt.message.id !== optimisticMsg.id));
        const sent = { ...optimisticMsg, metadata: { ...optimisticMsg.metadata, localStatus: "sent" } };
        setMessagesMap(previous => ({ ...previous, [ensured]: [...(previous[ensured] || []), sent] }));
      }
      if (!followUp) {
        setSessionActivityLabels((prev) => ({ ...prev, [ensured]: i18n.t('aiPanel.activityThinking') }));
        setSessionStatus(ensured, "running");
        setStreamingBySession((prev) => ({ ...prev, [ensured]: true }));
      }
      clearSubmittedDraft(submittedDraft);
    } catch (error) {
      // The composer keeps the original text and attachments until acceptance.
      if (error instanceof PromptOutcomeUnknownError && error.submissionId === submissionId) {
        updateAttempt("outcome-unknown");
      } else {
        updateAttempt("failed", error instanceof Error ? error.message : String(error));
      }
      if (followUp && sessId) void refreshSessionMessagesRef.current(sessId, messageBackend, false, true);
    }
  };

  const sendMessage = async () => {
    if (!canSendPrompt || submittingPromptRef.current || (activeSessionId && stoppingSessionIdsRef.current.has(activeSessionId))) return;
    submittingPromptRef.current = true;
    setSubmittingPrompt(true);
    try {
      await submitMessage(inputText, pendingAttachments, isActiveSessionStreaming);
    } catch (error) {
      Alert.alert(t("common.error"), error instanceof Error ? error.message : String(error));
    } finally {
      submittingPromptRef.current = false;
      setSubmittingPrompt(false);
    }
  };

  const chooseSkill = (skill: CodexSkill) => {
    changeDraft(draftKey, draft => ({
      ...draft,
      text: (skillMention ? draft.text.slice(0, draft.text.length - skillMention[0].trimStart().length)
        : draft.text + (draft.text && !/\s$/.test(draft.text) ? " " : "")) + `$${skill.name} `,
      skills: [...draft.skills.filter(selected => selected.name !== skill.name), skill],
    }));
    setSkillsOpen(false);
    inputRef.current?.focus();
  };

  const animateInputHeight = useCallback((nextHeight: number) => {
    if (Math.abs(nextHeight - inputHeight) <= 1) return;
    setInputHeight(nextHeight);
    inputHeightSV.value = withTiming(nextHeight, {
      easing: Easing.out(Easing.cubic),
    });
  }, [inputHeight, inputHeightSV]);

  useEffect(() => {
    if (!atMentionActive || status !== "connected") {
      setWorkspaceFileMatches([]);
      setWorkspaceFilesLoading(false);
      return;
    }

    let cancelled = false;
    setWorkspaceFilesLoading(true);
    searchWorkspaceFiles(atMentionQuery, FILE_MENTION_RESULT_LIMIT)
      .then((matches) => {
        if (cancelled) return;
        setWorkspaceFileMatches(matches.map((match) => match.path));
      })
      .catch(() => {
        if (cancelled) return;
        setWorkspaceFileMatches([]);
      })
      .finally(() => {
        if (cancelled) return;
        setWorkspaceFilesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [atMentionActive, atMentionQuery, searchWorkspaceFiles, status]);

  const handleInputChange = useCallback((text: string) => {
    setInputText(text);
    if (text.length === 0) {
      animateInputHeight(52);
      setAtMentionActive(false);
      setAtMentionQuery("");
      return;
    }
    const atIdx = text.lastIndexOf("@");
    if (atIdx !== -1) {
      const afterAt = text.slice(atIdx + 1);
      if (!afterAt.includes(" ") && !afterAt.includes("\n")) {
        setAtMentionQuery(afterAt);
        setAtMentionActive(true);
        return;
      }
    }
    setAtMentionActive(false);
    setAtMentionQuery("");
  }, [animateInputHeight, setInputText]);

  const selectFileMention = useCallback((filePath: string) => {
    const fileName = filePath.split("/").pop() ?? filePath;
    setTaggedFiles((prev) => {
      const next = prev.filter((file) => file.path !== filePath && file.name !== fileName);
      return [...next, { path: filePath, name: fileName }];
    });
    setInputText((prev) => {
      const atIdx = prev.lastIndexOf("@");
      if (atIdx === -1) return prev;
      return prev.slice(0, atIdx) + `@${fileName} `;
    });
    setAtMentionActive(false);
    setAtMentionQuery("");
  }, [setInputText, setTaggedFiles]);

  const removeTaggedFile = useCallback((path: string) => {
    setTaggedFiles((prev) => prev.filter((f) => f.path !== path));
  }, [setTaggedFiles]);

  const enterVoiceMode = useCallback(async () => {
    if (isVoiceBusy) return;
    setActiveSheet(null);
    setIsVoiceMode(true);
    if (voiceWaveIntervalRef.current) {
      clearInterval(voiceWaveIntervalRef.current);
      voiceWaveIntervalRef.current = null;
    }
    resetEqualizer();
    animateInputHeight(52);
    setActiveSheet(null);
    Keyboard.dismiss();
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (!permission.granted) {
        setIsVoiceMode(false);
        Alert.alert(t('aiPanel.micPermTitle'), t('aiPanel.micPermDesc'));
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const recording = new Audio.Recording();
      recording.setProgressUpdateInterval(100);
      recording.setOnRecordingStatusUpdate((status) => {
        if (!status.isRecording) {
          latestVoiceLevelRef.current = VOICE_WAVE_IDLE_LEVEL;
          return;
        }
        setVoiceDurationMs(status.durationMillis ?? 0);
        updateEqualizer(typeof status.metering === "number" ? status.metering : undefined);
      });
      await recording.prepareToRecordAsync({
        ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
        isMeteringEnabled: true,
      } as Audio.RecordingOptions);
      await recording.startAsync();
      recordingRef.current = recording;
      setVoiceDurationMs(0);
    } catch (err) {
      console.error("Voice recording start error:", err);
      setIsVoiceMode(false);
      Alert.alert(t('aiPanel.voiceInputTitle'), t('aiPanel.failedStartRecording'));
      resetEqualizer();
    }
  }, [
    animateInputHeight,
    isVoiceBusy,
    resetEqualizer,
    updateEqualizer,
  ]);

  const cancelVoiceMode = useCallback(async () => {
    setIsVoiceMode(false);
    await stopRecording();
  }, [stopRecording]);

  const sendVoiceMode = useCallback(async () => {
    if (isVoiceBusy) return;
    setIsVoiceBusy(true);
    try {
      const uri = await stopRecording();
      if (!uri) {
        Alert.alert(t('aiPanel.voiceInputTitle'), t('aiPanel.noAudioRecording'));
        return;
      }
      const audioBase64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const res = await fetch(TRANSCRIBE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio: audioBase64 }),
      });
      if (!res.ok) {
        throw new Error(`Transcription failed (${res.status})`);
      }
      const data = (await res.json()) as { text?: string };
      const transcribed = (data.text || "").trim();
      if (!transcribed) {
        Alert.alert(t('aiPanel.voiceInputTitle'), t('aiPanel.noSpeechDetected'));
        return;
      }
      setInputText(current => current ? current + "\n" + transcribed : transcribed);
    } catch (err) {
      console.error("Voice transcription error:", err);
      Alert.alert(t('aiPanel.voiceInputTitle'), (err as Error).message || t('aiPanel.failedTranscribe'));
    } finally {
      setIsVoiceMode(false);
      setIsVoiceBusy(false);
    }
  }, [isVoiceBusy, setInputText, stopRecording]);

  useEffect(() => {
    if (isVoiceMode) {
      resetEqualizer();
      if (voiceWaveIntervalRef.current) {
        clearInterval(voiceWaveIntervalRef.current);
      }
      voiceWaveIntervalRef.current = setInterval(() => {
        const next = latestVoiceLevelRef.current;
        setVoiceWave((prev) => {
          const shifted = prev.slice(1);
          shifted.push(next);
          return shifted;
        });
      }, 100);
    } else if (voiceWaveIntervalRef.current) {
      clearInterval(voiceWaveIntervalRef.current);
      voiceWaveIntervalRef.current = null;
    }
  }, [isVoiceMode, resetEqualizer]);

  useEffect(() => {
    voiceLayerOpacitySV.value = withTiming(isVoiceMode ? 1 : 0, {
      duration: 300,
      easing: Easing.out(Easing.cubic),
    });
  }, [isVoiceMode, voiceLayerOpacitySV]);

  useEffect(() => {
    return () => {
      clearScheduledScroll();
      if (voiceWaveIntervalRef.current) {
        clearInterval(voiceWaveIntervalRef.current);
        voiceWaveIntervalRef.current = null;
      }
      if (recordingRef.current) {
        recordingRef.current.stopAndUnloadAsync().catch(() => {});
        recordingRef.current = null;
      }
    };
  }, [clearScheduledScroll]);

  // Stop streaming
  const handleStop = async () => {
    if (activeSessionId && !submittingPromptRef.current) {
      const activeTab = tabs.find((t) => t.id === activeTabId);
      await abortSessionGracefully(activeSessionId, activeTab?.backend ?? "opencode");
    }
  };

  // API key handler
  const handleSetApiKey = async (providerId: string, key: string) => {
    try {
      await ai.setAuth(providerId, key, activeBackend);
      setNeedsApiKeyByBackend((prev) => ({ ...prev, [activeBackend]: false }));
      setIsInitialized(false);
    } catch (err) {
      Alert.alert(t('common.error'), (err as Error).message);
    }
  };

  // Build flat list data: messages + errors
  const activeSessionActivityLabel = isActiveSessionStopping ? t('aiPanel.activityStopping') : activeSessionId
    ? (sessionActivityLabels[activeSessionId] || t('aiPanel.activityThinking'))
    : t('aiPanel.activityThinking');

  const listData = useMemo(() => {
    const items: MessageListItem[] = [];
    for (const msg of renderedMessages) {
      items.push({ type: "message", data: msg });
    }
    const shouldShowThinking = isActiveSessionStreaming && pocketAvailable;
    if (shouldShowThinking) {
      items.push({ type: "thinking", id: "thinking-indicator", label: activeSessionActivityLabel });
    }
    for (let i = 0; i < currentErrors.length; i++) {
      items.push({ type: "error", data: currentErrors[i], id: `err-${i}` });
    }
    return items;
  }, [renderedMessages, currentErrors, isActiveSessionStreaming, pocketAvailable, activeSessionActivityLabel]);

  // Tab renderer
  const renderAITab = useCallback(
    (
      tab: AITab,
      isActiveTab: boolean,
      isLast: boolean,
      showDivider: boolean,
      targetWidth: number,
      onPress: () => void,
      onClose: () => void,
      isNew: boolean
    ) => (
      <AnimatedAITab
        tab={tab}
        isActiveTab={isActiveTab}
        isLast={isLast}
        showDivider={showDivider}
        targetWidth={targetWidth}
        onPress={onPress}
        onClose={onClose}
        isNew={isNew}
        showIcon={false}
        colors={colors}
        radius={radius}
      />
    ),
    [colors, radius]
  );

  // Render list item
  const renderListItem = useCallback(({ item }: { item: MessageListItem }) => {
    if (item.type === "error") {
      return <ErrorMessageView text={item.data} />;
    }
    if (item.type === "thinking") {
      return <ThinkingIndicatorView label={item.label} />;
    }
    const bubble = (
      <MessageBubble
        message={item.data}
        colors={colors}
        fonts={fonts}
        radius={radius}
        chatSkin={isChatSkin}
        showDetailedView={showDetailedView}
        pendingPermission={pendingPermission}
        onPermissionReply={handlePermissionReply}
      />
    );
    if (!messageSelection) return bubble;
    const selected = selectedMessageIds.has(item.data.id);
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={messageText(item.data) || t('aiPanel.messageSelection.attachmentOrActivity')}
        onPress={() => selectMessage(item.data)}
        style={[styles.selectionRow, selected && { backgroundColor: colors.accent.default + "1A" }]}
      >
        <View style={[styles.selectionCheck, { borderColor: selected ? colors.accent.default : colors.fg.muted }]}>
          {selected && <Check size={14} color={colors.accent.default} />}
        </View>
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={{ flex: 1 }}>
          {bubble}
        </View>
      </Pressable>
    );
  }, [colors, fonts, radius, isChatSkin, showDetailedView, pendingPermission, handlePermissionReply, messageSelection, selectedMessageIds, selectMessage, t]);

  const handleDetailedViewAction = useCallback(() => {
    setShowDetailedView((prev) => !prev);
  }, []);

  const handleDeleteActiveSession = useCallback(() => {
    if (!activeTab) return;
    void closeTab(activeTab.id);
  }, [activeTab, closeTab]);

  const hasContent = listData.length > 0;
  const messagesBottomInset = 16;

  const handleMessagesLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { height } = nativeEvent.layout;
    const previousHeight = listViewportHeightRef.current;
    if (height <= 0 || height === previousHeight) return;
    listViewportHeightRef.current = height;
    if (!isActive || userDraggingMessagesRef.current) return;
    if (keepBottomOnResizeRef.current) {
      scrollToLatest(false, true);
      return;
    }
    const list = messagesListRef.current;
    if (!list || previousHeight <= 0) return;
    // Preserve the content coordinate at the bottom of the viewport. Keyboard
    // animation can resize it again before the previous scroll event arrives.
    const previousOffset = pendingHistoryOffsetRef.current ?? list.getAbsoluteLastScrollOffset();
    const offset = Math.max(0, Math.min(previousOffset + previousHeight - height, getBottomScrollOffset()));
    pendingHistoryOffsetRef.current = offset;
    scheduleMessageScroll(() => Math.min(offset, getBottomScrollOffset()), false, true);
  }, [getBottomScrollOffset, isActive, scheduleMessageScroll, scrollToLatest]);

  useEffect(() => {
    if (hasContent && isNearBottomRef.current) scrollToLatest(false);
  }, [hasContent, scrollToLatest]);

  useEffect(() => {
    // Only register persisted sessions in the sidebar. Draft tabs should stay local
    // to the panel until the user actually sends the first prompt.
    const sessionItems = tabs
      .filter((t) => !!t.sessionId)
      .map((t) => ({
        id: t.id,
        title: t.title,
        cwd: t.cwd,
        backend: t.backend,
        status: sessionStatuses[t.sessionId!],
        connectionId: activeConnectionId ?? undefined,
        connectionLabel: activeConnectionId
          ? (pocketServer
              ? pocketConnectionLabel({ origin: pocketServer, root: capabilities?.rootDir })
              : "Lunel Connect")
          : undefined,
        sessionId: t.sessionId!,
        updatedAt: t.updatedAt,
      }));
    register('ai', {
      sessions: sessionItems,
      activeSessionId: activeTab?.sessionId ?? null,
      loading: status === 'connected' && (!isInitialized || isInitialSessionsLoading),
      onSessionPress: handleTabPress,
      onSessionClose: pocketServer ? undefined : deleteTab,
      onSessionRename: pocketServer ? undefined : renameTab,
      onCreateSession: createNewTab,
      onReconnectRefreshSession: reconnectRefreshSession,
      onReconnectRefreshAll: reconnectRefreshAll,
    });
  }, [tabs, activeTab, activeTabId, status, pocketServer, activeConnectionId, capabilities?.rootDir, isInitialized, isInitialSessionsLoading, sessionStatuses, register, handleTabPress, deleteTab, renameTab, createNewTab, reconnectRefreshSession, reconnectRefreshAll]);

  useEffect(() => () => unregister('ai'), [unregister]);

  const selectModel = (id: string) => {
    if (pocketServer) updatePocketOptions({ model: id === inheritedModel ? undefined : id, reasoningEffort: undefined });
    else setSelectedModelByBackend(prev => ({ ...prev, [activeBackend]: id }));
  };
  const selectChatSkinModel = (id: string) => {
    if (pocketServer) {
      if (id === inheritedModel) {
        updatePocketOptions({ model: undefined, reasoningEffort: undefined });
        return;
      }
      const model = parseModelOptionId(id);
      const next = providers.find(provider => provider.id === model?.providerID);
      const supported = model && next?.models?.[model.modelID]?.supportedReasoningEfforts;
      updatePocketOptions({
        model: id,
        reasoningEffort: supported?.some(effort => effort.reasoningEffort === selectedReasoning)
          ? selectedReasoning : undefined,
      });
    } else {
      selectModel(id);
    }
  };
  const changeReasoning = (id: string) => {
    if (pocketServer) {
      if (id && !selectedModel) {
        if (effectiveModel) updatePocketOptions({ model: effectiveModel, reasoningEffort: id });
        return;
      }
      updatePocketOptions({ reasoningEffort: id || undefined });
    } else {
      setCodexReasoningEffort(id);
    }
  };
  const selectAgent = (id: string) => setSelectedAgentByBackend(prev => ({ ...prev, [activeBackend]: id }));
  const permissionOptions: TurnPermissionOption[] = [
    {
      id: "default",
      label: t(pocketServer ? "aiPanel.pocketCurrentPermissions" : "aiPanel.permissionDefault"),
      description: t("aiPanel.permissionDefaultDesc"),
    },
    ...(pocketServer ? [
      { id: "read-only", label: t("aiPanel.pocketReadOnly"), description: t("aiPanel.permissionReadOnlyDesc") },
      { id: "workspace-write", label: t("aiPanel.pocketWorkspaceWrite"), description: t("aiPanel.permissionWorkspaceDesc") },
    ] as const : []),
    {
      id: "full-access",
      label: t("aiPanel.permissionFullAccess"),
      description: t("aiPanel.permissionFullAccessDesc"),
    },
  ];
  const defaultEffort = selectedModelInfo?.defaultReasoningEffort;
  const resetEffort = pocketServer
    ? (pocketOptions?.reasoningEffort ? () => changeReasoning("") : undefined)
    : (defaultEffort && defaultEffort !== selectedReasoning ? () => changeReasoning(defaultEffort) : undefined);
  const tuningModels = pocketServer && inheritedModel && !modelOptions.some(model => model.id === inheritedModel)
    ? [{ id: inheritedModel, name: parseModelOptionId(inheritedModel)?.modelID ?? inheritedModel }, ...modelOptions]
    : modelOptions;

  const headerMenu = (
    <View style={isChatSkin ? undefined : styles.headerMenuWrapper}>
      <MenuView
        shouldOpenOnLongPress={false}
        preferredMenuAnchorPosition="bottom"
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "select-messages") {
            inputRef.current?.blur();
            Keyboard.dismiss();
            setShowAttachMenu(false);
            setSkillsOpen(false);
            setActiveSheet(null);
            setMessageSelection(previous => previous ? null : {});
            return;
          }
          if (nativeEvent.event === "toggle-detailed-view") {
            handleDetailedViewAction();
            return;
          }
          if (nativeEvent.event === "delete-session") {
            handleDeleteActiveSession();
          }
        }}
        actions={[
          ...(renderedMessages.length > 0 ? [{
            id: "select-messages",
            title: t('aiPanel.messageSelection.menu'),
            state: messageSelection ? "on" as const : "off" as const,
          }] : []),
          {
            id: "toggle-detailed-view",
            title: t('aiPanel.menuToggleView'),
            state: showDetailedView ? "on" : "off",
          },
          ...(activeTab && !pocketServer ? [{
            id: "delete-session",
            title: t('aiPanel.menuDeleteSession'),
            attributes: {
              destructive: true,
            } as const,
          }] : []),
        ]}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t('themeSettings.chatSkinOptions')}
          style={[styles.headerMenuButton, isChatSkin && styles.skinMenuButton]}
          activeOpacity={0.7}
        >
          <EllipsisVertical size={isChatSkin ? 19 : 22} color={colors.fg.muted} strokeWidth={2} />
        </TouchableOpacity>
      </MenuView>
    </View>
  );

  return (
    <Animated.View
      style={[
        {
          flex: 1,
          backgroundColor: colors.bg.base,
        },
        rootAnimatedStyle,
      ]}
    >
      {/* Permission Sheet */}
      {pendingPermission && (
        <PermissionSheet
          visible={!!pendingPermission}
          permission={pendingPermission}
          colors={colors}
          radius={radius}
          fonts={fonts}
          onReply={handlePermissionReply}
        />
      )}

      {pendingQuestion && (!pocketServer || pendingQuestion.sessionID === activeSessionId) && (
        <QuestionDialog
          questionRequest={pendingQuestion}
          colors={colors}
          radius={radius}
          fonts={fonts}
          onSubmit={handleQuestionReply}
          onReject={handleQuestionReject}
        />
      )}

      {/* New session folder or backend picker */}
      {pocketServer && activeConnectionId ? (
        <SessionFolderPicker
          key={activeConnectionId}
          visible={status === "connected" && folderPickerConnection === activeConnectionId}
          host={pocketConnectionLabel({ origin: pocketServer })}
          initialDirectory={getComposerDraft(JSON.stringify([draftScope, "codex", "new"])).cwd}
          listDirectories={ai.listSessionDirectories}
          listWorkspaceFolders={ai.listSessionWorkspaceFolders}
          canConfirm={drafts !== null && !submittingPrompt}
          onClose={() => setFolderPickerConnection(null)}
          onChoose={chooseDraftDirectory}
        />
      ) : null}
      <InfoSheet
        visible={backendPickerVisible}
        onClose={() => setBackendPickerVisible(false)}
        title={t('aiPanel.newSessionTitle')}
        description={t('aiPanel.newSessionDesc')}
      >
        <View style={{ gap: 6, paddingBottom: 16 }}>
          {[
            { backend: "codex" as const, label: "Codex", description: t('aiPanel.codexDesc'), Icon: Codex },
            { backend: "opencode" as const, label: "OpenCode", description: t('aiPanel.opencodeDesc'), Icon: OpenCode },
            { label: "Claude Code", description: t('aiPanel.comingSoon'), disabled: true, Icon: ClaudeCode },
            { label: "Gemini", description: t('aiPanel.comingSoon'), disabled: true, Icon: Gemini },
            { label: "Cursor", description: t('aiPanel.comingSoon'), disabled: true, Icon: Cursor },
          ].map(({ backend, label, description, disabled, Icon }) => (
            <TouchableOpacity
              key={backend ?? label}
              onPress={() => {
                if (!disabled && backend) void createNewTabWithBackend(backend);
              }}
              activeOpacity={disabled ? 1 : 0.75}
              style={[styles.backendOption, {
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 0,
                backgroundColor: disabled ? colors.bg.base : "transparent",
                borderRadius: 10,
                opacity: disabled ? 0.55 : 1,
              }]}
            >
              {renderColorfulBrandIcon(Icon as React.ComponentType<any>, 28, colors.fg.default)}
              <View>
                <Text style={{ color: colors.fg.default, fontSize: typography.body, fontFamily: fonts.sans.medium }}>
                  {label}
                </Text>
                <Text style={{ color: colors.fg.muted, fontSize: typography.caption, fontFamily: fonts.sans.regular, marginTop: 1 }}>
                  {description}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      </InfoSheet>

      {isChatSkin ? (
        <ChatSkinHeader
          backend={formatBackendSessionTitle(activeBackend)}
          title={activeTab?.sessionId ? activeTab.title : undefined}
          onNewChat={createNewTab}
          menu={headerMenu}
        />
      ) : (
        <Header
          title={
            activeTab
              ? formatBackendSessionTitle(activeTab.backend, activeTab.title)
              : pendingBackend
                ? formatBackendSessionTitle(pendingBackend)
                : "AI"
          }
          colors={colors}
          showBottomBorder={tabs.length > 0}
          rightAccessory={headerMenu}
        />
      )}

      {/* Content */}
      <View style={{ flex: 1, position: "relative" }}>
        {/* API Key Setup */}
        {needsApiKey && providers.length > 0 ? (
          <ApiKeySetup
            providers={providers}
            colors={colors}
            radius={radius}
            fonts={fonts}
            onSetKey={handleSetApiKey}
          />
        ) : status === "connected" && !isInitialized ? (
          <Loading color={colors.fg.muted} />
        ) : isInitialSessionsLoading && tabs.length === 0 ? (
          <Loading color={colors.fg.muted} />
        ) : tabs.length === 0 && !pendingBackend && !(isChatSkin && pocketServer) ? (
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              alignItems: "center",
              gap: 20,
            }}
          >
            <View style={{ alignItems: "center", gap: 8 }}>
              <Sparkle size={48} color={colors.fg.muted} strokeWidth={1.5} />
              <Text style={{ color: colors.fg.muted, fontSize: 16, fontFamily: fonts.sans.regular }}>
                {t('aiPanel.emptyNoSessions')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={createNewTab}
              style={{
                alignItems: "center",
                backgroundColor: colors.bg.raised,
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 10,
              }}
            >
              <Text
                style={{
                  color: colors.fg.default,
                  fontSize: 14,
                  fontFamily: fonts.sans.medium,
                }}
              >
                {t('aiPanel.newSessionTitle')}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            {/* Messages or Welcome Screen */}
            <View style={{ flex: 1, minHeight: 0 }} onLayout={handleMessagesLayout}>
            {isActiveSessionLoading ? (
              <AISkeleton colors={colors} paddingTop={0} />
            ) : hasContent ? (
              <FlashList
                ref={messagesListRef}
                data={listData}
                keyExtractor={(item) => item.type === "message" ? item.data.id : item.id}
                renderItem={renderListItem}
                style={{ flex: 1 }}
                indicatorStyle="default"
                contentContainerStyle={{
                  paddingHorizontal: isChatSkin ? 20 : 16,
                  paddingTop: isChatSkin ? 10 : 18,
                  paddingBottom: messagesBottomInset,
                }}
                onContentSizeChange={(_, contentHeight) => {
                  contentHeightRef.current = contentHeight;
                  const grew = contentHeight > lastContentHeightRef.current;
                  if (grew && isActiveSessionStreaming && isNearBottomRef.current) {
                    scrollToLatest(false);
                  }
                  lastContentHeightRef.current = contentHeight;
                }}
                onScrollBeginDrag={() => {
                  userDraggingMessagesRef.current = true;
                  pendingHistoryOffsetRef.current = null;
                  clearScheduledScroll();
                }}
                onScrollEndDrag={() => {
                  userDraggingMessagesRef.current = false;
                }}
                onMomentumScrollBegin={() => {
                  userDraggingMessagesRef.current = true;
                  pendingHistoryOffsetRef.current = null;
                  clearScheduledScroll();
                }}
                onMomentumScrollEnd={() => {
                  userDraggingMessagesRef.current = false;
                }}
                onScroll={(e) => {
                  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                  const pendingOffset = pendingHistoryOffsetRef.current;
                  if (pendingOffset !== null &&
                    Math.abs(layoutMeasurement.height - listViewportHeightRef.current) < 1 &&
                    Math.abs(contentOffset.y - Math.min(pendingOffset, getBottomScrollOffset())) < 1) {
                    pendingHistoryOffsetRef.current = null;
                  }
                  const distanceFromBottom = contentSize.height - layoutMeasurement.height - contentOffset.y;
                  const nearBottom = distanceFromBottom <= 24;
                  // A smaller viewport can temporarily report a larger distance from the bottom.
                  // Only a scroll gesture should release the bottom anchor.
                  if (nearBottom || userDraggingMessagesRef.current) {
                    keepBottomOnResizeRef.current = nearBottom;
                  }
                  isNearBottomRef.current = nearBottom;
                  setShowScrollToBottom(!nearBottom);
                }}
                scrollEventThrottle={16}
                keyboardDismissMode="on-drag"
                ListFooterComponent={null}
              />
            ) : (
              <Pressable style={{ flex: 1 }} onPress={() => { inputRef.current?.blur(); Keyboard.dismiss(); }}>
                <View style={[styles.logoContainer, isChatSkin && styles.skinWelcome]}>
                  {isChatSkin ? (
                    <View style={[styles.skinWelcomeIcon, { backgroundColor: colors.accent.default + "1A" }]}>
                      <Sparkle size={28} color={colors.accent.default} strokeWidth={1.7} />
                    </View>
                  ) : (
                    <View style={[styles.logoWrapper, { marginBottom: activeBackend === "codex" ? 8 : 0 }]}>
                      {activeBackend === "codex"
                        ? <Codex size={64} color={colors.fg.default} />
                        : <OpenCode size={68} color={colors.fg.default} />}
                    </View>
                  )}
                  <Text style={{ color: isChatSkin ? colors.fg.default : colors.fg.muted, fontSize: isChatSkin ? 23 : 17, fontFamily: isChatSkin ? fonts.sans.semibold : "PublicSans_500Medium", textAlign: "center", marginTop: 14, paddingHorizontal: 24 }}>
                    {t('aiPanel.welcomeMessage')}
                  </Text>
                </View>
              </Pressable>
            )}
            </View>


            {messageSelection && (
              <View style={[styles.selectionBar, { backgroundColor: colors.bg.raised, borderColor: colors.border.main }]}>
                <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: colors.fg.muted, fontFamily: fonts.sans.medium }}>
                  {selectedMessages.length
                    ? t('aiPanel.messageSelection.count', { count: selectedMessages.length })
                    : t('aiPanel.messageSelection.hint')}
                </Text>
                <Pressable accessibilityRole="button" onPress={() => setMessageSelection(null)} style={styles.selectionAction}>
                  <Text style={{ color: colors.fg.default }}>{t('common.cancel')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={!canCopySelection} onPress={copyMessageSelection} style={styles.selectionAction}>
                  <Text style={{ color: canCopySelection ? colors.accent.default : colors.fg.disabled }}>{t('aiPanel.messageSelection.copy')}</Text>
                </Pressable>
              </View>
            )}
            {/* Composer */}
            {!messageSelection && <>
            <LinearGradient
              colors={[colors.bg.base + "1a", colors.bg.base + "ff"]}
              style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: composerBottomOffset + 24 }}
              pointerEvents="none"
            />
            {activeBackend === "codex" && !isVoiceMode && !submittingPrompt && !activeSheet && (
              showSkillMenu ? (
                <CodexComposerMenu
                  bottom={composerBottomOffset + 18}
                  notice={skillCatalog.notice ?? (skillMention && !skillCatalog.rows.some(skill =>
                    [skill.label, skill.name].some(label => label.toLowerCase().includes(skillMention[1].toLowerCase()))
                  ) ? t("aiPanel.codexNoMatchingSkills") : undefined)}
                  onClose={() => { setSkillsOpen(false); inputRef.current?.blur(); }}
                  rows={skillCatalog.rows.filter(skill => {
                    const query = skillMention?.[1].toLowerCase() ?? "";
                    return skill.name.toLowerCase().includes(query) || skill.label.toLowerCase().includes(query);
                  }).map(skill => ({
                    id: skill.path, label: skill.label, detail: skill.description, select: () => chooseSkill(skill),
                  }))}
                />
              ) : composerFocused && suggestCodexCommands(inputText).length > 0 ? (
                <CodexComposerMenu
                  bottom={composerBottomOffset + 18}
                  rows={suggestCodexCommands(inputText).map(command => ({
                    id: command.text,
                    label: command.text,
                    detail: t("aiPanel.codexCommands." + command.description),
                    select: () => {
                      if (command.text === "/skills") {
                        setInputText("");
                        setSkillsOpen(true);
                      } else {
                        setInputText(command.text + (command.appendSpace ? " " : ""));
                      }
                    },
                  }))}
                />
              ) : null
            )}
            {/* @ file mention dropdown */}
            {atMentionActive && (() => {
              if (!workspaceFilesLoading && workspaceFileMatches.length === 0) return null;
              return (
                <View style={{
                  position: "absolute",
                  bottom: composerBottomOffset + 18,
                  left: 8,
                  right: 8,
                  backgroundColor: colors.bg.raised,
                  borderRadius: 10,
                  borderWidth: 0.5,
                  borderColor: colors.border.secondary,
                  zIndex: 1000,
                  maxHeight: 260,
                  paddingVertical: 6,
                  shadowColor: "#000",
                  shadowOpacity: 0.15,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: -2 },
                }}>
                  {workspaceFilesLoading && workspaceFileMatches.length === 0 ? (
                    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
                      <ActivityIndicator size="small" color={colors.fg.subtle} />
                      <Text style={{ color: colors.fg.subtle, fontFamily: fonts.sans.regular, fontSize: 13 }}>{t('aiPanel.loadingFiles')}</Text>
                    </View>
                  ) : (
                    <ScrollView
                      keyboardShouldPersistTaps="handled"
                      showsVerticalScrollIndicator={true}
                      style={{ borderRadius: 10 }}
                    >
                      {workspaceFileMatches.map((filePath) => {
                        const parts = filePath.split("/");
                        const fileName = parts.pop() ?? filePath;
                        const dir = parts.join("/");
                        return (
                          <TouchableOpacity
                            key={filePath}
                            onPress={() => selectFileMention(filePath)}
                            activeOpacity={0.7}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              marginHorizontal: 6,
                              marginVertical: 2,
                              paddingHorizontal: 10,
                              paddingVertical: 9,
                              gap: 10,
                              borderRadius: 8,
                              backgroundColor: colors.bg.elevated + "60",
                            }}
                          >
                            <MentionFileIcon fileName={fileName} colors={colors} />
                            <Text style={{ flex: 1, fontFamily: fonts.sans.regular, fontSize: 13 }} numberOfLines={1}>
                              <Text style={{ color: colors.fg.default }}>{fileName}</Text>
                              {dir ? <Text style={{ color: colors.fg.subtle, fontSize: typography.caption }}>{`  •  ${dir}`}</Text> : null}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  )}
                </View>
              );
            })()}
            <View style={{ position: "relative" }}>
            {!isVoiceMode ? (
            <GestureDetector gesture={swipeDownGesture}>
            <Animated.View
              pointerEvents="auto"
              style={[
                styles.inputContainer,
                isChatSkin && styles.skinComposer,
                {
                  backgroundColor: colors.bg.raised,
                  borderColor: colors.border.main,
                  borderRadius: isChatSkin ? 24 : 12,
                  borderCurve: 'continuous',
                  zIndex: showAttachMenu ? 200 : 10,
                },
              ]}
              onLayout={(e) => {
                const { height } = e.nativeEvent.layout;
                setComposerHeight(height);
              }}
            >
              {pocketServer && !activeSessionId && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={t('aiPanel.sessionFolder.title')}
                  disabled={submittingPrompt}
                  onPress={() => {
                    Keyboard.dismiss();
                    createNewTab();
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34, paddingHorizontal: 10 }}
                >
                  <Folder size={15} color={colors.fg.muted} />
                  <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }}>
                    {draftDirectory || t('aiPanel.sessionFolder.defaultDirectory')}
                  </Text>
                  <ChevronDown size={14} color={colors.fg.muted} />
                </TouchableOpacity>
              )}
              {pendingAttachments.length > 0 && (
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="handled"
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.attachmentStrip}
                >
                  {pendingAttachments.map(attachment => (
                    <PendingAttachmentPreview key={attachment.url} attachment={attachment} onRemove={removePendingAttachment} />
                  ))}
                </ScrollView>
              )}
              <TextInput
                ref={inputRef}
                style={[
                  styles.input,
                  isChatSkin && styles.skinInput,
                  {
                    color: colors.fg.default,
                    fontFamily: fonts.sans.regular,
                    fontSize: isChatSkin ? 16 : 14,
                  },
                ]}
                placeholder={t('aiPanel.inputPlaceholder')}
                placeholderTextColor={colors.fg.subtle}
                value={inputText}
                editable={!isVoiceMode && drafts !== null}
                pointerEvents={isVoiceMode ? "none" : "auto"}
                onChangeText={handleInputChange}
                onFocus={() => setComposerFocused(true)}
                onBlur={() => setComposerFocused(false)}
                multiline
                scrollEnabled={inputHeight >= 160}
                onContentSizeChange={(e) => animateInputHeight(e.nativeEvent.contentSize.height)}
                onSubmitEditing={sendMessage}
                blurOnSubmit={false}
              />

              <View style={[
                styles.composerBottomBar,
                isChatSkin && styles.skinComposerBottomBar,
              ]}>
                <View pointerEvents={isVoiceMode ? "none" : "auto"} style={styles.composerRow}>
                  {/* Left group: attachment + model + codex prefs */}
                  {isChatSkin ? (
                    <View style={styles.skinExpandedTools}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t("themeSettings.chatSkinAttach")}
                        style={styles.skinAttachmentButton}
                        onPress={handleAttachment}
                        disabled={isVoiceBusy || submittingPrompt}
                      >
                        <Plus size={23} color={colors.fg.default} strokeWidth={1.8} />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, overflow: "hidden" }}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t("themeSettings.chatSkinAttach")}
                        style={[styles.actionButton, styles.attachmentButtonWidth, { borderRadius: 8, overflow: "visible", flexShrink: 0, flexGrow: 0, backgroundColor: showAttachMenu ? colors.bg.elevated : "transparent" }]}
                        onPress={handleAttachment}
                        activeOpacity={0.7}
                        disabled={isVoiceBusy}
                      >
                        <Plus size={18} color={colors.fg.default} strokeWidth={2.4} style={{ opacity: 0.9 }} />
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={{ padding: 6, alignItems: "center", justifyContent: "center" }}
                        onPress={() => {
                          setShowAttachMenu(false);
                          setActiveSheet(activeSheet === "tune" ? null : "tune");
                        }}
                        activeOpacity={0.7}
                      >
                        <SlidersHorizontal size={16} color={colors.fg.default} style={{ opacity: 0.9 }} />
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.modelButton, { borderColor: colors.border.secondary, flexShrink: 1, flexGrow: 0, minWidth: 40, maxWidth: 90 }]}
                        onPress={() => {
                          setShowAttachMenu(false);
                          setActiveSheet("configure");
                        }}
                        activeOpacity={0.7}
                        disabled={activeBackend !== "codex" && agents.length === 0 && modelOptions.length === 0}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.modelText, { color: colors.fg.default, fontFamily: fonts.sans.regular }]}
                        >
                          {selectedModelName}
                        </Text>
                        <ChevronDown size={13} color={colors.fg.subtle} />
                      </TouchableOpacity>

                    </View>
                  )}

                  {/* Right group: mic + send — never pushed out */}
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0, flexGrow: 0 }}>
                    {isChatSkin && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t('themeSettings.chatSkinTune')}
                        style={styles.skinTuneButton}
                        onPress={() => {
                          Keyboard.dismiss();
                          setShowAttachMenu(false);
                          setAtMentionActive(false);
                          setPopoverPage("reasoning");
                          setActiveSheet("popover");
                        }}
                      >
                        <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.fg.default, fontFamily: fonts.sans.medium }}>
                          {selectedModelName}
                        </Text>
                        {!!selectedReasoningLabel && (
                          <Text numberOfLines={1} style={{ color: colors.fg.muted, fontFamily: fonts.sans.regular }}>
                            {selectedReasoningLabel}
                          </Text>
                        )}
                        <ChevronDown size={13} color={colors.fg.muted} />
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => {
                        setAtMentionActive(false);
                        setAtMentionQuery("");
                        enterVoiceMode();
                      }}
                      disabled={isVoiceBusy}
                      activeOpacity={0.7}
                    >
                      <Mic size={18} color={colors.fg.default} style={{ opacity: 0.9 }} />
                    </TouchableOpacity>

                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t(showsStopAction ? "aiPanel.stopResponse" : "aiPanel.sendMessage")}
                      accessibilityState={{ busy: submittingPrompt || isActiveSessionStopping }}
                      hitSlop={4}
                      style={[
                        styles.sendButton,
                        isChatSkin && styles.skinSendButton,
                        {
                          backgroundColor: sendBackground,
                          borderColor: showsStopAction && !isChatSkin ? colors.border.main : "transparent",
                          opacity: submittingPrompt || isActiveSessionStopping ? 0.65 : 1,
                        },
                      ]}
                      onPress={showsStopAction ? handleStop : sendMessage}
                      disabled={!pocketAvailable || submittingPrompt || isActiveSessionStopping || (!showsStopAction && !canSendPrompt)}
                      activeOpacity={0.8}
                    >
                      {showsStopAction
                        ? isChatSkin
                          ? <View style={styles.skinStopIcon} />
                          : <Square size={18} color="#ef4444" strokeWidth={2.5} fill="#ef4444" />
                        : <SendIcon size={isChatSkin ? 20 : 18} color={canSendPrompt ? "#FFFFFF" : colors.fg.subtle} />}
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

            </Animated.View>
            </GestureDetector>
            ) : null}


            </View>

            </>}
            {showScrollToBottom && hasContent ? (
              <Animated.View
                entering={ZoomIn.duration(180)}
                exiting={ZoomOut.duration(140)}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  bottom: messageSelection ? 70 : isVoiceMode ? 68 : composerBottomOffset + 18,
                  alignItems: "center",
                  zIndex: 100,
                }}
              >
                <Pressable
                  onPress={() => {
                    isNearBottomRef.current = true;
                    keepBottomOnResizeRef.current = true;
                    pendingHistoryOffsetRef.current = null;
                    clearScheduledScroll();
                    setShowScrollToBottom(false);
                    messagesListRef.current?.scrollToEnd({ animated: true });
                  }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  pointerEvents="box-only"
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    borderRadius: 8,
                    backgroundColor: colors.bg.raised,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.border.secondary,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <ArrowDownIcon size={16} color={colors.fg.muted} />
                  <Text style={{ color: colors.fg.muted, fontSize: 12, fontFamily: fonts.sans.regular }}>{t('aiPanel.scrollToBottom')}</Text>
                </Pressable>
              </Animated.View>
            ) : null}

            {/* Voice Capsule */}
            {isVoiceMode && !messageSelection && (
              <View
                style={{
                  backgroundColor: colors.bg.raised,
                  borderRadius: 10,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.fg.disabled,
                  paddingHorizontal: 6,
                  paddingVertical: 4,
                  marginHorizontal: 8,
                  marginBottom: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  minHeight: 44,
                }}
              >
                {/* Cancel */}
                <TouchableOpacity
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: colors.bg.base,
                  }}
                  onPress={cancelVoiceMode}
                  disabled={isVoiceBusy}
                  activeOpacity={0.7}
                >
                  <X size={16} color={colors.fg.default} />
                </TouchableOpacity>

                {/* Waveform */}
                <View
                  style={{
                    flex: 1,
                    height: 32,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 6,
                    gap: 2,
                  }}
                >
                  {voiceWave.map((level, idx) => {
                    const activeLevel = Math.max(0, (level - VOICE_WAVE_IDLE_LEVEL) / (1 - VOICE_WAVE_IDLE_LEVEL));
                    const barHeight = VOICE_WAVE_DOT_SIZE + activeLevel * VOICE_WAVE_MAX_EXTRA_HEIGHT;
                    return (
                      <View
                        key={`voice-wave-${idx}`}
                        style={{
                          width: VOICE_WAVE_DOT_SIZE,
                          height: barHeight,
                          borderRadius: 9999,
                          backgroundColor: colors.fg.default,
                        }}
                      />
                    );
                  })}
                </View>

                {/* Timer */}
                <Text style={{ color: colors.fg.muted, fontFamily: fonts.mono.medium, fontSize: 13, marginRight: 10, marginLeft: 2 }}>
                  {formatVoiceDuration(voiceDurationMs)}
                </Text>

                {/* Send */}
                <TouchableOpacity
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: colors.accent.default,
                    borderWidth: 0.5,
                    borderColor: colors.border.secondary,
                  }}
                  onPress={sendVoiceMode}
                  disabled={isVoiceBusy}
                  activeOpacity={0.7}
                >
                  {isVoiceBusy ? (
                    <Animated.View style={voiceBusySpinStyle}>
                      <LoaderCircle size={18} color={'#ffffff'} strokeWidth={2} />
                    </Animated.View>
                  ) : (
                    <Check size={18} color={'#ffffff'} strokeWidth={2.5} />
                  )}
                </TouchableOpacity>
              </View>
            )}

            <AttachmentSheet
              visible={showAttachMenu}
              onClose={() => setShowAttachMenu(false)}
              onAfterClose={openQueuedPicker}
              onGallery={() => queueAttachmentPicker(handleAttachGallery)}
              onCamera={() => queueAttachmentPicker(handleAttachCamera)}
              onFile={() => queueAttachmentPicker(handleAttachFile)}
              colors={colors}
              fonts={fonts}
            />

            <ConfigureSheet
              visible={activeSheet === "configure"}
              backend={activeBackend}
              modelOptions={tuningModels}
              selectedModelId={effectiveModel}
              onSelectModel={selectModel}
              onClose={closeComposerSheet}
              colors={colors}
              fonts={fonts}
            />

            <TuneSheet
              visible={activeSheet === "tune"}
              onClose={closeComposerSheet}
              backend={activeBackend}
              pocket={!!pocketServer}
              agents={agents}
              selectedAgent={selectedAgent}
              onAgentChange={selectAgent}
              reasoningEffort={selectedReasoning}
              onReasoningChange={changeReasoning}
              reasoningOptions={reasoningOptions}
              speed={codexSpeed}
              onSpeedChange={setCodexSpeed}
              speedOptions={codexSpeedOptions}
              permissionMode={selectedPermission}
              permissionOptions={permissionOptions}
              onPermissionChange={selectPermission}
              colors={colors}
              fonts={fonts}
            />

          </View>
        )}
      </View>
      {isActive && !isDrawerOpen && activeSheet === "popover" && (
        <TurnOptionsPopover
          initialPage={popoverPage}
          bottom={composerBottomOffset + 18}
          onClose={closeComposerSheet}
          reasoning={{
            efforts: reasoningOptions.filter(option => option.id !== ""),
            value: selectedReasoning,
            defaultEffort,
            onSelect: changeReasoning,
            onReset: resetEffort,
          }}
          model={{
            name: selectedModelNameFull,
            options: tuningModels,
            value: effectiveModel,
            onSelect: selectChatSkinModel,
          }}
          permission={activeBackend === "codex" ? {
            options: permissionOptions,
            value: selectedPermission,
            onSelect: selectPermission,
          } : undefined}
          extraOptions={[
            ...(!pocketServer && agents.length > 1 ? [{
              id: "mode",
              label: t("aiPanel.configureMode"),
              options: agents.map(agent => ({ id: agent.id, label: agent.name })),
              value: selectedAgent,
              onSelect: selectAgent,
            }] : []),
            ...(codexSpeedOptions.length > 1 ? [{
              id: "speed",
              label: t("aiPanel.configureSpeed"),
              options: codexSpeedOptions,
              value: codexSpeed,
              onSelect: setCodexSpeed,
            }] : []),
          ]}
        />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  selectionRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderRadius: 12, marginVertical: 2 },
  selectionCheck: { width: 20, height: 20, borderWidth: 1, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  selectionBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 4, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  selectionAction: { paddingHorizontal: 8, minHeight: 44, justifyContent: "center" },
  // Backend picker dialog
  backendDialogOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  backendDialogCard: {
    width: "100%",
    maxWidth: 340,
    padding: 20,
  },
  backendDialogTitle: {
    fontSize: 18,
    marginBottom: 4,
  },
  backendDialogSubtitle: {
    fontSize: 13,
    marginBottom: 4,
  },
  backendOption: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },

  // Tab styles
  tab: {
    height: 33,
    marginTop: 1,
    marginBottom: 12,
    paddingLeft: 8,
    paddingRight: 6,
    borderWidth: 0.7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  divider: {
    position: "absolute",
    right: -2,
    width: 1,
    height: 20,
    top: 7,
  },
  tabTitle: {
    fontSize: 13,
    flex: 1,
  },
  closeButton: {
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },

  skinMenuButton: { width: 42, height: 42 },
  skinWelcome: { justifyContent: "center", paddingTop: 0, paddingBottom: 24 },
  skinWelcomeIcon: { width: 58, height: 58, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  skinUserBubble: { maxWidth: "88%", paddingHorizontal: 15, paddingVertical: 10 },
  skinAssistantMessage: { marginVertical: 12 },
  skinComposer: { marginHorizontal: 12, paddingHorizontal: 12, marginBottom: 10 },
  skinComposerBottomBar: { marginTop: 4 },
  skinInput: { minHeight: 34, paddingVertical: 5, paddingHorizontal: 8 },
  skinExpandedTools: { flex: 1, minWidth: 36 },
  attachmentButtonWidth: { width: 28 },
  skinAttachmentButton: { width: 28, minHeight: 36, alignSelf: "flex-start", alignItems: "center", justifyContent: "center" },
  localPromptStatus: { alignItems: "flex-end", maxWidth: "85%", gap: 2 },
  skinTuneButton: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 175, minHeight: 36, paddingHorizontal: 6 },
  skinSendButton: { width: 34, height: 34, borderRadius: 17, borderWidth: 0 },
  skinStopIcon: { width: 10, height: 10, borderRadius: 2, backgroundColor: "#FFFFFF" },
  attachmentStrip: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 5 },
  attachmentPreview: { alignSelf: "flex-start", maxWidth: 235 },
  attachmentThumbnail: { width: 88, height: 88, borderRadius: 10 },
  attachmentFile: {
    flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 10,
    paddingVertical: 11, paddingRight: 42, borderRadius: 10,
  },
  removeAttachment: {
    position: "absolute", right: 4, top: 4, width: 28, height: 28,
    zIndex: 2, elevation: 2, borderRadius: 14, alignItems: "center", justifyContent: "center",
  },

  // Logo
  logoContainer: {
    flex: 1,
    justifyContent: "flex-start",
    alignItems: "center",
    paddingTop: "30%",
  },
  logoWrapper: {
    position: "relative",
  },
  logo: {
    width: 320,
    height: 80,
  },
  headerMenuWrapper: {
    position: "relative",
    marginLeft: 2,
  },
  headerMenuButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  promptButtonsContainer: {
    marginTop: 24,
    width: 320,
    gap: 8,
  },
  promptButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
    borderWidth: 0.5,
  },
  promptButtonText: {
    fontSize: 11,
  },

  // Message styles
  userBubble: {
    maxWidth: "85%",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  assistantMessage: {
    alignSelf: "stretch",
    marginVertical: 7,
    paddingVertical: 4,
  },
  messagePartSpacingLoose: {
    marginTop: 10,
  },
  messagePartSpacingTight: {
    marginTop: 0,
  },
  messagePartSpacingGroups: {
    marginTop: 0,
  },
  commandGroupContainer: {
  },
  commandGroupHeader: {
    marginHorizontal: -4,
    paddingHorizontal: 4,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderRadius: 10,
  },
  commandGroupHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  commandGroupIconFrame: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 0.4,
    borderRadius: 6,
    flexShrink: 0,
  },
  commandGroupBody: {
    marginTop: 4,
  },
  explorationGroupBody: {
    marginTop: 4,
  },
  groupListRowWrap: {
  },
  groupListRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },

  // Reasoning
  reasoningContainer: {
    marginVertical: 0,
  },
  activityContainer: {
    marginVertical: 1,
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 4,
    paddingHorizontal: 2,
    minHeight: 26,
  },
  activityDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 7,
    flexShrink: 0,
  },
  activityCopy: {
    flex: 1,
    minWidth: 0,
  },
  activityTitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  activityPreview: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 1,
  },
  activityDetail: {
    padding: 9,
    marginLeft: 15,
    marginTop: 3,
  },
  activityDetailText: {
    fontSize: 11,
    lineHeight: 16,
  },
  reasoningHeader: {
  },
  reasoningHeaderLeft: {
  },
  reasoningBody: {
    padding: 10,
    borderWidth: 1,
    marginTop: 4,
    marginBottom: 4,
    marginHorizontal: -4,
  },

  // Step
  stepContainer: {
    marginVertical: 0,
  },
  stepContent: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },

  // Token chips
  tokenRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginVertical: 6,
  },
  tokenChip: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
  },

  // Error message
  errorMessage: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    marginVertical: 4,
    borderLeftWidth: 3,
  },
  thinkingMessage: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 2,
    paddingVertical: 4,
    marginVertical: 7,
  },
  thinkingText: {
    fontSize: 13,
    letterSpacing: 0.1,
  },

  composerBottomBar: {
    position: "relative",
    minHeight: 30,
    marginTop: 10,
    paddingLeft: 0,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    overflow: "hidden",
  },
  composerStatusText: {
    marginTop: 8,
    marginRight: 2,
    alignSelf: "flex-end",
    fontSize: 11,
  },
  composerRowOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
  },
  modeIndicator: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },
  modelButton: {
    minWidth: 52,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 1.5,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    overflow: "hidden",
  },
  modelText: {
    fontSize: 12,
    flexShrink: 1,
    minWidth: 0,
  },

  // Action buttons
  actionButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },

  // Input styles
  inputContainer: {
    marginHorizontal: 8,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inputWrapper: {
    alignItems: "stretch",
    paddingHorizontal: 0,
    paddingVertical: 0,
    justifyContent: "center",
    minHeight: 44,
    overflow: "hidden",
    position: "relative",
  },
  composerLayer: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  voiceComposerOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 3,
    justifyContent: "center",
  },
  voiceComposerInner: {
    flex: 1,
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 8,
  },
  input: {
    fontSize: 14,
    paddingVertical: 6,
    paddingHorizontal: 10,
    maxHeight: 160,
  },
  voicePreview: {
    minHeight: 52,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 8,
  },
  equalizerTrack: {
    width: "100%",
    height: 40,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 0.5,
    backgroundColor: "transparent",
    paddingHorizontal: 0,
  },
  equalizerBar: {
    width: VOICE_WAVE_DOT_SIZE,
    height: VOICE_WAVE_DOT_SIZE,
    borderRadius: 9999,
  },
  sendButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  voiceControlButton: {
    width: 34,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 0,
  },
  voicePillRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  voicePillBtn: {
    width: 36,
    height: 36,
    borderRadius: 9999,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  voicePillWave: {
    flex: 1,
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    gap: 2,
  },

  // Picker sheet
  sheetBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  sheetContainer: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 0,
    height: "55%",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 14,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalContent: {
    width: "100%",
    maxWidth: 400,
    padding: 20,
    borderWidth: 1,
  },
  permissionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  permissionSheetPrimaryButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  permissionSheetSecondaryButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
