import PluginBottomBar from "@/components/PluginBottomBar";
import { radius, typography } from "@/constants/themes";
import { useConnection } from "@/contexts/ConnectionContext";
import { useSessionRegistry } from "@/contexts/SessionRegistry";
import type { SessionItem } from "@/contexts/SessionRegistry";
import { useTheme } from "@/contexts/ThemeContext";
import { useApi, FileEntry } from "@/hooks/useApi";
import { gPI } from "@/plugins";
import { usePlugins } from "@/plugins/context";
import {
  clearPendingPocketSession,
  pocketConnectionId,
  pocketConnectionLabel,
  pocketSessionStatus,
  pocketThreadSession,
  listPocketThreads,
  setPendingPocketSession,
} from "@/lib/pocket-connections";
import InfoSheet from "@/components/InfoSheet";
import InputModal from "@/components/InputModal";
import { DrawerContentComponentProps, useDrawerStatus } from "@react-navigation/drawer";
import * as Haptics from "expo-haptics";
import { useTranslation } from "react-i18next";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import {
  ChevronDown,
  ChevronRight,
  Check,
  CopyMinus,
  File,
  Folder,
  FolderOpen,
  HelpCircle,
  Home,
  LoaderCircle,
  MessageCircle,
  PencilLine,
  RefreshCw,
  Search,
  Settings,
  Server,
  Trash,
  X,
} from "lucide-react-native";
import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Alert,
  Animated,
  Easing,
  Image,
  InteractionManager,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

function SpinningLoader({ color, opacity = 1, size = 18 }: { color: string; opacity?: number; size?: number }) {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, [rotation]);

  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

  return (
    <Animated.View style={{ transform: [{ rotate }], opacity }}>
      <LoaderCircle size={size} color={color} strokeWidth={2} />
    </Animated.View>
  );
}

const HIDE_SIDEBAR_SESSION_PLUGIN_IDS = new Set([
  "git",
  "ports",
  "processes",
  "http",
  "monitor",
  "tools",
]);

const SESSIONS_LIMIT = 5;

type EditorTreeNode = {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: EditorTreeNode[];
};

type TreeListItem = {
  node: EditorTreeNode;
  depth: number;
};

const sortEntries = (entries: FileEntry[]) => {
  return [...entries].sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "directory" ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
};

const toEditorTreeNodes = (entries: FileEntry[], parentPath: string): EditorTreeNode[] => {
  return sortEntries(entries).map((entry) => ({
    name: entry.name,
    type: entry.type,
    path: parentPath === "." ? entry.name : `${parentPath}/${entry.name}`,
    children: entry.type === "directory" ? [] : undefined,
  }));
};

const attachChildrenAtPath = (
  nodes: EditorTreeNode[],
  targetPath: string,
  children: EditorTreeNode[]
): EditorTreeNode[] => {
  return nodes.map((node) => {
    if (node.path === targetPath && node.type === "directory") {
      return { ...node, children };
    }

    if (!node.children || node.children.length === 0) {
      return node;
    }

    return {
      ...node,
      children: attachChildrenAtPath(node.children, targetPath, children),
    };
  });
};

const flattenTree = (
  nodes: EditorTreeNode[],
  expandedPaths: Set<string>,
  depth = 0
): TreeListItem[] => {
  const result: TreeListItem[] = [];

  for (const node of nodes) {
    result.push({ node, depth });
    if (node.type === "directory" && expandedPaths.has(node.path) && node.children?.length) {
      result.push(...flattenTree(node.children, expandedPaths, depth + 1));
    }
  }

  return result;
};

function TreeIcon({
  node,
  isExpanded,
  colors,
}: {
  node: EditorTreeNode;
  isExpanded: boolean;
  colors: any;
}) {
  if (node.type === "directory") {
    return isExpanded
      ? <FolderOpen size={16} color={colors.accent.default} strokeWidth={2} />
      : <Folder size={16} color={colors.accent.default} strokeWidth={2} />;
  }

  return <File size={16} color={colors.fg.muted} strokeWidth={2} />;
}

function SessionFileIcon({
  fileName: _fileName,
  colors,
}: {
  fileName: string;
  colors: any;
}) {
  return <File size={15} color={colors.fg.muted} strokeWidth={2} />;
}

export default function DrawerContent(props: DrawerContentComponentProps) {
  const { colors, fonts, isDark, chatSkin } = useTheme();
  const {
    status, disconnect, pocketServer, activeConnectionId, sessionCode,
    getPairedSessions, resumeSession,
  } = useConnection();
  const { fs } = useApi();
  const { t } = useTranslation();
  const {
    activeTabId: activePluginTabId,
    openTabs,
    getPlugin,
    openTab,
    setActiveTab,
    drawerContentVariant,
    conversationScope,
    setDrawerContentVariant,
  } = usePlugins();
  const { registry } = useSessionRegistry();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [expandedBackends, setExpandedBackends] = useState<Set<string>>(new Set());
  const [loadingBackends, setLoadingBackends] = useState<Set<string>>(new Set());
  const [editorTree, setEditorTree] = useState<EditorTreeNode[]>([]);
  const [expandedEditorDirs, setExpandedEditorDirs] = useState<Set<string>>(new Set());
  const [loadedEditorDirs, setLoadedEditorDirs] = useState<Set<string>>(new Set());
  const [loadingEditorDirs, setLoadingEditorDirs] = useState<Set<string>>(new Set());
  const [editorTreeError, setEditorTreeError] = useState<string | null>(null);
  const [selectedSessionAction, setSelectedSessionAction] = useState<SessionItem | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [connectionSessions, setConnectionSessions] = useState<Record<string, SessionItem[]>>({});
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [pairedConnections, setPairedConnections] = useState<{ id: string; label: string; root: string; origin: string; paired: any }[]>([]);
  const connectionLoadGenerationRef = useRef(0);
  const [renameSessionTarget, setRenameSessionTarget] = useState<SessionItem | null>(null);
  const [pendingRenameSessionTarget, setPendingRenameSessionTarget] = useState<SessionItem | null>(null);
  const inputRef = useRef<TextInput>(null);
  const pendingNavigationRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interactionHandleRef = useRef<{ cancel?: () => void } | null>(null);

  const handleViewAll = useCallback((backend: string) => {
    setLoadingBackends((prev) => new Set(prev).add(backend));
    setTimeout(() => {
      setLoadingBackends((prev) => { const next = new Set(prev); next.delete(backend); return next; });
      setExpandedBackends((prev) => new Set(prev).add(backend));
    }, 400);
  }, []);

  const isConnected = status === "connected";
  const drawerStatus = useDrawerStatus();

  const handleCancelSearch = () => {
    setSearch("");
    setSearchFocused(false);
    Keyboard.dismiss();
    inputRef.current?.blur();
  };

  useEffect(() => {
    if (drawerStatus === "closed") {
      handleCancelSearch();
      setExpandedBackends(new Set());
      setLoadingBackends(new Set());
      setDrawerContentVariant("default");
    }
  }, [drawerStatus, setDrawerContentVariant]);

  useEffect(() => {
    return () => {
      if (pendingNavigationRef.current) {
        clearTimeout(pendingNavigationRef.current);
      }
      interactionHandleRef.current?.cancel?.();
    };
  }, []);

  // Find active plugin id
  const activePlugin = openTabs.find((t) => t.id === activePluginTabId);
  const activePluginId = activePlugin?.pluginId ?? null;

  // Get sessions for the active plugin — reads live from useState registry
  // For explorer, show editor's open files instead (explorer has no sessions)
  const effectivePluginId = activePluginId === 'explorer' ? 'editor' : activePluginId;
  const reg = effectivePluginId ? (registry[effectivePluginId] ?? null) : null;
  const sessions = reg?.sessions ?? [];
  const activeSessionId = reg?.activeSessionId ?? null;

  const filteredSessions = [...sessions].reverse().filter((s) =>
    s.title.toLowerCase().includes(search.toLowerCase())
  );

  // Group sessions by backend for AI plugin; flat list for other plugins
  const isAiPlugin = effectivePluginId === 'ai';
  type SessionGroup = { key: string; label: string; sessions: SessionItem[] };
  // Pocket sessions are rendered from their host's directory group below.
  // Excluding their registry copy here prevents the active thread from
  // appearing once under "Codex" and again under the host name.
  const localSessions = selectedConnectionId
    ? []
    : filteredSessions.filter((session) =>
        !session.connectionId || !pairedConnections.some((connection) => connection.id === session.connectionId)
      );
  const visibleConnections = selectedConnectionId
    ? pairedConnections.filter(connection => connection.id === selectedConnectionId)
    : pairedConnections;
  const sessionGroups: SessionGroup[] = isAiPlugin
    ? (() => {
        const opencode = localSessions.filter((s) => !s.backend || s.backend === 'opencode');
        const codex = localSessions.filter((s) => s.backend === 'codex');
        const groups: SessionGroup[] = [];
        if (opencode.length > 0) groups.push({ key: 'local:opencode', label: 'OpenCode', sessions: opencode });
        if (codex.length > 0) groups.push({ key: 'local:codex', label: 'Codex', sessions: codex });
        for (const connection of visibleConnections) {
          // The active host has a live registry entry for every open tab. Use
          // that entry instead of a separate copy of the Pocket directory, and
          // overlay its current title and turn status on the directory item.
          const registered = connection.id === activeConnectionId
            ? new Map(
                filteredSessions
                  .filter((session) => session.connectionId === connection.id && !!session.sessionId)
                  .map((session) => [session.sessionId!, session] as const),
              )
            : null;
          const remote = (connectionSessions[connection.id] || [])
            .filter((session) => session.title.toLowerCase().includes(search.toLowerCase()))
            .map((session) => registered?.get(session.sessionId!) ?? session)
            .filter((session, index, items) =>
              items.findIndex((candidate) => candidate.sessionId === session.sessionId) === index
            );
          if (registered) {
            for (const session of registered.values()) {
              if (!remote.some((item) => item.sessionId === session.sessionId)) remote.push(session);
            }
            remote.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          }
          if (remote.length > 0) {
            groups.push({ key: `pocket:${connection.id}`, label: connection.label, sessions: remote });
          }
        }
        return groups;
      })()
    : filteredSessions.length > 0
    ? [{ key: 'default', label: '', sessions: filteredSessions }]
    : [];

  const selectedConnection = selectedConnectionId
    ? pairedConnections.find(connection => connection.id === selectedConnectionId) ?? null
    : null;
  const connectionFilterLabel = selectedConnection?.label ?? t('drawer.allConnections');
  const hasVisibleSessions = sessionGroups.some(group => group.sessions.length > 0);

  const pluginDef = effectivePluginId ? getPlugin(effectivePluginId) : null;
  const pluginName = pluginDef?.name ?? t('drawer.sessionsDefault');
  const shouldHideSearchAndSessions = effectivePluginId
    ? HIDE_SIDEBAR_SESSION_PLUGIN_IDS.has(effectivePluginId)
    : false;

  const isChatSkin = chatSkin === "gpt" && effectivePluginId === "ai";

  const refreshConnections = useCallback(async () => {
    const generation = ++connectionLoadGenerationRef.current;
    setConnectionsLoading(true);
    try {
      const paired = await getPairedSessions();
      const pocketConnections = paired
        .filter(item => !!item.pocketOrigin)
        .map(item => {
          const origin = item.pocketOrigin!;
          const root = item.root || '';
          return {
            id: pocketConnectionId(origin, root),
            label: pocketConnectionLabel({ origin, root }),
            root,
            origin,
            paired: item,
          };
        });
      if (generation !== connectionLoadGenerationRef.current) return;
      setPairedConnections(pocketConnections);
      const results = await Promise.allSettled(pocketConnections.map(async connection => {
        const threads = await listPocketThreads({ origin: connection.origin, token: connection.paired.sessionPassword });
        return threads.map(thread => {
          const session = pocketThreadSession(thread);
          return {
            id: `${connection.id}:${thread.id}`,
            sessionId: thread.id,
            connectionId: connection.id,
            connectionLabel: connection.label,
            title: session.title,
            backend: 'codex',
            status: pocketSessionStatus(thread),
            updatedAt: session.time?.updated ?? 0,
          } satisfies SessionItem;
        });
      }));
      if (generation !== connectionLoadGenerationRef.current) return;
      const nextSessions: Record<string, SessionItem[]> = {};
      const nextErrors: Record<string, string> = {};
      results.forEach((result, index) => {
        const connection = pocketConnections[index];
        if (result.status === 'fulfilled') {
          nextSessions[connection.id] = [...result.value]
            .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
        } else {
          nextErrors[connection.id] = result.reason instanceof Error ? result.reason.message : t('drawer.connectionUnavailable');
        }
      });
      setConnectionSessions(nextSessions);
      setConnectionErrors(nextErrors);
    } finally {
      if (generation === connectionLoadGenerationRef.current) setConnectionsLoading(false);
    }
  }, [getPairedSessions, t]);

  useEffect(() => {
    if (drawerStatus === 'open' && effectivePluginId === 'ai') {
      void refreshConnections();
    }
  }, [drawerStatus, effectivePluginId, refreshConnections, activeConnectionId]);

  const handleSessionPress = (id: string) => {
    // If viewing editor sessions from explorer tab, switch to editor first
    if (activePluginId === 'explorer') {
      openTab('editor');
    }
    reg?.onSessionPress(id);
    props.navigation.closeDrawer();
  };

  const handleConnectionSessionPress = async (connectionId: string, sessionId: string) => {
    const connection = pairedConnections.find(item => item.id === connectionId);
    if (!connection) return;
    setPendingPocketSession(connectionId, sessionId);
    try {
      await resumeSession(connection.paired);
      props.navigation.closeDrawer();
    } catch (error) {
      clearPendingPocketSession();
      Alert.alert(
        t('drawer.connectionUnavailable'),
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const handleSessionClose = (id: string) => {
    if (effectivePluginId !== "ai") {
      reg?.onSessionClose?.(id);
      return;
    }

    Alert.alert(
      t('drawer.deleteSessionTitle'),
      t('drawer.deleteSessionDesc'),
      [
        { text: t('common.cancel'), style: "cancel" },
        {
          text: t('common.delete'),
          style: "destructive",
          onPress: () => reg?.onSessionClose?.(id),
        },
      ],
    );
  };

  const handleSessionRenameStart = (id: string, currentTitle: string) => {
    if (!reg?.onSessionRename) return;
    const target = sessions.find((session) => session.id === id);
    if (!target) return;
    setRenameSessionTarget({ ...target, title: currentTitle });
  };

  const hideCreateButton = activePluginId === 'editor' || activePluginId === 'explorer';

  const handleCreate = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    reg?.onCreateSession();
    props.navigation.closeDrawer();
  };

  const closeDrawerThen = useCallback((action: () => void) => {
    if (pendingNavigationRef.current) {
      clearTimeout(pendingNavigationRef.current);
      pendingNavigationRef.current = null;
    }
    interactionHandleRef.current?.cancel?.();

    props.navigation.closeDrawer();
    interactionHandleRef.current = InteractionManager.runAfterInteractions(() => {
      pendingNavigationRef.current = setTimeout(() => {
        pendingNavigationRef.current = null;
        action();
      }, 0);
    });
  }, [props.navigation]);

  const handleHomePress = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    Alert.alert(
      t('drawer.goHomeTitle'),
      t('drawer.goHomeDesc'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.home'),
          style: 'destructive',
          onPress: () => {
            closeDrawerThen(() => {
              router.replace("/auth");
              if (isConnected) disconnect();
            });
          },
        },
      ]
    );
  };

  const handleSettings = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    closeDrawerThen(() => {
      router.push("/settings" as any);
    });
  };

  const handleHelp = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    closeDrawerThen(() => {
      router.push("/help" as any);
    });
  };

  const handleFeedback = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    closeDrawerThen(() => {
      router.push("/feedback" as any);
    });
  };

  const loadEditorDirectory = useCallback(async (dirPath: string) => {
    setLoadingEditorDirs((prev) => {
      const next = new Set(prev);
      next.add(dirPath);
      return next;
    });

    try {
      const entries = await fs.list(dirPath);
      const children = toEditorTreeNodes(entries, dirPath);

      if (dirPath === ".") {
        setEditorTree(children);
      } else {
        setEditorTree((prev) => attachChildrenAtPath(prev, dirPath, children));
      }

      setLoadedEditorDirs((prev) => {
        const next = new Set(prev);
        next.add(dirPath);
        return next;
      });
      setEditorTreeError(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : t('drawer.failedLoadFiles');
      setEditorTreeError(message);
    } finally {
      setLoadingEditorDirs((prev) => {
        const next = new Set(prev);
        next.delete(dirPath);
        return next;
      });
    }
  }, [fs]);

  useEffect(() => {
    if (drawerStatus !== "open" || drawerContentVariant !== "editor-files") {
      return;
    }
    if (loadedEditorDirs.has(".")) {
      return;
    }
    void loadEditorDirectory(".");
  }, [drawerContentVariant, drawerStatus, loadEditorDirectory, loadedEditorDirs]);

  const handleEditorDirectoryToggle = useCallback((dirPath: string) => {
    const isExpanded = expandedEditorDirs.has(dirPath);
    if (isExpanded) {
      setExpandedEditorDirs((prev) => {
        const next = new Set(prev);
        next.delete(dirPath);
        return next;
      });
      return;
    }

    setExpandedEditorDirs((prev) => {
      const next = new Set(prev);
      next.add(dirPath);
      return next;
    });

    if (!loadedEditorDirs.has(dirPath) && !loadingEditorDirs.has(dirPath)) {
      void loadEditorDirectory(dirPath);
    }
  }, [expandedEditorDirs, loadedEditorDirs, loadingEditorDirs, loadEditorDirectory]);

  const handleEditorFileOpen = useCallback(async (filePath: string) => {
    setDrawerContentVariant("default");
    openTab("editor");
    props.navigation.closeDrawer();
    void gPI.editor.openFile(filePath).catch((error) => {
      const message = error instanceof Error ? error.message : t('drawer.failedOpenFile');
      Alert.alert(t('common.error'), message);
    });
  }, [openTab, props.navigation, setDrawerContentVariant]);

  const drawerNavigation = chatSkin === "gpt" || conversationScope ? (
    <PluginBottomBar
      placement="drawer"
      openTab={openTab}
      setActiveTab={setActiveTab}
      onNavigate={() => {
        setDrawerContentVariant("default");
        props.navigation.closeDrawer();
      }}
    />
  ) : null;

  const visibleEditorTree = flattenTree(editorTree, expandedEditorDirs);

  if (drawerContentVariant === "editor-files") {
    const isRootLoading = loadingEditorDirs.has(".") && editorTree.length === 0;
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg.base }}>
        <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
          {drawerNavigation}
          <View style={styles.editorFilesHeader}>
            <Text style={[styles.editorFilesTitle, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
              {t('common.files')}
            </Text>
            <View style={styles.editorFilesHeaderActions}>
              <TouchableOpacity
                onPress={() => {
                  setDrawerContentVariant("default");
                  openTab("explorer");
                  props.navigation.closeDrawer();
                }}
                activeOpacity={0.7}
                style={styles.editorFilesHeaderButton}
              >
                <Folder size={16} color={colors.fg.muted} strokeWidth={2} style={{ opacity: 0.9 }} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setLoadedEditorDirs(new Set());
                  setExpandedEditorDirs(new Set());
                  setEditorTree([]);
                  void loadEditorDirectory(".");
                }}
                activeOpacity={0.7}
                style={styles.editorFilesHeaderButton}
              >
                <RefreshCw size={16} color={colors.fg.muted} strokeWidth={2} style={{ opacity: 0.9 }} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setExpandedEditorDirs(new Set())}
                activeOpacity={0.7}
                style={styles.editorFilesHeaderButton}
              >
                <CopyMinus size={16} color={colors.fg.muted} strokeWidth={2} style={{ opacity: 0.9 }} />
              </TouchableOpacity>
            </View>
          </View>
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: colors.border.secondary,
              marginTop: 3,
              marginBottom: 8,
            }}
          />

          {isRootLoading ? (
            <View style={[styles.emptyState, { paddingTop: 32 }]}>
              <SpinningLoader color={colors.fg.muted} opacity={0.6} />
              <Text style={[styles.emptyText, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                {t('drawer.loadingFiles')}
              </Text>
            </View>
          ) : editorTreeError ? (
            <View style={[styles.emptyState, { paddingTop: 32 }]}>
              <Text style={[styles.emptyText, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                {editorTreeError}
              </Text>
            </View>
          ) : visibleEditorTree.length === 0 ? (
            <View style={[styles.emptyState, { paddingTop: 32 }]}>
              <Text style={[styles.emptyText, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                {t('drawer.noFilesFound')}
              </Text>
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator keyboardDismissMode="on-drag">
              {visibleEditorTree.map(({ node, depth }) => {
                const isDir = node.type === "directory";
                const isExpanded = expandedEditorDirs.has(node.path);
                const isLoading = loadingEditorDirs.has(node.path);
                return (
                  <TouchableOpacity
                    key={node.path}
                    onPress={() => {
                      if (isDir) {
                        handleEditorDirectoryToggle(node.path);
                        return;
                      }
                      void handleEditorFileOpen(node.path);
                    }}
                    activeOpacity={0.7}
                    style={[
                      styles.editorTreeRow,
                      {
                        paddingLeft: 14 + depth * 14,
                      },
                    ]}
                  >
                    {isDir ? (
                      <View style={styles.editorTreeChevron}>
                        {isExpanded
                          ? <ChevronDown size={14} color={colors.fg.subtle} strokeWidth={2} />
                          : <ChevronRight size={14} color={colors.fg.subtle} strokeWidth={2} />
                        }
                      </View>
                    ) : (
                      <View style={styles.editorTreeChevron} />
                    )}

                    <View style={styles.editorTreeIcon}>
                      <TreeIcon node={node} isExpanded={isExpanded} colors={colors} />
                    </View>

                    <Text
                      numberOfLines={1}
                      style={[styles.editorTreeLabel, { color: colors.fg.default, fontFamily: fonts.sans.regular }]}
                    >
                      {node.name}
                    </Text>

                    {isLoading ? <SpinningLoader color={colors.fg.subtle} opacity={0.7} size={12} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
        </SafeAreaView>
      </View>
    );
  }

  const SessionContainer = drawerNavigation ? ScrollView : View;
  const scrollProps = drawerNavigation ? {
    keyboardShouldPersistTaps: "handled" as const,
    keyboardDismissMode: "on-drag" as const,
  } : {};
  const sessionList = (
    <>
      {sessionGroups.map((group) => (
        <View key={group.key} style={styles.sessionGroup}>
          {group.label ? (
            <Text style={[styles.groupLabel, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
              {group.label}
            </Text>
          ) : null}
          {(() => {
            const isExpanded = expandedBackends.has(group.key);
            const isLoading = loadingBackends.has(group.key);
            const limited = isAiPlugin && !isExpanded && !search
              ? group.sessions.slice(0, SESSIONS_LIMIT)
              : group.sessions;
            const hasMore = isAiPlugin && !isExpanded && !search && group.sessions.length > SESSIONS_LIMIT;
            return (
              <>
                {limited.map((item) => {
                  const isActive = item.connectionId
                    ? item.connectionId === activeConnectionId && item.sessionId === activeSessionId
                    : !selectedConnectionId && item.id === activeSessionId;
                  const sessionStatus = item.status ?? "completed";
                  const statusColor = sessionStatus === "running"
                    ? colors.accent.default
                    : sessionStatus === "error"
                      ? colors.git.deleted
                      : colors.fg.subtle;
                  const statusLabel = sessionStatus === "running"
                    ? t("drawer.sessionStatusRunning")
                    : sessionStatus === "error"
                      ? t("drawer.sessionStatusError")
                      : t("drawer.sessionStatusCompleted");
                  const rawFileName = item.title.endsWith(" *")
                    ? item.title.slice(0, -2)
                    : item.title;
                  const showEditorFileIcon = effectivePluginId === "editor";
                  return (
                    <TouchableOpacity
                      key={item.id}
                      onPress={() => item.connectionId && item.sessionId
                        ? void handleConnectionSessionPress(item.connectionId, item.sessionId)
                        : handleSessionPress(item.id)}
                      onLongPress={() => setSelectedSessionAction(item)}
                      activeOpacity={0.7}
                      style={[
                        styles.sessionItem,
                        isChatSkin && styles.chatSkinSession,
                        {
                          backgroundColor: isActive ? colors.bg.raised : "transparent",
                        },
                      ]}
                    >
                      {showEditorFileIcon ? (
                        <View style={styles.sessionFileIconWrap}>
                          <SessionFileIcon fileName={rawFileName} colors={colors} />
                        </View>
                      ) : null}
                      <View style={styles.sessionText}>
                        <Text
                          style={[styles.sessionTitle, { color: colors.fg.default, fontFamily: fonts.sans.regular, opacity: isActive ? 1 : 0.8 }]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        {isAiPlugin ? (
                          <View style={styles.sessionStatusRow}>
                            {sessionStatus === "running" ? (
                              <SpinningLoader color={statusColor} opacity={0.85} size={10} />
                            ) : (
                              <View style={[styles.sessionStatusDot, { backgroundColor: statusColor }]} />
                            )}
                            <Text
                              style={[styles.sessionStatusText, { color: statusColor, fontFamily: fonts.sans.regular }]}
                              numberOfLines={1}
                            >
                              {statusLabel}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
                {isLoading && (
                  <View style={styles.viewAllRow}>
                    <SpinningLoader color={colors.fg.muted} opacity={0.6} size={14} />
                    <Text style={[styles.viewAllText, { color: colors.fg.muted, fontFamily: fonts.sans.regular, opacity: 0.6 }]}>
                      {t('drawer.loadingMore')}
                    </Text>
                  </View>
                )}
                {hasMore && !isLoading && (
                  <TouchableOpacity
                    onPress={() => handleViewAll(group.key)}
                    activeOpacity={0.7}
                    style={styles.viewAllRow}
                  >
                    <Text style={[styles.viewAllText, { color: colors.fg.muted, fontFamily: fonts.sans.regular, opacity: 0.6 }]}>
                      {t('drawer.viewAll', { count: group.sessions.length - SESSIONS_LIMIT })}
                    </Text>
                    <ChevronDown size={17} color={colors.fg.muted} strokeWidth={2} style={{ opacity: 0.8 }} />
                  </TouchableOpacity>
                )}
              </>
            );
          })()}
        </View>
      ))}
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg.base }}>
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>

        {!shouldHideSearchAndSessions ? (
          <>
            {isChatSkin && (
              <View style={styles.chatSkinTitleRow}>
                <Text accessibilityRole="header" style={{ color: colors.fg.default, fontFamily: fonts.sans.semibold, fontSize: 24 }}>
                  Lunel
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  activeOpacity={0.75}
                  onPress={handleCreate}
                  style={[styles.chatSkinCreate, { backgroundColor: colors.fg.default }]}
                >
                  <PencilLine size={16} color={colors.bg.base} strokeWidth={1.9} />
                  <Text style={{ color: colors.bg.base, fontFamily: fonts.sans.medium }}>
                    {t('aiPanel.newSessionTitle')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
            <View style={[styles.topRow, isChatSkin && styles.chatSkinSearchRow]}>
              <View style={[styles.searchWrap, { backgroundColor: colors.bg.raised }, isChatSkin && styles.chatSkinSearch]}>
                <Search size={18} color={colors.fg.muted} strokeWidth={2} />
                <TextInput
                  ref={inputRef}
                  style={[styles.searchInput, { color: colors.fg.default, fontFamily: fonts.sans.regular }]}
                  placeholder={t('drawer.searchPlaceholder')}
                  placeholderTextColor={colors.fg.subtle}
                  value={search}
                  onChangeText={setSearch}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                />
              </View>
              {(searchFocused || (!isChatSkin && !hideCreateButton)) && (
                <TouchableOpacity
                  onPress={searchFocused ? handleCancelSearch : handleCreate}
                  activeOpacity={0.7}
                  style={[styles.createBtn, { backgroundColor: colors.bg.raised }]}
                >
                  {searchFocused
                    ? <X size={18} color={colors.fg.default} strokeWidth={2} />
                    : <PencilLine size={18} color={colors.fg.default} strokeWidth={2} />
                  }
                </TouchableOpacity>
              )}
            </View>

            <SessionContainer style={styles.sessionsSection} {...scrollProps}>
              {drawerNavigation}
              {effectivePluginId === 'ai' ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={t('drawer.manageConnections')}
                  activeOpacity={0.7}
                  onPress={() => setConnectionsOpen(true)}
                  style={[styles.connectionFilterRow, { borderColor: colors.border.secondary }]}
                >
                  <Server size={17} color={colors.fg.muted} strokeWidth={1.8} />
                  <View style={styles.connectionFilterText}>
                    <Text style={[styles.connectionFilterLabel, { color: colors.fg.default, fontFamily: fonts.sans.medium }]}>
                      {t('drawer.manageConnections')}
                    </Text>
                    {connectionsLoading ? (
                      <Text style={[styles.connectionFilterValue, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                        {t('drawer.loadingSessions')}
                      </Text>
                    ) : (
                      <Text numberOfLines={1} style={[styles.connectionFilterValue, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                        {connectionFilterLabel}
                      </Text>
                    )}
                  </View>
                  <ChevronRight size={17} color={colors.fg.subtle} strokeWidth={2} />
                </TouchableOpacity>
              ) : isChatSkin ? (
                <Text style={[styles.sessionsLabel, { color: colors.fg.muted, fontFamily: fonts.sans.semibold }]}>
                  {t('themeSettings.chatSkinRecents')}
                </Text>
              ) : effectivePluginId === 'ai' ? null : (
                <Text style={[styles.sessionsLabel, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
                  {t('drawer.sessions', { name: pluginName })}
                </Text>
              )}

              {reg?.loading ? (
                <View style={styles.emptyState}>
                  <SpinningLoader color={colors.fg.muted} opacity={0.6} />
                  <Text style={[styles.emptyText, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                    {t('drawer.loadingSessions')}
                  </Text>
                </View>
              ) : !hasVisibleSessions ? (
                <View style={[styles.emptyState, { paddingTop: 50 }]}>
                  <Ionicons name="chatbox-ellipses" size={26} color={colors.fg.muted} />
                  <Text style={[styles.emptyText, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                    {selectedConnection && connectionErrors[selectedConnection.id]
                      ? t('drawer.connectionUnavailable')
                      : t('drawer.noSessionsYet')}
                  </Text>
                </View>
              ) : drawerNavigation ? sessionList : (
                <ScrollView showsVerticalScrollIndicator keyboardDismissMode="on-drag">
                  {sessionList}
                </ScrollView>
              )}
            </SessionContainer>
          </>
        ) : (
          <View style={[styles.sessionsSection, { justifyContent: 'flex-start' }]}>
            {drawerNavigation}
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, gap: 12 }}>
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 14,
                  backgroundColor: isDark ? "#FFFFFF" : "#000000",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                }}
              >
                <Image
                  source={require('@/assets/images/icon-bg.png')}
                  style={{ width: 56, height: 56, borderRadius: 14 }}
                  resizeMode="contain"
                />
              </View>
              <View style={{ justifyContent: 'center' }}>
                <Text style={{ fontSize: 20, fontFamily: 'PublicSans_700Bold', color: colors.fg.default, lineHeight: 26 }}>
                  Lunel
                </Text>
                <Text style={{ fontSize: 12, fontFamily: fonts.sans.regular, color: colors.fg.subtle, lineHeight: 17 }}>
                  {t('auth.tagline')}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Bottom bar */}
        <View style={[styles.bottomBar, { borderTopColor: colors.border.secondary }, isChatSkin && styles.chatSkinBottomBar]}>
          <TouchableOpacity onPress={handleHomePress} style={styles.bottomBtn} activeOpacity={0.7}>
            <Home size={22} color={colors.fg.muted} strokeWidth={1.6} />
            <Text style={[styles.bottomBtnLabel, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>{t('common.home')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleSettings} style={styles.bottomBtn} activeOpacity={0.7}>
            <Settings size={22} color={colors.fg.muted} strokeWidth={1.6} />
            <Text style={[styles.bottomBtnLabel, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>{t('common.settings')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleHelp} style={styles.bottomBtn} activeOpacity={0.7}>
            <HelpCircle size={22} color={colors.fg.muted} strokeWidth={1.6} />
            <Text style={[styles.bottomBtnLabel, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>{t('common.help')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleFeedback} style={styles.bottomBtn} activeOpacity={0.7}>
            <MessageCircle size={22} color={colors.fg.muted} strokeWidth={1.6} />
            <Text style={[styles.bottomBtnLabel, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>{t('common.feedback')}</Text>
          </TouchableOpacity>

          <View style={{ flex: 1 }} />

          <View style={[styles.statusDot, { backgroundColor: isConnected ? '#22c55e' : colors.fg.subtle }]} />
        </View>

        <InfoSheet
          visible={connectionsOpen}
          onClose={() => setConnectionsOpen(false)}
          title={t('drawer.manageConnections')}
          description={t('drawer.connectionSessions')}
        >
          <View style={{ gap: 8, paddingBottom: 8 }}>
            <TouchableOpacity
              activeOpacity={0.7}
              accessibilityRole="radio"
              accessibilityState={{ selected: selectedConnectionId === null }}
              onPress={() => {
                setSelectedConnectionId(null);
                setConnectionsOpen(false);
              }}
              style={[styles.sheetRow, { backgroundColor: colors.bg.raised, borderRadius: 10, marginBottom: 0 }]}
            >
              <Server size={18} color={colors.fg.default} strokeWidth={1.9} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: typography.body, fontFamily: fonts.sans.medium, color: colors.fg.default }}>
                  {t('drawer.allConnections')}
                </Text>
                <Text style={{ marginTop: 2, fontSize: typography.caption, fontFamily: fonts.sans.regular, color: colors.fg.subtle }}>
                  {t('drawer.connectionSessions')}
                </Text>
              </View>
              {selectedConnectionId === null ? <Check size={18} color={colors.accent.default} strokeWidth={2.4} /> : null}
            </TouchableOpacity>

            {pairedConnections.map(connection => {
              const error = connectionErrors[connection.id];
              const expired = /401|expired|过期|unauthorized/i.test(error || '');
              return (
                <TouchableOpacity
                  key={connection.id}
                  activeOpacity={0.7}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: selectedConnectionId === connection.id }}
                  onPress={() => {
                    setSelectedConnectionId(connection.id);
                    setConnectionsOpen(false);
                  }}
                  style={[styles.sheetRow, { backgroundColor: colors.bg.raised, borderRadius: 10, marginBottom: 0 }]}
                >
                  <View style={{ width: 18, alignItems: 'center' }}>
                    {connectionsLoading ? (
                      <SpinningLoader color={colors.fg.muted} opacity={0.6} size={14} />
                    ) : (
                      <View style={{
                        width: 8, height: 8, borderRadius: 4,
                        backgroundColor: error ? colors.git.deleted : colors.accent.default,
                      }} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ fontSize: typography.body, fontFamily: fonts.sans.medium, color: colors.fg.default }}>
                      {connection.label}
                    </Text>
                    <Text numberOfLines={1} style={{ marginTop: 2, fontSize: typography.caption, fontFamily: fonts.sans.regular, color: colors.fg.subtle }}>
                      {error
                        ? (expired ? t('drawer.connectionExpired') : t('drawer.connectionUnavailable'))
                        : connection.root}
                    </Text>
                  </View>
                  {selectedConnectionId === connection.id ? (
                    <Check size={18} color={colors.accent.default} strokeWidth={2.4} />
                  ) : null}
                </TouchableOpacity>
              );
            })}

            {!connectionsLoading && pairedConnections.length === 0 ? (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => {
                  setConnectionsOpen(false);
                  router.push('/settings/app');
                }}
                style={[styles.sheetRow, { backgroundColor: colors.bg.raised, borderRadius: 10, marginBottom: 0 }]}
              >
                <Settings size={18} color={colors.accent.default} strokeWidth={2} />
                <Text style={{ flex: 1, fontSize: typography.body, fontFamily: fonts.sans.medium, color: colors.fg.default }}>
                  {t('settingsApp.addConnection')}
                </Text>
                <ChevronRight size={18} color={colors.fg.subtle} strokeWidth={2} />
              </TouchableOpacity>
            ) : null}
          </View>
        </InfoSheet>

        <InfoSheet
          visible={selectedSessionAction !== null}
          onClose={() => {
            setSelectedSessionAction(null);
            setPendingRenameSessionTarget(null);
          }}
          onAfterClose={() => {
            if (!pendingRenameSessionTarget) return;
            handleSessionRenameStart(pendingRenameSessionTarget.id, pendingRenameSessionTarget.title);
            setPendingRenameSessionTarget(null);
          }}
          title={selectedSessionAction?.title ?? t('drawer.sessionFallbackTitle')}
          description={t('drawer.sessionActions')}
        >
          <View style={{ gap: 8, paddingBottom: 8 }}>
            {reg?.onSessionRename ? (
              <TouchableOpacity
                onPress={() => {
                  if (!selectedSessionAction) return;
                  setPendingRenameSessionTarget(selectedSessionAction);
                  setSelectedSessionAction(null);
                }}
                activeOpacity={0.7}
                style={[styles.sheetRow, { backgroundColor: colors.bg.raised, borderRadius: 10, marginBottom: 0 }]}
              >
                <PencilLine size={18} color={colors.fg.default} strokeWidth={2} />
                <Text style={{ flex: 1, fontSize: typography.body, fontFamily: fonts.sans.medium, color: colors.fg.default }}>
                  {t('common.rename')}
                </Text>
                <ChevronRight size={18} color={colors.fg.subtle} strokeWidth={2} />
              </TouchableOpacity>
            ) : null}

            {reg?.onSessionClose ? (
              <TouchableOpacity
                onPress={() => {
                  if (!selectedSessionAction) return;
                  const id = selectedSessionAction.id;
                  setSelectedSessionAction(null);
                  handleSessionClose(id);
                }}
                activeOpacity={0.7}
                style={[styles.sheetRow, { backgroundColor: colors.bg.raised, borderRadius: 10, marginBottom: 0 }]}
              >
                <Trash size={18} color={colors.git.deleted} strokeWidth={2} />
                <Text style={{ flex: 1, fontSize: typography.body, fontFamily: fonts.sans.medium, color: colors.git.deleted }}>
                  {t('common.delete')}
                </Text>
                <ChevronRight size={18} color={colors.git.deleted} strokeWidth={2} />
              </TouchableOpacity>
            ) : null}
          </View>
        </InfoSheet>

        <InputModal
          visible={renameSessionTarget !== null}
          onCancel={() => setRenameSessionTarget(null)}
          onAccept={(value) => {
            const trimmed = value.trim();
            if (!trimmed || !renameSessionTarget || !reg?.onSessionRename) {
              setRenameSessionTarget(null);
              return;
            }
            reg.onSessionRename(renameSessionTarget.id, trimmed);
            setRenameSessionTarget(null);
          }}
          title={t('drawer.renameSession')}
          description={t('drawer.renameSessionDesc')}
          placeholder={t('drawer.sessionTitlePlaceholder')}
          acceptLabel={t('common.rename')}
          cancelLabel={t('common.cancel')}
          initialValue={renameSessionTarget?.title ?? ""}
        />

      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 12,
  },
  searchWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: radius.lg,
  },
  searchInput: {
    flex: 1,
    fontSize: typography.body,
    height: 44,
  },
  createBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.lg,
  },
  chatSkinTitleRow: {
    paddingHorizontal: 18,
    paddingTop: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  chatSkinCreate: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 22,
    minHeight: 42,
  },
  chatSkinSearchRow: { paddingTop: 12, paddingHorizontal: 14, paddingBottom: 18 },
  chatSkinSearch: { borderRadius: 24 },
  chatSkinSession: { marginHorizontal: 10, paddingLeft: 12, borderRadius: 12, minHeight: 44 },
  chatSkinBottomBar: { marginHorizontal: 10 },
  sessionsSection: {
    flex: 1,
    paddingHorizontal: 0,
    paddingTop: 0,
    gap: 4,
  },
  connectionFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
  },
  connectionFilterText: {
    flex: 1,
    gap: 2,
  },
  connectionFilterLabel: {
    fontSize: typography.body,
  },
  connectionFilterValue: {
    fontSize: typography.caption,
  },
  sessionsLabel: {
    fontSize: typography.subHeading,
    marginBottom: 8,
    paddingHorizontal: 14,
    opacity: 0.65,
  },
  groupLabel: {
    fontSize: typography.subHeading,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    opacity: 0.65,
  },
  sessionGroup: {
    gap: 2,
  },
  sessionItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 9,
    paddingLeft: 20,
    paddingRight: 14,
  },
  sessionTitle: {
    fontSize: typography.body,
  },
  sessionText: {
    flex: 1,
    gap: 2,
  },
  sessionStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 12,
  },
  sessionStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  sessionStatusText: {
    fontSize: 11,
    lineHeight: 13,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  sessionFileIconWrap: {
    width: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  viewAllRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 10,
    marginBottom: 3,
  },
  viewAllText: {
    fontSize: typography.body,
  },
  emptyState: {
    paddingTop: 20,
    paddingHorizontal: 14,
    alignItems: "center",
    gap: 8,
  },
  emptyText: {
    fontSize: typography.body,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 12,
    gap: 4,
  },
  bottomBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
  },
  bottomBtnLabel: {
    fontSize: 10,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 14,
  },
  editorFilesHeader: {
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  editorFilesHeaderButton: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  editorFilesHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  editorTreeRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 14,
    height: 28,
    gap: 2,
  },
  editorTreeChevron: {
    width: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  editorTreeIcon: {
    width: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  editorTreeLabel: {
    flex: 1,
    fontSize: typography.body,
  },
  editorFilesTitle: {
    fontSize: typography.heading,
    opacity: 0.65,
  },
});
