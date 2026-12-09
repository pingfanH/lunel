import InfoSheet from "@/components/InfoSheet";
import { radius, typography } from "@/constants/themes";
import { useConnection } from "@/contexts/ConnectionContext";
import type { PairedSession } from "@/contexts/ConnectionContext";
import { useSessionRegistry, type SessionItem } from "@/contexts/SessionRegistry";
import { useTheme } from "@/contexts/ThemeContext";
import {
  clearPendingPocketSession,
  listPocketThreads,
  pocketConnectionId,
  pocketConnectionLabel,
  pocketSessionStatus,
  pocketThreadSession,
  setPendingPocketSession,
} from "@/lib/pocket-connections";
import { useRouter } from "expo-router";
import { Check, Plus, Server, TriangleAlert } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { useTranslation } from "react-i18next";

type SavedConnection = {
  id: string;
  label: string;
  root: string;
  origin: string;
  paired: PairedSession;
};

type SessionGroup = {
  key: string;
  label: string;
  connection?: SavedConnection;
  sessions: SessionItem[];
};

export default function ConversationSwitcherSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors, fonts } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { t } = useTranslation();
  const router = useRouter();
  const {
    activeConnectionId,
    capabilities,
    getPairedSessions,
    pocketServer,
    resumeSession,
  } = useConnection();
  const { registry } = useSessionRegistry();
  const aiRegistry = registry.ai;
  const [connections, setConnections] = useState<SavedConnection[]>([]);
  const [remoteSessions, setRemoteSessions] = useState<Record<string, SessionItem[]>>({});
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const paired = await getPairedSessions();
      const nextConnections = paired
        .filter(item => !!item.pocketOrigin)
        .map(item => ({
          id: pocketConnectionId(item.pocketOrigin!, item.root || ""),
          label: pocketConnectionLabel({ origin: item.pocketOrigin!, root: item.root }),
          root: item.root || "",
          origin: item.pocketOrigin!,
          paired: item,
        }));
      setConnections(nextConnections);

      const results = await Promise.allSettled(nextConnections.map(async connection => {
        const threads = await listPocketThreads({
          origin: connection.origin,
          token: connection.paired.sessionPassword,
        });
        return threads.map(thread => {
          const session = pocketThreadSession(thread);
          return {
            id: `${connection.id}:${thread.id}`,
            sessionId: thread.id,
            connectionId: connection.id,
            connectionLabel: connection.label,
            title: session.title,
            backend: "codex",
            status: pocketSessionStatus(thread),
            updatedAt: session.time?.updated ?? 0,
          } satisfies SessionItem;
        });
      }));

      const nextSessions: Record<string, SessionItem[]> = {};
      const nextErrors: Record<string, string> = {};
      results.forEach((result, index) => {
        const connection = nextConnections[index];
        if (result.status === "fulfilled") {
          nextSessions[connection.id] = result.value.sort(
            (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
          );
        } else {
          nextErrors[connection.id] = result.reason instanceof Error
            ? result.reason.message
            : t("drawer.connectionUnavailable");
        }
      });
      setRemoteSessions(nextSessions);
      setConnectionErrors(nextErrors);
    } finally {
      setLoading(false);
    }
  }, [getPairedSessions, t]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
  }, [refresh, visible]);

  const groups = useMemo<SessionGroup[]>(() => {
    const registered = aiRegistry?.sessions ?? [];
    const savedIds = new Set(connections.map(connection => connection.id));
    const local = registered.filter(session =>
      !session.connectionId || !savedIds.has(session.connectionId)
    );
    const result: SessionGroup[] = [];
    if (local.length > 0) {
      result.push({
        key: "local",
        label: pocketServer
          ? pocketConnectionLabel({ origin: pocketServer, root: capabilities?.rootDir })
          : t("drawer.localSessions"),
        sessions: local,
      });
    }

    for (const connection of connections) {
      const live = new Map(
        registered
          .filter(session => session.connectionId === connection.id && !!session.sessionId)
          .map(session => [session.sessionId!, session] as const),
      );
      const remote = (remoteSessions[connection.id] ?? []).map(session => {
        const current = live.get(session.sessionId!);
        return current ? {
          ...session,
          title: current.title || session.title,
          status: current.status === "running" || current.status === "error"
            ? current.status
            : session.status,
        } : session;
      });
      for (const session of live.values()) {
        if (!remote.some(item => item.sessionId === session.sessionId)) remote.push(session);
      }
      remote.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      if (remote.length > 0) {
        result.push({
          key: `connection:${connection.id}`,
          label: connection.label,
          connection,
          sessions: remote,
        });
      }
    }
    return result;
  }, [aiRegistry?.sessions, capabilities?.rootDir, connections, pocketServer, remoteSessions, t]);

  const switchConnection = async (connection: SavedConnection) => {
    if (connection.id === activeConnectionId || switchingId) return;
    setSwitchingId(connection.id);
    try {
      await resumeSession(connection.paired);
      onClose();
    } catch (error) {
      Alert.alert(
        t("drawer.connectionUnavailable"),
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setSwitchingId(null);
    }
  };

  const openSession = async (session: SessionItem) => {
    if (!session.connectionId || !session.sessionId) {
      aiRegistry?.onSessionPress(session.id);
      onClose();
      return;
    }

    const connection = connections.find(item => item.id === session.connectionId);
    if (!connection) return;
    if (session.connectionId === activeConnectionId) {
      const openSession = aiRegistry?.sessions.find(item =>
        item.connectionId === session.connectionId && item.sessionId === session.sessionId
      );
      if (openSession) {
        aiRegistry.onSessionPress(openSession.id);
        onClose();
        return;
      }
    }

    setSwitchingId(connection.id);
    setPendingPocketSession(connection.id, session.sessionId);
    try {
      await resumeSession(connection.paired);
      onClose();
    } catch (error) {
      clearPendingPocketSession();
      Alert.alert(
        t("drawer.connectionUnavailable"),
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setSwitchingId(null);
    }
  };

  const addConnection = () => {
    onClose();
    router.push("/settings/app");
  };

  return (
    <InfoSheet
      visible={visible}
      onClose={onClose}
      title={t("conversationSwitcher.title")}
      description={t("conversationSwitcher.description")}
    >
      <ScrollView
        style={{ maxHeight: Math.max(240, windowHeight * 0.72 - 145) }}
        contentContainerStyle={{ paddingBottom: 10 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.sectionLabel, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
          {t("conversationSwitcher.connections")}
        </Text>
        {connections.length === 0 && !loading ? (
          <Text style={[styles.placeholder, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
            {t("settingsApp.noConnections")}
          </Text>
        ) : connections.map(connection => {
          const active = connection.id === activeConnectionId;
          const busy = switchingId === connection.id;
          return (
            <TouchableOpacity
              key={connection.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: busy }}
              disabled={busy}
              activeOpacity={0.72}
              onPress={() => void switchConnection(connection)}
              style={[styles.row, { backgroundColor: active ? colors.bg.raised : "transparent" }]}
            >
              <Server size={17} color={active ? colors.accent.default : colors.fg.muted} strokeWidth={2} />
              <View style={styles.rowCopy}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.fg.default, fontFamily: fonts.sans.medium }]}>
                  {connection.label}
                </Text>
                <Text numberOfLines={1} style={[styles.rowDetail, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                  {connection.origin}{connection.root ? ` · ${connection.root}` : ""}
                </Text>
              </View>
              {busy ? (
                <Text style={[styles.rowDetail, { color: colors.fg.muted, fontFamily: fonts.sans.regular }]}>…</Text>
              ) : active ? (
                <Check size={17} color={colors.accent.default} strokeWidth={2.2} />
              ) : null}
            </TouchableOpacity>
          );
        })}
        {Object.entries(connectionErrors).map(([id, error]) => (
          <View key={`error:${id}`} style={styles.errorRow}>
            <TriangleAlert size={14} color={colors.git.deleted} strokeWidth={2} />
            <Text style={[styles.rowDetail, { color: colors.git.deleted, fontFamily: fonts.sans.regular }]}>
              {error}
            </Text>
          </View>
        ))}
        <TouchableOpacity accessibilityRole="button" onPress={addConnection} activeOpacity={0.72} style={styles.row}>
          <Plus size={17} color={colors.accent.default} strokeWidth={2} />
          <Text style={[styles.rowTitle, { color: colors.accent.default, fontFamily: fonts.sans.medium }]}>
            {t("settingsApp.addConnection")}
          </Text>
        </TouchableOpacity>

        <View style={[styles.divider, { backgroundColor: colors.border.secondary }]} />
        <Text style={[styles.sectionLabel, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
          {t("conversationSwitcher.sessions")}
        </Text>
        {loading && groups.length === 0 ? (
          <Text style={[styles.placeholder, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
            {t("drawer.loadingSessions")}
          </Text>
        ) : groups.length === 0 ? (
          <Text style={[styles.placeholder, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
            {t("drawer.noSessionsYet")}
          </Text>
        ) : groups.map(group => (
          <View key={group.key} style={styles.group}>
            <Text style={[styles.groupLabel, { color: colors.fg.subtle, fontFamily: fonts.sans.medium }]}>
              {group.label}
            </Text>
            {group.sessions.map(session => {
              const active = session.connectionId
                ? session.connectionId === activeConnectionId && session.sessionId === aiRegistry?.activeSessionId
                : !session.connectionId && session.id === aiRegistry?.activeSessionId;
              const statusColor = session.status === "running"
                ? colors.accent.default
                : session.status === "error"
                  ? colors.git.deleted
                  : colors.fg.subtle;
              return (
                <TouchableOpacity
                  key={session.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  activeOpacity={0.72}
                  disabled={!!switchingId}
                  onPress={() => void openSession(session)}
                  style={[styles.row, { backgroundColor: active ? colors.bg.raised : "transparent" }]}
                >
                  <View style={styles.rowCopy}>
                    <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.fg.default, fontFamily: fonts.sans.regular }]}>
                      {session.title}
                    </Text>
                    {session.status === "running" || session.status === "error" ? (
                      <View style={styles.statusRow}>
                        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                        <Text style={[styles.statusText, { color: statusColor, fontFamily: fonts.sans.regular }]}>
                          {session.status === "running"
                            ? t("drawer.sessionStatusRunning")
                            : t("drawer.sessionStatusError")}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {active ? <Check size={17} color={colors.accent.default} strokeWidth={2.2} /> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </InfoSheet>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { fontSize: typography.caption, letterSpacing: 0.3, marginTop: 2, marginBottom: 5 },
  placeholder: { fontSize: typography.body, paddingVertical: 10 },
  row: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontSize: typography.body },
  rowDetail: { fontSize: typography.caption },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 10, paddingVertical: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 12 },
  group: { marginBottom: 9 },
  groupLabel: { fontSize: 11, paddingHorizontal: 10, paddingTop: 5, paddingBottom: 4 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 11 },
});
