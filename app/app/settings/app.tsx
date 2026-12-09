import { useAppSettings } from "@/contexts/AppSettingsContext";
import { requestAgentNotificationPermission } from "@/lib/notifications";
import { useConnection } from "@/contexts/ConnectionContext";
import type { PairedSession } from "@/contexts/ConnectionContext";
import { pocketConnectionId, pocketConnectionLabel } from "@/lib/pocket-connections";
import { useTheme } from "@/contexts/ThemeContext";
import Header, { useHeaderHeight } from "@/components/Header";
import InputModal from "@/components/InputModal";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { typography } from "@/constants/themes";

import React, { useCallback, useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

interface ToggleRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}

function ToggleRow({ label, description, value, onValueChange }: ToggleRowProps) {
  const { colors, fonts, spacing, typography } = useTheme();

  return (
    <View style={[styles.row, { paddingVertical: spacing[2], paddingHorizontal: spacing[3] }]}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: colors.fg.default, fontFamily: fonts.sans.regular, fontSize: typography.body }]}>
          {label}
        </Text>
        {description ? (
          <Text style={[styles.rowDescription, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
            {description}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.border.main, true: colors.accent.default }}
        ios_backgroundColor={colors.border.main}
        thumbColor={value ? "#ffffff" : colors.bg.base}
      />
    </View>
  );
}

export default function AppSettingsPage() {
  const { colors, fonts, spacing, typography } = useTheme();
  const { settings, updateSetting } = useAppSettings();
  const {
    activeConnectionId, capabilities, pocketServer, getPairedSessions,
    resumeSession, connectPocket, revokePairedSession, removePairedSession, disconnect,
  } = useConnection();
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const { t } = useTranslation();
  const [connections, setConnections] = useState<PairedSession[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const loadConnections = useCallback(async () => {
    setConnectionsLoading(true);
    try {
      const saved = await getPairedSessions();
      setConnections(saved);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : String(error));
    } finally {
      setConnectionsLoading(false);
    }
  }, [getPairedSessions]);

  useFocusEffect(useCallback(() => {
    void loadConnections();
  }, [loadConnections]));

  const connectionIdFor = (session: PairedSession) => session.pocketOrigin
    ? pocketConnectionId(session.pocketOrigin, session.root)
    : `lunel:${session.sessionCode || 'local'}`;

  const switchConnection = async (session: PairedSession) => {
    const id = connectionIdFor(session);
    if (id === activeConnectionId) return;
    setSwitchingId(id);
    try {
      await resumeSession(session);
      router.replace('/workspace');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setConnectionError(/401|expired|过期|unauthorized/i.test(message)
        ? t('drawer.connectionExpired')
        : message);
      Alert.alert(t('drawer.connectionUnavailable'), message);
    } finally {
      setSwitchingId(null);
    }
  };

  const removeConnection = (session: PairedSession) => {
    Alert.alert(
      t('settingsApp.removeConnection'),
      t('settingsApp.removeConnectionDesc'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                const wasActive = connectionIdFor(session) === activeConnectionId;
                await revokePairedSession(session.sessionPassword);
                await removePairedSession(session.sessionPassword);
                const remaining = (await getPairedSessions())
                  .filter(item => connectionIdFor(item) !== connectionIdFor(session));
                if (wasActive) {
                  if (remaining[0]) await resumeSession(remaining[0]);
                  else disconnect();
                }
                await loadConnections();
              } catch (error) {
                Alert.alert(t('settingsApp.removeConnection'), error instanceof Error ? error.message : String(error));
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.bg.base }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Header title={t('settingsApp.title')} colors={colors} onBack={() => router.back()} />

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false} keyboardDismissMode="on-drag">
        <Text style={[styles.sectionHeader, { color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }]}>
          {t('settingsApp.connections')}
        </Text>
        <View style={[styles.section, { backgroundColor: colors.bg.raised, borderRadius: 10 }]}>
          <View style={[styles.connectionCurrent, { paddingHorizontal: spacing[3], paddingVertical: spacing[3] }]}>
            <View style={[styles.connectionCopy, { flex: 1 }]}>
              <Text style={[styles.rowLabel, { color: colors.fg.default, fontFamily: fonts.sans.medium, fontSize: typography.body }]}>
                {t('settingsApp.currentConnection')}
              </Text>
              <Text numberOfLines={1} style={[styles.rowDescription, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                {pocketServer ? pocketConnectionLabel({ origin: pocketServer, root: capabilities?.rootDir }) : sessionLabel(connections.find(item => connectionIdFor(item) === activeConnectionId), t)}
              </Text>
              {pocketServer && capabilities?.rootDir ? (
                <Text numberOfLines={1} style={[styles.rowDescription, { color: colors.fg.subtle, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                  {capabilities.rootDir}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={[styles.rowDivider, { backgroundColor: colors.border.main }]} />
          {connectionsLoading ? (
            <Text style={[styles.connectionEmpty, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
              {t('drawer.loadingSessions')}
            </Text>
          ) : connections.length === 0 ? (
            <Text style={[styles.connectionEmpty, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
              {t('settingsApp.noConnections')}
            </Text>
          ) : connections.map(session => {
            const id = connectionIdFor(session);
            const active = id === activeConnectionId;
            const busy = switchingId === id;
            return (
              <View key={`${id}:${session.hostname}:${session.savedAt}`}>
                <View
                  style={[styles.connectionRow, { paddingHorizontal: spacing[3], paddingVertical: spacing[3] }]}
                >
                  <TouchableOpacity
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: busy }}
                    disabled={busy}
                    onPress={() => void switchConnection(session)}
                    style={styles.connectionSwitch}
                  >
                    <View style={[styles.connectionCopy, { flex: 1 }]}>
                      <Text numberOfLines={1} style={[styles.rowLabel, { color: colors.fg.default, fontFamily: fonts.sans.medium, fontSize: typography.body }]}>
                        {pocketConnectionLabel({ origin: session.pocketOrigin || session.hostname, root: session.root })}
                      </Text>
                      <Text numberOfLines={1} style={[styles.rowDescription, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                        {session.pocketOrigin || session.hostname} · {session.root}
                      </Text>
                      {active ? (
                        <Text style={[styles.connectionState, { color: colors.accent.default, fontFamily: fonts.sans.medium }]}>
                          {t('settingsApp.currentConnection')}
                        </Text>
                      ) : null}
                    </View>
                    {busy ? (
                      <Text style={[styles.connectionAction, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>…</Text>
                    ) : active ? (
                      <Text style={[styles.connectionAction, { color: colors.accent.default, fontFamily: fonts.sans.medium }]}>
                        {t('common.current')}
                      </Text>
                    ) : (
                      <Text style={[styles.connectionAction, { color: colors.fg.subtle, fontFamily: fonts.sans.regular }]}>
                        {t('common.switch')}
                      </Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('settingsApp.removeConnection')}
                    hitSlop={10}
                    onPress={() => removeConnection(session)}
                    style={styles.removeButton}
                  >
                    <Text style={[{ color: colors.git.deleted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                      {t('common.delete')}
                    </Text>
                  </TouchableOpacity>
                </View>
                {connectionError && active ? (
                  <Text style={[styles.connectionError, { color: colors.git.deleted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                    {connectionError}
                  </Text>
                ) : null}
                <View style={[styles.rowDivider, { backgroundColor: colors.border.main }]} />
              </View>
            );
          })}
          <TouchableOpacity
            activeOpacity={0.7}
            accessibilityRole="button"
            onPress={() => setAddOpen(true)}
            style={[styles.addConnectionRow, { paddingHorizontal: spacing[3], paddingVertical: spacing[3] }]}
          >
            <View style={[styles.connectionCopy, { flex: 1 }]}>
              <Text style={[styles.rowLabel, { color: colors.fg.default, fontFamily: fonts.sans.medium, fontSize: typography.body }]}>
                {t('settingsApp.addConnection')}
              </Text>
              <Text style={[styles.rowDescription, { color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }]}>
                {t('settingsApp.addConnectionDesc')}
              </Text>
            </View>
            <Text style={[styles.connectionAction, { color: colors.accent.default, fontFamily: fonts.sans.medium }]}>
              {t('common.add')}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionHeader, { color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }]}>
          {t('settingsApp.display')}
        </Text>
        <View style={[styles.section, { backgroundColor: colors.bg.raised, borderRadius: 10 }]}>
          <ToggleRow
            label={t('settingsApp.keepAwake')}
            description={t('settingsApp.preventAutoLock')}
            value={settings.keepAwakeEnabled}
            onValueChange={(value) => {
              void updateSetting("keepAwakeEnabled", value);
            }}
          />
        </View>

        <Text style={[styles.sectionHeader, { color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }]}>
          {t('settingsApp.codexNotifications')}
        </Text>
        <View style={[styles.section, { backgroundColor: colors.bg.raised, borderRadius: 10 }]}>
          <ToggleRow
            label={t('settingsApp.codexNotifications')}
            description={t('settingsApp.codexNotificationsDesc')}
            value={settings.agentNotificationsEnabled}
            onValueChange={(value) => {
              if (!value) {
                void updateSetting("agentNotificationsEnabled", false);
                return;
              }
              void requestAgentNotificationPermission().then((granted) => {
                if (!granted) {
                  Alert.alert(t('settingsApp.codexNotifications'), t('settingsApp.notificationPermissionDenied'));
                  return;
                }
                void updateSetting("agentNotificationsEnabled", true);
              }).catch(() => {
                Alert.alert(t('settingsApp.codexNotifications'), t('settingsApp.notificationPermissionDenied'));
              });
            }}
          />
          <View style={[styles.rowDivider, { backgroundColor: colors.border.main }]} />
          <ToggleRow
            label={t('settingsApp.notificationSound')}
            description={t('settingsApp.notificationSoundDesc')}
            value={settings.agentNotificationSoundEnabled}
            onValueChange={(value) => {
              void updateSetting("agentNotificationSoundEnabled", value);
            }}
          />
        </View>

        <View style={{ height: spacing[8] }} />
      </ScrollView>
      <InputModal
        visible={addOpen}
        onCancel={() => setAddOpen(false)}
        title={t('settingsApp.addConnection')}
        description={t('settingsApp.addConnectionDesc')}
        serverAddress={{ initialValue: process.env.EXPO_PUBLIC_POCKET_URL ?? '', placeholder: t('auth.pocketAddress', { defaultValue: 'HTTP or HTTPS address' }) }}
        placeholder={t('lunelConnect.enterCodePlaceholder')}
        acceptLabel={t('common.connect')}
        cancelLabel={t('common.cancel')}
        onAccept={(code, address) => {
          setAddOpen(false);
          void connectPocket(address || '', code).then(loadConnections).then(() => {
            router.replace('/workspace');
          }).catch(error => {
            Alert.alert(t('settingsApp.addConnection'), error instanceof Error ? error.message : String(error));
          });
        }}
      />
    </View>
  );
}

function sessionLabel(session: PairedSession | undefined, t: (key: string) => string) {
  if (!session) return t('settingsApp.noConnections');
  if (session.pocketOrigin) return pocketConnectionLabel({ origin: session.pocketOrigin, root: session.root });
  return session.sessionCode ? `Lunel Connect · ${session.sessionCode}` : 'Lunel Connect';
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  sectionHeader: {
    letterSpacing: 0.5,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  section: {
    marginHorizontal: 12,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rowText: {
    flex: 1,
    marginRight: 12,
  },
  rowLabel: {},
  rowDescription: {
    marginTop: 2,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
  },
  connectionCurrent: {
    alignItems: 'flex-start',
  },
  connectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  connectionSwitch: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  connectionCopy: {
    flex: 1,
    minWidth: 0,
  },
  connectionState: {
    marginTop: 3,
    fontSize: 11,
  },
  connectionAction: {
    flexShrink: 0,
    fontSize: typography.caption,
  },
  connectionEmpty: {
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  connectionError: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  addConnectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  removeButton: {
    width: 32,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
