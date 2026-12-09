import { useTheme } from "@/contexts/ThemeContext";
import { MenuView } from "@react-native-menu/menu";
import {
  Check, ChevronDown, ChevronLeft, Hand, LockKeyhole, Shield, ShieldAlert, ShieldCheck,
} from "lucide-react-native";
import { useEffect, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Alert, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ReasoningBar from "./ReasoningBar";
import type { CodexPromptOptions } from "./types";

type PermissionMode = NonNullable<CodexPromptOptions["permissionMode"]>;
type Option = { id: string; label: string };
export type TurnPermissionOption = { id: PermissionMode; label: string; description: string };

type TurnOptionsPopoverProps = {
  initialPage?: "reasoning" | "models" | "permissions";
  bottom: number;
  onClose: () => void;
  reasoning: Omit<ComponentProps<typeof ReasoningBar>, "modelName" | "onOpenModels" | "leadingAction">;
  model: {
    name: string;
    options: { id: string; name: string }[];
    value: string;
    onSelect: (id: string) => void;
  };
  permission?: {
    options: TurnPermissionOption[];
    value: PermissionMode;
    onSelect: (id: PermissionMode) => void;
  };
  extraOptions: {
    id: string;
    label: string;
    options: Option[];
    value: string;
    onSelect: (id: string) => void;
  }[];
};

const permissionIcons = {
  default: Hand,
  "read-only": LockKeyhole,
  "workspace-write": ShieldCheck,
  "full-access": ShieldAlert,
};

export default function TurnOptionsPopover({ initialPage = "reasoning", bottom, onClose, reasoning, model, permission, extraOptions }: TurnOptionsPopoverProps) {
  const { colors, fonts, isDark } = useTheme();
  const { top } = useSafeAreaInsets();
  const { t } = useTranslation();
  const [page, setPage] = useState(initialPage);
  const warm = isDark ? "#FF9B69" : "#A74A20";

  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (page === "reasoning") onClose();
      else setPage("reasoning");
      return true;
    });
    return () => listener.remove();
  }, [onClose, page]);

  const permissionsPage = page === "permissions" && !!permission;
  const mainPage = page === "reasoning" || (page === "permissions" && !permission);
  const mainTitle = permissionsPage ? t("aiPanel.permissionMenuTitle") : t("aiPanel.modelTitle");

  function selectPermission(id: PermissionMode) {
    if (!permission) return;
    setPage("reasoning");
    if (id !== permission.value) permission.onSelect(id);
  }

  return (
    <View style={styles.overlay}>
      <Pressable accessibilityElementsHidden importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={onClose} />
      <View pointerEvents="box-none" style={[styles.anchor, { bottom, top: top + 8 }]}>
        <Animated.View
          entering={FadeIn.duration(110)}
          accessibilityViewIsModal
          style={[
            styles.bubble,
            {
              backgroundColor: colors.bg.raised,
              borderColor: colors.border.secondary,
              maxWidth: mainPage ? 280 : 314,
            },
          ]}
        >
          {mainPage ? (
            <>
              <ReasoningBar
                {...reasoning}
                modelName={model.name}
                onOpenModels={model.options.length ? () => setPage("models") : undefined}
                leadingAction={permission && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("aiPanel.permissionManagement")}
                    accessibilityHint={permission.options.find(option => option.id === permission.value)?.label}
                    onPress={() => setPage("permissions")}
                    style={styles.iconButton}
                  >
                    {permission.value === "full-access"
                      ? <ShieldAlert size={17} color={warm} strokeWidth={1.8} />
                      : <Shield size={17} color={colors.fg.muted} strokeWidth={1.8} />}
                  </Pressable>
                )}
              />
              {extraOptions.length > 0 && (
                <View style={[styles.extras, { borderTopColor: colors.border.secondary }]}>
                  {extraOptions.map(group => (
                    <MenuView
                      key={group.id}
                      title={group.label}
                      shouldOpenOnLongPress={false}
                      onPressAction={({ nativeEvent }) => group.onSelect(nativeEvent.event)}
                      actions={group.options.map(option => ({
                        id: option.id,
                        title: option.label,
                        state: option.id === group.value ? "on" : "off",
                      }))}
                    >
                      <View style={styles.extraButton}>
                        <Text numberOfLines={1} style={{ color: colors.fg.muted, fontSize: 12, flexShrink: 1, fontFamily: fonts.sans.medium }}>
                          {group.options.find(option => option.id === group.value)?.label || group.label}
                        </Text>
                        <ChevronDown size={13} color={colors.fg.muted} />
                      </View>
                    </MenuView>
                  ))}
                </View>
              )}
            </>
          ) : (
            <>
              <View style={styles.header}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("aiPanel.backToReasoning")}
                  onPress={() => setPage("reasoning")}
                  style={styles.iconButton}
                >
                  <ChevronLeft size={18} color={colors.fg.muted} />
                </Pressable>
                <Text accessibilityRole="header" style={[styles.title, { color: colors.fg.muted, fontFamily: fonts.sans.medium }]}>
                  {mainTitle}
                </Text>
                {permissionsPage && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => Alert.alert(t("aiPanel.permissionManagement"), t("aiPanel.permissionMenuHelp"))}
                    style={styles.help}
                  >
                    <Text style={{ color: colors.fg.muted, fontSize: 12, textDecorationLine: "underline", fontFamily: fonts.sans.regular }}>
                      {t("aiPanel.permissionLearnMore")}
                    </Text>
                  </Pressable>
                )}
              </View>
              <ScrollView
                key={page}
                style={styles.scroll}
                contentContainerStyle={styles.list}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {permissionsPage ? permission.options.map(option => {
                  const Icon = permissionIcons[option.id];
                  const selected = permission.value === option.id;
                  const tint = option.id === "full-access" ? warm : colors.fg.default;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="radio"
                      accessibilityLabel={option.label}
                      accessibilityHint={option.description}
                      accessibilityState={{ selected }}
                      onPress={() => selectPermission(option.id)}
                      style={({ pressed }) => [styles.permissionRow, (selected || pressed) && { backgroundColor: colors.bg.elevated }]}
                    >
                      <Icon size={17} color={tint} strokeWidth={1.75} />
                      <View style={styles.optionCopy}>
                        <Text style={{ color: tint, fontSize: 14, fontFamily: fonts.sans.medium }}>{option.label}</Text>
                        <Text style={{ color: colors.fg.muted, fontSize: 12, fontFamily: fonts.sans.regular }}>{option.description}</Text>
                      </View>
                      {selected && <Check size={15} color={tint} strokeWidth={2} />}
                    </Pressable>
                  );
                }) : model.options.map(option => {
                  const selected = model.value === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="radio"
                      accessibilityLabel={option.name}
                      accessibilityState={{ selected }}
                      onPress={() => {
                        if (!selected) model.onSelect(option.id);
                        setPage("reasoning");
                      }}
                      style={({ pressed }) => [styles.modelRow, (selected || pressed) && { backgroundColor: colors.bg.elevated }]}
                    >
                      <Text numberOfLines={2} style={{ flex: 1, color: colors.fg.default, fontSize: 14, fontFamily: fonts.sans.medium }}>
                        {option.name}
                      </Text>
                      {selected && <Check size={15} color={colors.fg.default} strokeWidth={2} />}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 1500 },
  anchor: { position: "absolute", left: 12, right: 12, justifyContent: "flex-end", alignItems: "flex-end" },
  bubble: {
    width: "100%",
    maxHeight: "100%",
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 10,
    shadowColor: "#000",
    shadowOpacity: 0.19,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 5, paddingTop: 3 },
  iconButton: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, fontSize: 13 },
  help: { minHeight: 36, justifyContent: "center", paddingHorizontal: 7 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { paddingHorizontal: 6, paddingBottom: 7 },
  permissionRow: {
    minHeight: 46, flexDirection: "row", alignItems: "center", gap: 9,
    paddingVertical: 6, paddingHorizontal: 9, borderRadius: 10,
  },
  optionCopy: { flex: 1, gap: 1 },
  modelRow: {
    minHeight: 42, flexDirection: "row", alignItems: "center", gap: 8,
    paddingHorizontal: 9, paddingVertical: 7, borderRadius: 10,
  },
  extras: { flexDirection: "row", justifyContent: "center", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 8 },
  extraButton: { minHeight: 34, flexDirection: "row", alignItems: "center", gap: 4 },
});
