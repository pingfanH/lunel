import { useTheme } from "@/contexts/ThemeContext";
import * as Clipboard from "expo-clipboard";
import { Check, Copy, ExternalLink, FolderOpen, Globe } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";

export function chatLinkTarget(link: string): { web?: string; file?: string } {
  if (/^https?:\/\//i.test(link)) {
    try { return new URL(link).hostname ? { web: link } : {}; } catch { return {}; }
  }
  if (!/^(?:file:\/\/|\/[^/]|\.\.?\/|[^:/#]+\/|[^:/#]+\.[\w]+(?:[#:]|$))/i.test(link)) return {};
  try {
    const isFileUrl = /^file:\/\//i.test(link);
    const fileUrlPath = /^file:\/\/(?:localhost)?(\/[^?#]*)(?:[?#].*)?$/i.exec(link)?.[1];
    if (isFileUrl && !fileUrlPath) return {};
    const file = decodeURIComponent(fileUrlPath ?? link.replace(/#L\d+.*$/, ""))
      .replace(/:\d+(?::\d+)?$/, "");
    return /[\x00-\x1f]/.test(file) ? {} : { file };
  } catch { return {}; }
}

export default function ChatLinkMenu({ link, onClose, open, openFile }: {
  link: string; onClose: () => void;
  open: (link: string) => void;
  openFile: (file: string, locate: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors, fonts } = useTheme();
  const [copied, setCopied] = useState(false);
  const { web, file } = chatLinkTarget(link);
  const rows = [
    { label: t("common.open"), Icon: Globe, enabled: !!(web || file), select: () => web ? open(web) : file && openFile(file, false) },
    { label: t("aiPanel.linkOpenLocal"), Icon: ExternalLink, enabled: !!web, select: () => {
      if (web) void Linking.openURL(web).catch(() => Alert.alert(t("common.error"), t("aiPanel.linkOpenFailed")));
    } },
    { label: t("aiPanel.linkOpenExplorer"), Icon: FolderOpen, enabled: !!file, select: () => file && openFile(file, true) },
  ];
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityElementsHidden />
        <View accessibilityViewIsModal style={[styles.bubble, { backgroundColor: colors.bg.raised, borderColor: colors.border.secondary }]}>
          <View style={[styles.header, { borderBottomColor: colors.border.secondary }]}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("aiPanel.linkCopy")} hitSlop={4} style={styles.copy}
              onPress={() => void Clipboard.setStringAsync(link).then(() => setCopied(true))}>
              {copied ? <Check size={18} color={colors.accent.default} /> : <Copy size={18} color={colors.fg.default} />}
            </Pressable>
            <Text numberOfLines={3} selectable style={{ flex: 1, color: colors.fg.muted, fontFamily: fonts.sans.regular }}>{link}</Text>
          </View>
          {rows.map(({ label, Icon, enabled, select }) => (
            <Pressable key={label} accessibilityRole="button" accessibilityState={{ disabled: !enabled }} disabled={!enabled}
              onPress={() => { onClose(); select(); }}
              style={({ pressed }) => [styles.row, { opacity: enabled ? 1 : 0.42 }, pressed && { backgroundColor: colors.bg.elevated }]}>
              <Icon size={17} color={colors.fg.default} />
              <Text style={{ color: colors.fg.default, fontFamily: fonts.sans.medium }}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  backdrop: { backgroundColor: "rgba(0,0,0,0.25)" },
  bubble: { width: "100%", maxWidth: 360, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden", elevation: 6 },
  header: { minHeight: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  copy: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  row: { minHeight: 45, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18 },
});
