import { useTheme } from "@/contexts/ThemeContext";
import { usePlugins } from "@/plugins";
import { Check, Code2, Folder, GitBranch, Globe, MessageCircle, Terminal, X } from "lucide-react-native";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

const tools = [
  { id: "ai", Icon: MessageCircle },
  { id: "browser", Icon: Globe },
  { id: "editor", Icon: Code2 },
  { id: "git", Icon: GitBranch },
  { id: "explorer", Icon: Folder },
  { id: "terminal", Icon: Terminal },
] as const;

export const WorkspacePaneContext = createContext<string | null>(null);

export function useWorkspaceTitleTool() {
  const pane = useContext(WorkspacePaneContext);
  const { conversationScope } = usePlugins();
  return conversationScope ? tools.find(tool => tool.id === pane)?.id : undefined;
}

type TitleTab = { id: string; title: string };

export function WorkspaceTitle({ title, children, style, tabs, activeTabId, onTabPress, onTabClose, onPress }: {
  title: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tabs?: readonly TitleTab[];
  activeTabId?: string;
  onTabPress?: (id: string) => void;
  onTabClose?: (id: string) => void;
  /** Replaces the default tool menu action for this workspace title. */
  onPress?: () => void;
}) {
  const { t } = useTranslation();
  const { colors, fonts } = useTheme();
  const { top } = useSafeAreaInsets();
  const { openTab, setToolRecordRequest } = usePlugins();
  const tool = useWorkspaceTitleTool();
  const [menuOpen, setMenuOpen] = useState(false);

  if (!tool) {
    return onPress
      ? <Pressable accessibilityRole="button" onPress={onPress} style={style}>{children}</Pressable>
      : <View style={style}>{children}</View>;
  }

  const select = (id: string) => {
    setMenuOpen(false);
    setToolRecordRequest(null);
    openTab(id);
  };
  const switchBy = (step: number) => {
    const next = tools[tools.findIndex(candidate => candidate.id === tool) + step];
    if (next) select(next.id);
  };
  const swipe = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-12, 12])
    .onEnd(({ translationX }, success) => {
      "worklet";
      if (success && Math.abs(translationX) >= 26) runOnJS(switchBy)(translationX < 0 ? 1 : -1);
    });

  return (
    <>
      <GestureDetector gesture={swipe}>
        <Pressable style={style} onPress={() => onPress ? onPress() : setMenuOpen(true)}
          accessibilityRole="button" accessibilityLabel={title}
          accessibilityHint={onPress ? t("conversationSwitcher.description") : t("workspace.switchTools")}>
          {children}
        </Pressable>
      </GestureDetector>
      {menuOpen && (
        <Modal transparent visible animationType="fade" onRequestClose={() => setMenuOpen(false)}>
          <Pressable style={styles.backdrop} onPress={() => setMenuOpen(false)} accessibilityElementsHidden />
          <View accessibilityViewIsModal style={[styles.menu, {
            marginTop: top + 48, backgroundColor: colors.bg.raised, borderColor: colors.border.secondary,
          }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {tools.map(({ id, Icon }) => (
                <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: id === tool }}
                  onPress={() => select(id)}
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.bg.elevated }]}>
                  <Icon size={17} color={colors.fg.muted} />
                  <Text style={[styles.label, { color: colors.fg.default, fontFamily: fonts.sans.medium }]}>
                    {id === "ai" ? t("workspace.chatTool") : t("nav." + id)}
                  </Text>
                  {id === tool && <Check size={17} color={colors.accent.default} />}
                </Pressable>
              ))}
              {!!tabs?.length && onTabPress && (
                <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.secondary }}>
                  <Text style={[styles.groupTitle, { color: colors.fg.muted }]}>{t("workspace.currentToolTabs")}</Text>
                  {tabs.map(tab => (
                    <View key={tab.id} style={styles.tabRow}>
                      <Pressable accessibilityRole="button" accessibilityState={{ selected: tab.id === activeTabId }}
                        onPress={() => { setMenuOpen(false); onTabPress(tab.id); }}
                        style={({ pressed }) => [styles.tab, pressed && { backgroundColor: colors.bg.elevated }]}>
                        <Text numberOfLines={1} style={[styles.label, { color: colors.fg.default }]}>{tab.title}</Text>
                        {tab.id === activeTabId && <Check size={15} color={colors.accent.default} />}
                      </Pressable>
                      {onTabClose && (
                        <Pressable accessibilityRole="button" accessibilityLabel={t("workspace.closeToolTab", { title: tab.title })}
                          onPress={() => onTabClose(tab.id)} style={styles.remove}>
                          <X size={15} color={colors.fg.muted} />
                        </Pressable>
                      )}
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.22)" },
  menu: { alignSelf: "center", width: "82%", maxWidth: 345, maxHeight: "75%", overflow: "hidden",
    borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, elevation: 6 },
  row: { minHeight: 43, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  label: { flex: 1, fontSize: 14 },
  groupTitle: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 5, fontSize: 12 },
  tabRow: { flexDirection: "row", alignItems: "center" },
  tab: { flex: 1, minHeight: 41, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 8 },
  remove: { width: 42, minHeight: 41, alignItems: "center", justifyContent: "center" },
});
