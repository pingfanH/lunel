import Header from "@/components/Header";
import { useTheme } from "@/contexts/ThemeContext";
import { useSessionRegistry } from "@/contexts/SessionRegistry";
import { usePlugins } from "@/plugins";
import { useConversationToolRecords, type RecordedTool } from "@/plugins/conversationTools";
import { FileText, Globe } from "lucide-react-native";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

export default function ConversationToolList({ tool }: { tool: RecordedTool }) {
  const { t } = useTranslation();
  const { colors, fonts } = useTheme();
  const { registry } = useSessionRegistry();
  const { conversationScope, openTab, setToolRecordRequest } = usePlugins();
  const records = useConversationToolRecords();
  const Icon = tool === "browser" ? Globe : FileText;
  const chats = registry.ai;
  const items = Object.values(records ?? {}).reverse().flatMap(({ scope, ...tools }) => {
    if (!conversationScope || scope.host !== conversationScope.host) return [];
    const currentChat = chats?.sessions.find(chat => chat.id === scope.threadId);
    return (tools[tool]?.tabs ?? []).map(entry => ({
      key: JSON.stringify([scope.key, entry.id]), scope, entry,
      title: currentChat?.title ?? scope.title,
      available: scope.key === conversationScope.key || !!currentChat,
    }));
  });

  return (
    <View style={styles.page}>
      <Header title={t(tool === "browser" ? "workspace.allBrowserRecords" : "workspace.allEditorRecords")}
        colors={colors} onBack={() => openTab("ai")} />
      <FlatList
        data={items}
        keyboardShouldPersistTaps="handled"
        keyExtractor={item => item.key}
        ListEmptyComponent={<Text style={[styles.empty, { color: colors.fg.muted }]}>
          {t(records ? "workspace.noToolRecords" : "common.loading")}
        </Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !item.available }}
            disabled={!item.available}
            onPress={() => {
              setToolRecordRequest({ scope: item.scope, tool, id: item.entry.id });
              openTab("ai");
              if (item.scope.threadId && item.scope.key !== conversationScope?.key) {
                chats?.onSessionPress(item.scope.threadId);
              }
            }}
            style={({ pressed }) => [styles.row, {
              opacity: item.available ? 1 : 0.46,
              backgroundColor: pressed ? colors.bg.raised : colors.bg.base,
              borderBottomColor: colors.border.secondary,
            }]}
          >
            <Icon size={19} color={colors.fg.muted} />
            <View style={styles.details}>
              <Text numberOfLines={1} style={{ color: colors.fg.default, fontFamily: fonts.sans.medium }}>
                {item.entry.title}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.fg.muted, fontSize: 12 }}>
                {item.title} · {"url" in item.entry ? item.entry.url : item.entry.path}
              </Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  empty: { margin: 24, textAlign: "center" },
  row: { minHeight: 57, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth },
  details: { flex: 1, minWidth: 0, gap: 4 },
});
