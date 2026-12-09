import { WorkspaceTitle } from "./WorkspaceTitle";
import { useTheme } from "@/contexts/ThemeContext";
import { usePlugins } from "@/plugins/context";
import { DrawerActions, useNavigation } from "@react-navigation/native";
import { List, PencilLine } from "lucide-react-native";
import type { ReactNode } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

export default function ChatSkinHeader({ backend, title, onNewChat, onTitlePress, menu }: {
  backend: string;
  title?: string;
  onNewChat: () => void;
  onTitlePress?: () => void;
  menu: ReactNode;
}) {
  const { colors, fonts } = useTheme();
  const { top } = useSafeAreaInsets();
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { setDrawerContentVariant } = usePlugins();
  const capsule = { backgroundColor: colors.bg.raised, borderColor: colors.border.tertiary };

  return (
    <View style={[styles.header, { paddingTop: top + 6, backgroundColor: colors.bg.base }]}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={t('themeSettings.chatSkinOpenSidebar')}
        onPress={() => {
          setDrawerContentVariant("default");
          navigation.dispatch(DrawerActions.openDrawer());
        }}
        style={[styles.capsule, styles.sidebar, capsule]}
      >
        <List size={22} color={colors.fg.default} strokeWidth={1.8} />
      </TouchableOpacity>
      <WorkspaceTitle style={styles.heading} title={title || backend} onPress={onTitlePress}>
        <Text style={{ color: colors.fg.muted, fontFamily: fonts.sans.medium, fontSize: 12 }} numberOfLines={1}>
          {title ? `Lunel · ${backend}` : "Lunel"}
        </Text>
        <Text accessibilityRole="header" style={{ color: colors.fg.default, fontFamily: fonts.sans.semibold, fontSize: 17 }} numberOfLines={1}>
          {title || backend}
        </Text>
      </WorkspaceTitle>
      <View style={[styles.capsule, styles.actions, capsule]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={t('aiPanel.newSessionTitle')}
          onPress={onNewChat}
          style={styles.compose}
        >
          <PencilLine size={18} color={colors.fg.default} strokeWidth={1.9} />
        </TouchableOpacity>
        {menu}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingBottom: 10 },
  capsule: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, height: 44, alignItems: "center", justifyContent: "center" },
  sidebar: { width: 44 },
  heading: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", paddingHorizontal: 2 },
  compose: { width: 44, height: 42, alignItems: "center", justifyContent: "center" },
});
