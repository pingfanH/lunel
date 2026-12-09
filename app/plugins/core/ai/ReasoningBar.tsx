import { useTheme } from "@/contexts/ThemeContext";
import { ChevronRight, RotateCcw } from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

type Effort = { id: string; label: string };

export default function ReasoningBar({ efforts, value, defaultEffort, modelName, onSelect, onReset, onOpenModels, leadingAction }: {
  efforts: Effort[];
  value: string;
  defaultEffort?: string;
  modelName: string;
  onSelect: (id: string) => void;
  onReset?: () => void;
  onOpenModels?: () => void;
  leadingAction?: ReactNode;
}) {
  const { colors, fonts } = useTheme();
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const chosenIndex = efforts.findIndex(option => option.id === (value || defaultEffort));
  const activeIndex = dragIndex ?? chosenIndex;
  const active = efforts[activeIndex];
  const activeLabel = active
    ? t(`aiPanel.effortLevels.${active.id}`, { defaultValue: active.label })
    : t(efforts.length ? "common.default" : "aiPanel.effortUnavailable");

  const drag = useMemo(() => {
    const toIndex = (x: number) => Math.min(efforts.length - 1, Math.max(0, Math.floor(x * efforts.length / width)));
    return Gesture.Pan()
      .enabled(width > 0 && efforts.length > 1)
      .runOnJS(true)
      .activeOffsetX([-6, 6])
      .failOffsetY([-10, 10])
      .onUpdate(({ x }) => setDragIndex(toIndex(x)))
      .onEnd(({ x }) => onSelect(efforts[toIndex(x)].id))
      .onFinalize(() => setDragIndex(null));
  }, [efforts, onSelect, width]);

  return (
    <View style={styles.card}>
      <View style={styles.heading}>
        {!!leadingAction && <View style={styles.leadingAction}>{leadingAction}</View>}
        <Text
          accessibilityRole="header"
          accessibilityLabel={t("aiPanel.reasoningTitle") + " · " + activeLabel}
          style={{ color: colors.blue, fontSize: 16, fontFamily: fonts.sans.semibold }}
        >
          {activeLabel}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("aiPanel.modelTitle") + " · " + modelName}
          onPress={onOpenModels}
          disabled={!onOpenModels}
          style={styles.modelButton}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.fg.muted, fontFamily: fonts.sans.medium }}>
            {modelName}
          </Text>
          {!!onOpenModels && <ChevronRight color={colors.fg.muted} size={15} />}
        </Pressable>
        {!!onReset && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("aiPanel.resetEffort")}
            hitSlop={6}
            onPress={onReset}
            style={styles.reset}
          >
            <RotateCcw color={colors.fg.muted} size={17} />
          </Pressable>
        )}
      </View>
      {efforts.length > 0 && (
        <GestureDetector gesture={drag}>
          <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={styles.stops}>
            <View pointerEvents="none" style={[styles.track, { backgroundColor: colors.bg.elevated }]}>
              <View style={[styles.fill, { backgroundColor: colors.blue, width: activeIndex === efforts.length - 1 ? "100%" : `${100 * Math.max(0, activeIndex + 0.5) / efforts.length}%` }]} />
            </View>
            {efforts.map((effort, index) => (
              <Pressable
                key={effort.id}
                accessibilityRole="radio"
                accessibilityLabel={t(`aiPanel.effortLevels.${effort.id}`, { defaultValue: effort.label })}
                accessibilityState={{ selected: index === activeIndex }}
                style={styles.stop}
                onPress={() => onSelect(effort.id)}
              >
                <View style={index === activeIndex ? styles.thumb : [
                  styles.tick,
                  { backgroundColor: index < activeIndex ? "#FFFFFFA6" : colors.fg.subtle },
                ]} />
              </Pressable>
            ))}
          </View>
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: "stretch", paddingHorizontal: 12, paddingTop: 9, paddingBottom: 6 },
  heading: { alignItems: "center", paddingHorizontal: 40 },
  modelButton: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 5, minHeight: 29 },
  leadingAction: { position: "absolute", top: -4, left: -4 },
  reset: { position: "absolute", top: -2, right: 0, width: 32, height: 32, justifyContent: "center", alignItems: "center" },
  stops: { flexDirection: "row", height: 42, alignItems: "center" },
  track: { position: "absolute", left: 0, right: 0, height: 23, borderRadius: 20, overflow: "hidden" },
  fill: { height: "100%" },
  stop: { flex: 1, alignItems: "center", justifyContent: "center", height: "100%" },
  tick: { width: 4, height: 4, borderRadius: 2 },
  thumb: { width: 27, height: 27, borderRadius: 14, backgroundColor: "#FFFFFF", elevation: 2, shadowOpacity: 0.15, shadowRadius: 3 },
});
