import { useConnection, type PairedSession } from "@/contexts/ConnectionContext";
import { pocketConnectionId } from "@/lib/pocket-connections";
import { pocketError, pocketRequest } from "@/lib/pocket-api";
import { useTheme } from "@/contexts/ThemeContext";
import Header from "@/components/Header";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from "react-native";
import { Monitor, Power, RefreshCw, Volume2, Mic, Settings2 } from "lucide-react-native";
import React, { useCallback, useRef, useState } from "react";

type Group = "display" | "output" | "microphone" | "power";
type Reading = {
  available: boolean; value?: number; min?: number; muted?: boolean; profile?: string;
  profiles?: string[]; message?: string; device?: string; method?: string;
};
type Snapshot = {
  device?: { name?: string; platform?: string };
  demo?: boolean;
  actions?: { screenOff?: Reading };
  settings?: Partial<Record<Group, Reading>>;
};

export default function ComputerControlSettings() {
  const { colors, fonts, radius, spacing, typography } = useTheme();
  const { activeConnectionId, pocketServer, getPairedSessions } = useConnection();
  const router = useRouter();
  const { t } = useTranslation();
  const [session, setSession] = useState<PairedSession | null>(null);
  const [state, setState] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const revision = useRef(0);
  const hasSession = Boolean(pocketServer && session);

  const load = useCallback(async (refresh = false) => {
    const run = revision.current;
    setLoading(true); setError(null);
    try {
      const saved = await getPairedSessions();
      const pocketSessions = saved.filter(entry => entry.pocketOrigin);
      const current = pocketSessions.find(entry => pocketConnectionId(entry.pocketOrigin!, entry.root) === activeConnectionId)
        ?? pocketSessions[0] ?? null;
      setSession(current);
      if (!current) { setState(null); return; }
      const result = await pocketRequest<Snapshot>({ origin: current.pocketOrigin!, token: current.sessionPassword },
        'computer-control' + (refresh ? '?refresh=1' : ''));
      if (run === revision.current) setState(result);
    } catch (cause) {
      if (run === revision.current) setError(pocketError(cause));
    } finally { if (run === revision.current) setLoading(false); }
  }, [activeConnectionId, getPairedSessions]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const update = async (group: Group, body: Record<string, unknown>) => {
    if (!session || working) return;
    const run = revision.current;
    setWorking(group); setStatus(t('computerControl.saving')); setError(null);
    try {
      const result = await pocketRequest<{ state: Reading }>({ origin: session.pocketOrigin!, token: session.sessionPassword },
        'computer-control/settings/' + group, body);
      if (run !== revision.current) return;
      setState(previous => previous && { ...previous, settings: { ...previous.settings, [group]: result.state } });
      setStatus(null);
    } catch (cause) {
      if (run === revision.current) setError(pocketError(cause));
    } finally { if (run === revision.current) setWorking(null); }
  };

  const screenOff = async () => {
    if (!session || working) return;
    setWorking('screenOff'); setError(null); setStatus(t('computerControl.applying'));
    try { await pocketRequest({ origin: session.pocketOrigin!, token: session.sessionPassword }, 'computer-control/screen-off', {}); setStatus(t('computerControl.wake')); }
    catch (cause) { setError(pocketError(cause)); }
    finally { setWorking(null); }
  };

  const groups: Group[] = ['display', 'output', 'microphone', 'power'];

  return <View style={[styles.container, { backgroundColor: colors.bg.base }]}>
    <Stack.Screen options={{ headerShown: false }} />
    <Header title={t('computerControl.title')} colors={colors} onBack={() => router.back()} />
    <ScrollView style={styles.content} contentContainerStyle={{ paddingBottom: spacing[8] }} showsVerticalScrollIndicator={false}>
      <Text style={[styles.sectionHeader, { color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }]}>COMPUTER</Text>
      <View style={[styles.card, { backgroundColor: colors.bg.raised, borderRadius: radius.md, marginHorizontal: spacing[3] }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: spacing[3], gap: spacing[2] }}>
          <Monitor size={20} color={colors.accent.default} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.fg.default, fontFamily: fonts.sans.medium, fontSize: typography.body }}>{state?.device?.name || t('computerControl.localComputer')}</Text>
            <Text style={{ color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }}>{state?.device?.platform || ''}{state?.demo ? ' · demo' : ''}</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('computerControl.refresh')} disabled={loading}
            onPress={() => void load(true)} style={{ padding: spacing[2] }}>
            {loading ? <ActivityIndicator color={colors.accent.default} /> : <RefreshCw size={19} color={colors.fg.muted} />}
          </TouchableOpacity>
        </View>

        {!hasSession ? <Text style={{ color: colors.fg.muted, padding: spacing[3], fontFamily: fonts.sans.regular }}>{t('computerControl.connectFirst')}</Text> : null}
        {hasSession ? groups.map(group => <SettingRow key={group} group={group} reading={state?.settings?.[group]}
          disabled={loading || Boolean(working)} busy={working === group}
          onValue={level => void update(group, { level })} onMute={muted => void update(group, { muted })}
          onProfile={profile => void update('power', { profile })} />) : null}

        {hasSession ? <View style={[styles.actionRow, { borderTopColor: colors.border.main }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.fg.default, fontFamily: fonts.sans.medium }}>{t('computerControl.screenOff')}</Text>
            <Text style={{ color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }}>{state?.actions?.screenOff?.available ? t('computerControl.wake') : state?.actions?.screenOff?.message || t('computerControl.waiting')}</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" disabled={!state?.actions?.screenOff?.available || Boolean(working)}
            onPress={() => void screenOff()} style={{ opacity: state?.actions?.screenOff?.available && !working ? 1 : .45, padding: spacing[2] }}>
            <Power size={19} color={colors.accent.default} />
          </TouchableOpacity>
        </View> : null}
      </View>
      {error ? <Text style={{ color: colors.git.deleted, paddingHorizontal: spacing[4], paddingTop: spacing[2], fontFamily: fonts.sans.regular }}>{error}</Text> : null}
      {status ? <Text style={{ color: colors.fg.muted, paddingHorizontal: spacing[4], paddingTop: spacing[2], fontFamily: fonts.sans.regular }}>{status}</Text> : null}
    </ScrollView>
  </View>;
}

function SettingRow({ group, reading, disabled, busy, onValue, onMute, onProfile }: {
  group: Group; reading?: Reading; disabled: boolean; busy: boolean;
  onValue: (value: number) => void; onMute: (yes: boolean) => void; onProfile: (profile: string) => void;
}) {
  const { colors, fonts, radius, spacing, typography } = useTheme();
  const { t } = useTranslation();
  const unavailable = !reading?.available;
  const title = t(group === 'display' ? 'computerControl.brightness' : group === 'output' ? 'computerControl.volume' : group === 'microphone' ? 'computerControl.microphone' : 'computerControl.power');
  return <View style={[styles.setting, { borderTopColor: colors.border.main }]}>
    <View style={styles.settingHeader}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2], flex: 1 }}>
        {group === 'display' ? <Monitor size={18} color={colors.fg.muted} /> : group === 'output' ? <Volume2 size={18} color={colors.fg.muted} /> : group === 'microphone' ? <Mic size={18} color={colors.fg.muted} /> : <Settings2 size={18} color={colors.fg.muted} />}
        <Text style={{ color: colors.fg.default, fontFamily: fonts.sans.medium, fontSize: typography.body }}>{title}</Text>
      </View>
      {busy ? <ActivityIndicator color={colors.accent.default} /> : group === 'display' || group === 'output' ? <Text style={{ color: colors.fg.muted }}>{reading?.value ?? '—'}%</Text> : null}
    </View>
    {unavailable ? <Text style={{ color: colors.fg.muted, fontFamily: fonts.sans.regular, fontSize: typography.caption }}>{reading?.message || t('computerControl.waiting')}</Text> : <>
      {group === 'display' || group === 'output' ? <SliderValue value={reading?.value ?? 0} min={group === 'display' ? reading?.min ?? 1 : 0} disabled={disabled}
        onChange={onValue} /> : null}
      {group === 'output' ? <View style={styles.switchRow}><Text style={{ color: colors.fg.default }}>{t('computerControl.speakerMute')}</Text><Switch value={Boolean(reading?.muted)} disabled={disabled} onValueChange={onMute} trackColor={{ false: colors.border.main, true: colors.accent.default }} /></View> : null}
      {group === 'microphone' ? <View style={styles.switchRow}><Text style={{ color: colors.fg.default }}>{t('computerControl.microphoneMute')}</Text><Switch value={Boolean(reading?.muted)} disabled={disabled} onValueChange={onMute} trackColor={{ false: colors.border.main, true: colors.accent.default }} /></View> : null}
      {group === 'power' ? <View style={{ flexDirection: 'row', gap: spacing[2], marginTop: spacing[2] }}>
        {(reading?.profiles ?? ['power-saver', 'balanced', 'performance']).map(profile => <TouchableOpacity key={profile} disabled={disabled}
          onPress={() => onProfile(profile)} style={{ flex: 1, paddingVertical: spacing[2], alignItems: 'center', borderRadius: radius.sm,
            backgroundColor: reading?.profile === profile ? colors.accent.default + '20' : colors.bg.base, borderWidth: 1, borderColor: reading?.profile === profile ? colors.accent.default : colors.border.main }}>
          <Text style={{ color: reading?.profile === profile ? colors.accent.default : colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: typography.caption }}>{t('computerControl.' + profile)}</Text>
        </TouchableOpacity>)}
      </View> : null}
    </>}
  </View>;
}

function SliderValue({ value, min, disabled, onChange }: { value: number; min: number; disabled: boolean; onChange: (value: number) => void }) {
  const { colors, spacing } = useTheme();
  const [width, setWidth] = useState(1);
  const [draft, setDraft] = useState(value);
  const latest = useRef(value);
  React.useEffect(() => { latest.current = value; setDraft(value); }, [value]);
  const at = (locationX: number) => Math.round(Math.max(min, Math.min(100, min + (locationX / width) * (100 - min))));
  return <View accessible accessibilityRole="adjustable" accessibilityValue={{ min, max: 100, now: draft }} onLayout={e => setWidth(e.nativeEvent.layout.width)}
    style={{ height: 44, marginTop: spacing[1], justifyContent: 'center' }}
    onStartShouldSetResponder={() => !disabled} onMoveShouldSetResponder={() => !disabled}
    onResponderGrant={e => setDraft(at(e.nativeEvent.locationX))}
    onResponderMove={e => setDraft(at(e.nativeEvent.locationX))}
    onResponderRelease={e => { const next = at(e.nativeEvent.locationX); setDraft(next); if (next !== latest.current) onChange(next); }}>
    <View style={{ height: 5, backgroundColor: colors.border.main, borderRadius: 99, overflow: 'hidden' }}>
      <View style={{ width: `${Math.max(0, Math.min(100, (draft - min) / (100 - min) * 100))}%`, height: 5, backgroundColor: colors.accent.default }} />
    </View>
    <View style={{ position: 'absolute', left: `${Math.max(0, Math.min(100, (draft - min) / (100 - min) * 100))}%`, marginLeft: -8, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.accent.default, borderWidth: 2, borderColor: colors.bg.raised }} />
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1 }, content: { flex: 1 },
  sectionHeader: { letterSpacing: .5, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  card: { overflow: 'hidden' }, setting: { borderTopWidth: StyleSheet.hairlineWidth, padding: 12 },
  settingHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  actionRow: { borderTopWidth: StyleSheet.hairlineWidth, padding: 12, flexDirection: 'row', alignItems: 'center' },
});
