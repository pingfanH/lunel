import { useTheme } from "@/contexts/ThemeContext";
import { X } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useTranslation } from "react-i18next";

export const codexCommandNames = ["goal", "skills", "plan", "review", "compact", "fork", "status", "new", "model", "permissions", "stop"] as const;
const goalActions = ["", "edit", "pause", "resume", "clear"];

export function parseCodexCommand(text: string) {
  const match = /^[/／]([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return undefined;
  const name = codexCommandNames.find(command => command === match[1]);
  return name ? { name, argument: match[2] ?? "" } : undefined;
}

export function suggestCodexCommands(text: string) {
  const command = /^[/／]([a-z]*)$/i.exec(text);
  if (command) return codexCommandNames.filter(name => name.startsWith(command[1].toLowerCase())).map(name => ({
    text: "/" + name, description: name, appendSpace: name === "goal" || name === "review",
  }));
  const goal = /^[/／]goal +([a-z]*)$/i.exec(text);
  if (!goal) return [];
  return goalActions.filter(action => action.startsWith(goal[1].toLowerCase())).map(action => ({
    text: "/goal" + (action ? " " + action : ""),
    description: "goal-" + (action || "view"),
    appendSpace: false,
  }));
}

export interface ComposerMenuRow {
  id: string;
  label: string;
  detail?: string;
  select: () => void;
}

export default function CodexComposerMenu({ bottom, rows, notice, onClose }: {
  bottom: number; rows: ComposerMenuRow[]; notice?: string; onClose?: () => void;
}) {
  const { colors, fonts } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.menu, { bottom, backgroundColor: colors.bg.raised, borderColor: colors.border.secondary }]}>
      {onClose && <View style={styles.header}>
        <Text style={{ color: colors.fg.default, fontFamily: fonts.sans.semibold }}>{t("aiPanel.codexSkills")}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.cancel")} hitSlop={8}>
          <X size={18} color={colors.fg.muted} />
        </Pressable>
      </View>}
      <ScrollView keyboardShouldPersistTaps="always" style={styles.scroll}>
        {notice ? <Text style={[styles.notice, { color: colors.fg.muted }]}>{notice}</Text> : null}
        {rows.map(row => (
          <Pressable key={row.id} accessibilityRole="button" onPress={row.select}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.bg.elevated }]}>
            <Text numberOfLines={1} style={{ color: colors.fg.default, fontFamily: fonts.sans.semibold }}>{row.label}</Text>
            {row.detail ? <Text numberOfLines={2} style={{ color: colors.fg.muted, fontSize: 12 }}>{row.detail}</Text> : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: "absolute", zIndex: 110, left: 12, right: 12, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14, overflow: "hidden",
  },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 12 },
  scroll: { maxHeight: 200 },
  notice: { padding: 12 },
  row: { paddingHorizontal: 12, paddingVertical: 9, gap: 3, minHeight: 42 },
});
