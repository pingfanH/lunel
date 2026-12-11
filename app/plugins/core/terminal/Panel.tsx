import Header, { BaseTab, useHeaderHeight } from "@/components/Header";
import Loading from "@/components/Loading";
import { useTranslation } from "react-i18next";
import { useSessionRegistryActions } from "@/contexts/SessionRegistry";
import { radius } from "@/constants/themes";
import { useConnection } from "@/contexts/ConnectionContext";
import { useTheme } from "@/contexts/ThemeContext";
import {
  Canvas,
  FontStyle,
  Group,
  Paragraph,
  Rect,
  Skia,
  Text as SkiaText,
  useTypeface,
  type SkParagraph,
} from "@shopify/react-native-skia";
import {
  ATTR_BOLD,
  ATTR_DIM,
  ATTR_ITALIC,
  ATTR_STRIKETHROUGH,
  ATTR_UNDERLINE,
  TerminalCell,
  TerminalState,
  useTerminal,
} from "@/hooks/useTerminal";
import * as Haptics from "expo-haptics";
import * as FileSystem from "expo-file-system/legacy";
import { Audio } from "expo-av";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CornerDownLeft,
  Keyboard as KeyboardIcon,
  LoaderCircle,
  Mic,
  Plus,
  Terminal,
  X,
} from "lucide-react-native";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Keyboard,
  LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  runOnJS,
  withRepeat,
  withTiming,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import Svg, { Path } from "react-native-svg";
import { PluginPanelProps } from "../../types";

// ============================================================================
// Constants
// ============================================================================

const FONT_SIZE = 14;
const MIN_LINE_HEIGHT = Math.ceil(FONT_SIZE * 1.35);
const MONO_FONT = "JetBrainsMonoNerdFontMono-Regular";
const TERMINAL_PADDING = 8;
const TERMINAL_PADDING_RIGHT = 16;
const FLOATING_CONTROLS_REST_BOTTOM = 0;
const FLOATING_CONTROLS_KEYBOARD_PADDING = 0;
const TOOLBAR_RESERVED_HEIGHT = 60;
const QUICK_INPUT_RESERVED_HEIGHT = 0;
const { width: SCREEN_WIDTH } = Dimensions.get("window");
const MIC_WAVE_BAR_COUNT = Math.round(42 * (SCREEN_WIDTH / 390));
const MIC_WAVE_IDLE_LEVEL = 0.08;
const MIC_WAVE_DOT_SIZE = 2.5;
const MIC_WAVE_MAX_EXTRA_HEIGHT = 34;
const TERMINAL_TRANSCRIBE_ENDPOINT = "https://internal-api.lunel.dev/api/transcribe";
const MONO_FONT_ASSET = require("../../../assets/fonts/JetBrainsMonoNerdFontMono-Regular.ttf");
const MONO_FONT_BOLD_ASSET = require("../../../assets/fonts/JetBrainsMonoNerdFontMono-Bold.ttf");

function formatMicDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

const springConfig = {
  damping: 20,
  stiffness: 200,
  mass: 0.8,
};

function TrashIcon({ size = 22, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 7h16m-10 4v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SendIcon({ size = 24, color = "currentColor" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 5v14m6-8l-6-6m-6 6l6-6"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

// ============================================================================
// Toolbar key definitions
// ============================================================================

interface ToolbarKey {
  label: string;
  value: string;
  isModifier?: boolean;
  modifierType?: "ctrl" | "alt";
  icon?: React.ComponentType<{
    size: number;
    color: string;
    strokeWidth: number;
  }>;
}

const TOOLBAR_KEYS: ToolbarKey[] = [
  { label: "Esc", value: "\x1b" },
  { label: "Tab", value: "\t" },
  { label: "Ctrl", value: "", isModifier: true, modifierType: "ctrl" },
  { label: "Alt", value: "", isModifier: true, modifierType: "alt" },
  { label: "↑", value: "\x1b[A", icon: ArrowUp },
  { label: "↓", value: "\x1b[B", icon: ArrowDown },
  { label: "←", value: "\x1b[D", icon: ArrowLeft },
  { label: "→", value: "\x1b[C", icon: ArrowRight },
  { label: "Bksp", value: "\x7f" },
  { label: "Enter", value: "\r" },
  { label: "Home", value: "\x1b[H" },
  { label: "End", value: "\x1b[F" },
  { label: "PgUp", value: "\x1b[5~" },
  { label: "PgDn", value: "\x1b[6~" },
];

// ============================================================================
// Color mapping
// ============================================================================

const ANSI_COLOR_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

function resolveColor(
  colorSpec: string,
  type: "fg" | "bg",
  terminalColors: Record<string, string>,
): string {
  if (colorSpec === "default") {
    return type === "fg" ? terminalColors.fg : terminalColors.bg;
  }
  const idx = parseInt(colorSpec, 10);
  if (!isNaN(idx) && idx >= 0 && idx <= 15) {
    return terminalColors[ANSI_COLOR_KEYS[idx]] || terminalColors.fg;
  }
  // Hex color passthrough
  if (colorSpec.startsWith("#")) {
    return colorSpec;
  }
  return type === "fg" ? terminalColors.fg : terminalColors.bg;
}

// ============================================================================
// Terminal row span grouping (performance optimization)
// ============================================================================

interface Span {
  text: string;
  ascii: boolean;
  cells: number;
  fg: string;
  bg: string;
  attrs: number;
  x: number;
}

function groupCellsIntoSpans(
  row: TerminalCell[],
  cursorX: number,
  cursorStyle: number,
  terminalColors: Record<string, string>,
  reverseVideo: boolean,
): Span[] {
  const spans: Span[] = [];
  let current: Span | null = null;

  const defaultFg = reverseVideo ? terminalColors.bg : terminalColors.fg;
  const defaultBg = reverseVideo ? terminalColors.fg : terminalColors.bg;

  for (let x = 0; x < row.length; x++) {
    const cell = row[x];
    const isCursor = x === cursorX;
    const attrs = cell.attrs || 0;

    // Block cursor (styles 0, 1, 2) inverts fg/bg; underline/bar cursors use underline decoration
    const isBlockCursor = isCursor && cursorStyle <= 2;

    let fg: string;
    let bg: string;
    if (isBlockCursor) {
      fg = defaultBg;
      bg = terminalColors.cursor;
    } else {
      fg = resolveColor(cell.fg, "fg", terminalColors);
      bg = resolveColor(cell.bg, "bg", terminalColors);
      if (reverseVideo) {
        // Swap only default colors in reverse video mode
        if (cell.fg === "default") fg = defaultFg;
        if (cell.bg === "default") bg = defaultBg;
      }
    }

    // Merge underline cursor into attrs for rendering
    let effectiveAttrs = attrs;
    if (isCursor && !isBlockCursor) {
      effectiveAttrs |= ATTR_UNDERLINE;
    }

    const text = cell.char || " ";
    const ascii = text.length === 1 && text.charCodeAt(0) >= 32 && text.charCodeAt(0) <= 126;
    // The PTY already allocates the columns for wide and combining characters.
    if (
      ascii &&
      current?.ascii &&
      current.fg === fg &&
      current.bg === bg &&
      current.attrs === effectiveAttrs
    ) {
      current.text += text;
      current.cells += 1;
    } else {
      current = {
        text,
        ascii,
        cells: 1,
        fg,
        bg,
        attrs: effectiveAttrs,
        x,
      };
      spans.push(current);
    }
  }

  return spans;
}

function withAlpha(color: string, alpha: number): string {
  if (alpha >= 1) return color;
  if (color.startsWith("#")) {
    if (color.length === 7) {
      const channel = Math.max(0, Math.min(255, Math.round(alpha * 255)))
        .toString(16)
        .padStart(2, "0");
      return `${color}${channel}`;
    }
    if (color.length === 9) {
      const channel = Math.max(0, Math.min(255, Math.round(alpha * 255)))
        .toString(16)
        .padStart(2, "0");
      return `${color.slice(0, 7)}${channel}`;
    }
  }
  return color;
}

// ============================================================================
// Terminal grid
// ============================================================================

const TERMINAL_FONT_FAMILY = "Lunel Terminal";
const PARAGRAPH_CACHE_SIZE = 128;
const FONT_STYLES = [FontStyle.Normal, FontStyle.Bold, FontStyle.Italic, FontStyle.BoldItalic];

function useTerminalFont() {
  const regular = useTypeface(MONO_FONT_ASSET);
  const bold = useTypeface(MONO_FONT_BOLD_ASSET);

  return useMemo(() => {
    if (!regular) return null;

    const fonts = [regular, bold || regular, regular, bold || regular].map((face, style) => {
      const font = Skia.Font(face, FONT_SIZE);
      font.setLinearMetrics(true);
      font.setSubpixel(true);
      if (style & 2) font.setSkewX(-0.2);
      return font;
    });
    const [regularFont] = fonts;
    const cellWidth = regularFont.getGlyphWidths(regularFont.getGlyphIDs("M"))[0];
    const { ascent, descent, leading } = regularFont.getMetrics();
    const lineHeight = Math.max(MIN_LINE_HEIGHT, Math.ceil(descent - ascent + Math.max(0, leading)));
    const baseline = (lineHeight - ascent - descent) / 2;

    const family = Skia.TypefaceFontProvider.Make();
    family.registerFont(regular, TERMINAL_FONT_FAMILY);
    if (bold) family.registerFont(bold, TERMINAL_FONT_FAMILY);
    const cache = new Map<string, { paragraph: SkParagraph; baseline: number }>();

    function fallback(text: string, style: number, color: string) {
      const key = JSON.stringify([text, style, color]);
      const cached = cache.get(key);
      if (cached) return cached;
      const paragraph = Skia.ParagraphBuilder.Make({
        maxLines: 1,
        textStyle: {
          color: Skia.Color(color),
          fontFamilies: [TERMINAL_FONT_FAMILY],
          fontSize: FONT_SIZE,
          fontStyle: FONT_STYLES[style],
        },
      }, family).addText(text).build();
      // Paragraphs shape graphemes and use system font fallback. Each one
      // still starts at the column assigned by the PTY.
      paragraph.layout(cellWidth * 4);
      const result = { paragraph, baseline: paragraph.getLineMetrics()[0]?.baseline ?? baseline };
      if (cache.size >= PARAGRAPH_CACHE_SIZE) {
        const oldest = cache.keys().next();
        if (!oldest.done) cache.delete(oldest.value);
      }
      cache.set(key, result);
      return result;
    }

    return { cellWidth, lineHeight, baseline, fonts, fallback };
  }, [regular, bold]);
}

type TerminalFont = NonNullable<ReturnType<typeof useTerminalFont>>;

const SkiaTerminalRow = memo(function SkiaTerminalRow({
  row,
  rowIndex,
  cursorX,
  cursorStyle,
  terminalColors,
  reverseVideo,
  font,
}: {
  row: TerminalCell[];
  rowIndex: number;
  cursorX: number;
  cursorStyle: number;
  terminalColors: Record<string, string>;
  reverseVideo: boolean;
  font: TerminalFont;
}) {
  const spans = groupCellsIntoSpans(row, cursorX, cursorStyle, terminalColors, reverseVideo);
  const bgColor = reverseVideo ? terminalColors.fg : terminalColors.bg;
  const { cellWidth, lineHeight, baseline } = font;
  const lineY = rowIndex * lineHeight;

  return (
    <Group>
      {/* Paint backgrounds first so the continuation cell does not cover a wide glyph. */}
      {spans.map((span) => span.bg !== bgColor && (
        <Rect key={span.x} x={span.x * cellWidth} y={lineY} width={span.cells * cellWidth} height={lineHeight} color={span.bg} />
      ))}
      {spans.map((span) => {
        const x = span.x * cellWidth;
        const width = span.cells * cellWidth;
        const color = withAlpha(span.fg, span.attrs & ATTR_DIM ? 0.5 : 1);
        const style = (span.attrs & ATTR_BOLD ? 1 : 0) | (span.attrs & ATTR_ITALIC ? 2 : 0);
        const face = font.fonts[style];
        let glyph: React.ReactNode = null;
        if (span.text.trim() !== "") {
          const single = span.text.length === ((span.text.codePointAt(0) ?? 0) > 0xffff ? 2 : 1);
          if (span.ascii || (single && face.getGlyphIDs(span.text, 1)[0])) {
            glyph = <SkiaText x={x} y={lineY + baseline} text={span.text} font={face} color={color} />;
          } else {
            const fallback = font.fallback(span.text, style, color);
            glyph = <Paragraph x={x} y={lineY + baseline - fallback.baseline} width={cellWidth * 4} paragraph={fallback.paragraph} />;
          }
        }
        return (
          <Group key={span.x}>
            {glyph}
            {!!(span.attrs & ATTR_UNDERLINE) && (
              <Rect x={x} y={lineY + lineHeight - 2} width={width} height={1} color={color} />
            )}
            {!!(span.attrs & ATTR_STRIKETHROUGH) && (
              <Rect x={x} y={lineY + lineHeight * 0.52} width={width} height={1} color={color} />
            )}
          </Group>
        );
      })}
    </Group>
  );
});

const SkiaTerminalGrid = memo(function SkiaTerminalGrid({
  state,
  showCursor,
  terminalColors,
  font,
}: {
  state: TerminalState;
  showCursor: boolean;
  terminalColors: Record<string, string>;
  font: TerminalFont;
}) {
  const bgColor = state.reverseVideo ? terminalColors.fg : terminalColors.bg;
  return (
    <Canvas style={{ width: state.cols * font.cellWidth, height: state.rows * font.lineHeight, backgroundColor: bgColor }}>
      {state.buffer.map((row, y) => (
        <SkiaTerminalRow
          key={y}
          row={row}
          rowIndex={y}
          cursorX={showCursor && y === state.cursorY ? state.cursorX : -1}
          cursorStyle={state.cursorStyle}
          terminalColors={terminalColors}
          reverseVideo={state.reverseVideo}
          font={font}
        />
      ))}
    </Canvas>
  );
});

// ============================================================================
// Virtual Scrollbar
// ============================================================================

const MIN_THUMB_HEIGHT = 24;
const SCROLLBAR_ZONE_WIDTH = 40;
const THUMB_WIDTH_IDLE = 6;
const THUMB_WIDTH_ACTIVE = 16;
const SCROLL_INTERVAL_MS = 80;

function clampScrollOffset(offset: number, scrollbackLength: number) {
  "worklet";
  return Math.max(0, Math.min(scrollbackLength, Math.round(offset)));
}

const VirtualScrollbar = memo(
  ({
    scrollbackLength,
    visibleRows,
    scrollOffset,
    onScrollOffsetChange,
    trackHeight,
    terminalColors,
  }: {
    scrollbackLength: number;
    visibleRows: number;
    scrollOffset: number;
    onScrollOffsetChange: (offset: number, final: boolean) => void;
    trackHeight: number;
    terminalColors: Record<string, string>;
  }) => {
    const maxOffset = scrollbackLength;
    const totalLines = scrollbackLength + visibleRows;
    const thumbRatio = Math.min(1, visibleRows / totalLines);
    const thumbHeight = Math.min(trackHeight, Math.max(MIN_THUMB_HEIGHT, trackHeight * thumbRatio));
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);

    const thumbY = useSharedValue(
      maxOffset > 0
        ? (1 - scrollOffset / maxOffset) * maxThumbTop
        : maxThumbTop,
    );
    const thumbWidth = useSharedValue(THUMB_WIDTH_IDLE);
    const dragStartY = useSharedValue(0);
    const dragging = useSharedValue(false);
    const lastOffset = useSharedValue(-1);

    useEffect(() => {
      if (dragging.value) return;
      thumbY.value = maxOffset > 0
        ? (1 - scrollOffset / maxOffset) * maxThumbTop
        : maxThumbTop;
    }, [scrollOffset, maxOffset, maxThumbTop, dragging, thumbY]);

    const emitOffset = useCallback((y: number, final: boolean) => {
      "worklet";
      const offset = clampScrollOffset(
        maxThumbTop > 0 ? (1 - y / maxThumbTop) * maxOffset : 0,
        maxOffset,
      );
      if (final || offset !== lastOffset.value) {
        lastOffset.value = offset;
        runOnJS(onScrollOffsetChange)(offset, final);
      }
    }, [lastOffset, maxThumbTop, maxOffset, onScrollOffsetChange]);

    const tapGesture = useMemo(
      () => Gesture.Tap().onEnd((event, success) => {
        if (!success || maxThumbTop === 0) return;
        thumbY.value = Math.max(0, Math.min(maxThumbTop, event.y - thumbHeight / 2));
        emitOffset(thumbY.value, true);
      }),
      [emitOffset, maxThumbTop, thumbHeight, thumbY],
    );

    const panGesture = useMemo(
      () => Gesture.Pan()
        .enabled(maxThumbTop > 0)
        .activeOffsetY([-5, 5])
        .onStart(() => {
          dragging.value = true;
          lastOffset.value = -1;
          dragStartY.value = thumbY.value;
          thumbWidth.value = withSpring(THUMB_WIDTH_ACTIVE, { damping: 20, stiffness: 300 });
        })
        .onUpdate((event) => {
          thumbY.value = Math.max(0, Math.min(maxThumbTop, dragStartY.value + event.translationY));
          emitOffset(thumbY.value, false);
        })
        .onEnd((event, success) => {
          if (success) {
            thumbY.value = Math.max(0, Math.min(maxThumbTop, dragStartY.value + event.translationY));
          }
          emitOffset(thumbY.value, true);
        })
        .onFinalize(() => {
          dragging.value = false;
          thumbWidth.value = withSpring(THUMB_WIDTH_IDLE, { damping: 20, stiffness: 300 });
        }),
      [dragging, dragStartY, emitOffset, lastOffset, maxThumbTop, thumbWidth, thumbY],
    );

    const composedGesture = useMemo(
      () => Gesture.Race(panGesture, tapGesture),
      [panGesture, tapGesture],
    );

    const thumbAnimatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: thumbY.value }],
      width: thumbWidth.value,
      borderRadius: thumbWidth.value / 2,
    }));

    if (scrollbackLength === 0) return null;

    return (
      <GestureDetector gesture={composedGesture}>
        <Animated.View
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            width: SCROLLBAR_ZONE_WIDTH,
            height: trackHeight,
          }}
        >
          <View
            style={{
              position: "absolute",
              right: 1,
              top: 0,
              bottom: 0,
              width: THUMB_WIDTH_IDLE,
              backgroundColor: terminalColors.fg + "10",
              borderRadius: THUMB_WIDTH_IDLE / 2,
            }}
          />
          <Animated.View
            style={[
              {
                position: "absolute",
                right: 1,
                top: 0,
                height: thumbHeight,
                backgroundColor: terminalColors.fg + "50",
              },
              thumbAnimatedStyle,
            ]}
          />
        </Animated.View>
      </GestureDetector>
    );
  },
);

const TerminalViewport = memo(function TerminalViewport({
  terminalId,
  state,
  exited,
  scrollEnabled,
  scrollOffset,
  setScrollOffset,
  showCursor,
  focusInput,
  terminalColors,
  font,
}: {
  terminalId: string;
  state: TerminalState;
  exited: boolean;
  scrollEnabled: boolean;
  scrollOffset: number;
  setScrollOffset: (terminalId: string, offset: number, final: boolean) => void;
  showCursor: boolean;
  focusInput: () => void;
  terminalColors: Record<string, string>;
  font: TerminalFont;
}) {
  const scrollbackLength = scrollEnabled ? state.scrollbackLength : 0;
  const canScroll = scrollbackLength > 0;
  const currentOffset = useSharedValue(scrollOffset);
  const startOffset = useSharedValue(0);
  const lastOffset = useSharedValue(0);
  const maxOffset = useSharedValue(scrollbackLength);
  const { lineHeight } = font;

  useEffect(() => { currentOffset.value = scrollOffset; }, [currentOffset, scrollOffset]);
  useEffect(() => { maxOffset.value = scrollbackLength; }, [maxOffset, scrollbackLength]);

  const onScroll = useCallback((offset: number, final: boolean) => {
    currentOffset.value = offset;
    setScrollOffset(terminalId, offset, final);
  }, [currentOffset, setScrollOffset, terminalId]);

  const gesture = useMemo(() => Gesture.Race(
    Gesture.Pan()
      .enabled(canScroll)
      .maxPointers(1)
      .activeOffsetY([-7, 7])
      .failOffsetX([-18, 18])
      .onStart(() => {
        startOffset.value = currentOffset.value;
        lastOffset.value = currentOffset.value;
      })
      .onUpdate((event) => {
        const offset = clampScrollOffset(startOffset.value + event.translationY / lineHeight, maxOffset.value);
        if (offset !== lastOffset.value) {
          lastOffset.value = offset;
          runOnJS(onScroll)(offset, false);
        }
      })
      .onEnd((event, success) => {
        const offset = success
          ? clampScrollOffset(startOffset.value + event.translationY / lineHeight, maxOffset.value)
          : lastOffset.value;
        runOnJS(onScroll)(offset, true);
      }),
    Gesture.Tap().maxDistance(7).enabled(!exited).onEnd((_event, success) => {
      if (success) runOnJS(focusInput)();
    }),
  ), [canScroll, currentOffset, exited, focusInput, lastOffset, lineHeight, maxOffset, onScroll, startOffset]);

  return (
    <View style={{ flex: 1, backgroundColor: terminalColors.bg }}>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={{ flex: 1, overflow: "hidden", padding: TERMINAL_PADDING, paddingRight: TERMINAL_PADDING_RIGHT }}>
          <SkiaTerminalGrid
            state={state}
            showCursor={showCursor && !exited && state.cursorVisible && scrollOffset === 0}
            terminalColors={terminalColors}
            font={font}
          />
        </View>
      </GestureDetector>
      {canScroll && (
        <VirtualScrollbar
          scrollbackLength={scrollbackLength}
          visibleRows={state.rows}
          scrollOffset={Math.min(scrollOffset, scrollbackLength)}
          onScrollOffsetChange={onScroll}
          trackHeight={state.rows * lineHeight}
          terminalColors={terminalColors}
        />
      )}
    </View>
  );
});

// ============================================================================
// Terminal Toolbar
// ============================================================================

const TerminalToolbar = memo(
  ({
    colors,
    fonts,
    ctrlActive,
    altActive,
    onKeyPress,
    onToggleKeyboard,
    keyboardVisible,
    onToggleMicInput,
    micInputOpen,
    micWave,
    onCancelMicInput,
    onSendMicInput,
    micInputLoading,
    micDurationMs,
    onToggleQuickInput,
    quickInputOpen,
    quickInputText,
    onQuickInputTextChange,
    onSendQuickInput,
    quickInputRef,
  }: {
    colors: any;
    fonts: any;
    ctrlActive: boolean;
    altActive: boolean;
    onKeyPress: (key: ToolbarKey) => void;
    onToggleKeyboard?: () => void;
    keyboardVisible?: boolean;
    onToggleMicInput?: () => void;
    micInputOpen?: boolean;
    micWave: number[];
    onCancelMicInput?: () => void;
    onSendMicInput?: () => void;
    micInputLoading?: boolean;
    micDurationMs?: number;
    onToggleQuickInput?: () => void;
    quickInputOpen?: boolean;
    quickInputText: string;
    onQuickInputTextChange: (text: string) => void;
    onSendQuickInput: () => void;
    quickInputRef: React.RefObject<TextInput | null>;
  }) => {
    const { t } = useTranslation();
    const toolbarVerticalPadding = keyboardVisible ? 6 : 8;
    const [quickInputFocused, setQuickInputFocused] = useState(false);
    const micBusySpinSV = useSharedValue(0);
    const micBusySpinStyle = useAnimatedStyle(() => ({
      transform: [{ rotate: `${micBusySpinSV.value}deg` }],
    }));
    useEffect(() => {
      if (micInputLoading) {
        micBusySpinSV.value = 0;
        micBusySpinSV.value = withRepeat(
          withTiming(360, { duration: 900, easing: Easing.linear }),
          -1,
          false,
        );
      } else {
        micBusySpinSV.value = 0;
      }
    }, [micInputLoading, micBusySpinSV]);

    const leftButtonStyle = ({
      pressed,
      active,
    }: {
      pressed: boolean;
      active?: boolean;
    }) => ({
      width: 38,
      height: 38,
      borderRadius: 8,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: pressed
        ? colors.bg.raised
        : active
          ? colors.accent.default + "22"
          : colors.bg.raised,
    });

    return (
      <View
        style={{
          backgroundColor: colors.bg.base,
          borderTopWidth: (micInputOpen || quickInputOpen) ? 0 : StyleSheet.hairlineWidth,
          borderTopColor: colors.border.secondary,
          paddingHorizontal: 10,
          paddingTop: toolbarVerticalPadding,
          paddingBottom: toolbarVerticalPadding,
          position: "relative",
        }}
      >
        {/* Keyboard dismiss button — absolute top-right above quick input, only when focused */}
        {quickInputOpen && keyboardVisible && (
          <View style={{ position: "absolute", bottom: "100%", right: 10, marginBottom: 14, zIndex: 100 }}>
            <TouchableOpacity
              onPress={() => quickInputRef.current?.blur()}
              activeOpacity={0.7}
              style={{
                backgroundColor: colors.bg.raised,
                borderColor: colors.border.secondary,
                borderWidth: 0.5,
                borderRadius: 999,
                width: 45,
                height: 45,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <KeyboardIcon size={18} color={colors.fg.muted} strokeWidth={2} />
            </TouchableOpacity>
          </View>
        )}

        {/* Quick input — capsule that grows as user types */}
        {quickInputOpen && (
          <View
            style={{
              backgroundColor: colors.bg.raised,
              borderRadius: 10,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.fg.disabled,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.08,
              shadowRadius: 10,
              elevation: 3,
              flexDirection: "row",
              alignItems: "flex-end",
              overflow: "hidden",
            }}
          >
            {/* Text input — paddingVertical centers single line, grows upward as user types */}
            <TextInput
              ref={quickInputRef}
              style={{
                flex: 1,
                fontFamily: fonts.sans.regular,
                fontSize: 14,
                color: colors.fg.default,
                paddingHorizontal: 14,
                paddingVertical: 13,
                maxHeight: 160,
              }}
              multiline
              scrollEnabled
              value={quickInputText}
              onChangeText={onQuickInputTextChange}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              spellCheck={false}
              placeholderTextColor={colors.fg.muted + "88"}
              placeholder={t('terminal.typePlaceholder')}
              onFocus={() => setQuickInputFocused(true)}
              onBlur={() => setQuickInputFocused(false)}
            />

            {/* Buttons — always pinned to bottom */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                paddingLeft: 8,
                paddingRight: 6,
                paddingBottom: 6,
                gap: 6,
              }}
            >
              <TouchableOpacity
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.bg.base,
                }}
                onPress={onToggleQuickInput}
                activeOpacity={0.7}
              >
                <X size={18} color={colors.fg.muted} strokeWidth={1.8} />
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: quickInputText.trim() ? colors.accent.default : colors.bg.raised,
                  borderWidth: quickInputText.trim() ? 0 : StyleSheet.hairlineWidth,
                  borderColor: colors.fg.subtle + "50",
                }}
                onPress={onSendQuickInput}
                activeOpacity={0.7}
              >
                <SendIcon
                  size={18}
                  color={quickInputText.trim() ? '#ffffff' : colors.fg.muted}
                />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Voice capsule — in-flow, replaces toolbar row when mic is open */}
        {micInputOpen && (
          <View
            style={{
              backgroundColor: colors.bg.raised,
              borderRadius: 10,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.fg.disabled,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.08,
              shadowRadius: 10,
              elevation: 3,
              paddingHorizontal: 6,
              paddingVertical: 4,
              flexDirection: "row",
              alignItems: "center",
              minHeight: 44,
            }}
          >
            {/* Cancel */}
            <TouchableOpacity
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.bg.base,
              }}
              onPress={onCancelMicInput}
              activeOpacity={0.7}
            >
              <X size={16} color={colors.fg.default} />
            </TouchableOpacity>

            {/* Waveform */}
            <View
              style={{
                flex: 1,
                height: 32,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 6,
                gap: 2,
              }}
            >
              {micWave.map((level, idx) => {
                const activeLevel = Math.max(0, (level - MIC_WAVE_IDLE_LEVEL) / (1 - MIC_WAVE_IDLE_LEVEL));
                const barHeight = MIC_WAVE_DOT_SIZE + activeLevel * MIC_WAVE_MAX_EXTRA_HEIGHT;
                return (
                  <View
                    key={`mic-wave-${idx}`}
                    style={{
                      width: MIC_WAVE_DOT_SIZE,
                      height: barHeight,
                      borderRadius: 9999,
                      backgroundColor: colors.fg.default,
                    }}
                  />
                );
              })}
            </View>

            {/* Timer */}
            <Text style={{ color: colors.fg.muted, fontFamily: MONO_FONT, fontSize: 13, marginRight: 10, marginLeft: 2 }}>
              {formatMicDuration(micDurationMs ?? 0)}
            </Text>

            {/* Send */}
            <TouchableOpacity
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.accent.default,
                borderWidth: 0.5,
                borderColor: colors.border.secondary,
              }}
              onPress={onSendMicInput}
              disabled={!!micInputLoading}
              activeOpacity={0.7}
            >
              {micInputLoading ? (
                <Animated.View style={micBusySpinStyle}>
                  <LoaderCircle size={18} color={'#ffffff'} strokeWidth={2} />
                </Animated.View>
              ) : (
                <Check size={18} color={'#ffffff'} strokeWidth={2.5} />
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Main toolbar row — only rendered when neither mic nor quick input is open */}
        {!micInputOpen && !quickInputOpen && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable
                onPress={onToggleKeyboard}
                disabled={!onToggleKeyboard}
                style={({ pressed }) =>
                  leftButtonStyle({ pressed, active: !!keyboardVisible })
                }
              >
                <KeyboardIcon
                  size={18}
                  color={keyboardVisible ? colors.accent.default : colors.fg.muted}
                  strokeWidth={1.8}
                />
              </Pressable>
              <Pressable
                onPress={onToggleMicInput}
                style={({ pressed }) =>
                  leftButtonStyle({ pressed, active: !!micInputOpen })
                }
              >
                <Mic
                  size={18}
                  color={micInputOpen ? colors.accent.default : colors.fg.muted}
                  strokeWidth={2}
                />
              </Pressable>
              <Pressable
                onPress={onToggleQuickInput}
                style={({ pressed }) =>
                  leftButtonStyle({ pressed, active: !!quickInputOpen })
                }
              >
                <CornerDownLeft
                  size={18}
                  color={quickInputOpen ? colors.accent.default : colors.fg.muted}
                  strokeWidth={2}
                />
              </Pressable>
            </View>

            <View style={{ flex: 1, minWidth: 0 }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerStyle={{ gap: 6, paddingRight: 2 }}
              >
                {TOOLBAR_KEYS.map((key) => {
                  const isActive =
                    (key.modifierType === "ctrl" && ctrlActive) ||
                    (key.modifierType === "alt" && altActive);
                  const iconColor = isActive
                    ? colors.accent.default
                    : key.isModifier
                      ? colors.fg.muted
                      : colors.fg.default;

                  return (
                    <Pressable
                      key={key.label}
                      onPress={() => onKeyPress(key)}
                      style={({ pressed }) => ({
                        height: 38,
                        minWidth: 42,
                        borderRadius: 8,
                        alignItems: "center",
                        justifyContent: "center",
                        paddingHorizontal: 8,
                        backgroundColor: pressed
                          ? colors.bg.raised
                          : isActive
                            ? colors.accent.default + "22"
                            : colors.bg.raised,
                      })}
                    >
                      {key.icon ? (
                        <key.icon size={18} color={iconColor} strokeWidth={2.5} />
                      ) : (
                        <Text
                          style={{
                            fontSize: 13,
                            fontFamily: fonts.sans.medium,
                            color: iconColor,
                          }}
                        >
                          {key.label}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        )}

      </View>
    );
  },
);

// ============================================================================
// Key mapping
// ============================================================================

function mapSpecialKey(key: string, appCursorKeys: boolean): string | null {
  // In application cursor keys mode, arrows send ESC O instead of ESC [
  const csi = appCursorKeys ? "\x1bO" : "\x1b[";
  switch (key) {
    case "Backspace":
      return "\x7f";
    case "Tab":
      return "\t";
    case "Escape":
      return "\x1b";
    case "ArrowUp":
      return csi + "A";
    case "ArrowDown":
      return csi + "B";
    case "ArrowRight":
      return csi + "C";
    case "ArrowLeft":
      return csi + "D";
    default:
      return null;
  }
}

// ============================================================================
// Tab types
// ============================================================================

interface TerminalTab extends BaseTab {
  terminalId?: string;
  exited?: boolean;
  exitCode?: number;
}

// ============================================================================
// AnimatedTerminalTab (reused from original)
// ============================================================================

const AnimatedTerminalTab = memo(
  ({
    tab,
    isActive,
    isLast,
    showDivider,
    targetWidth,
    colors,
    onPress,
    onClose,
    isNew,
    showIcon = true,
  }: {
    tab: TerminalTab;
    isActive: boolean;
    isLast: boolean;
    showDivider: boolean;
    targetWidth: number;
    colors: any;
    onPress: () => void;
    onClose: () => void;
    isNew: boolean;
    showIcon?: boolean;
  }) => {
    const { fonts } = useTheme();
    const width = useSharedValue(isNew ? 0 : targetWidth);
    const opacity = useSharedValue(isNew ? 0 : 1);

    useEffect(() => {
      width.value = withSpring(targetWidth, springConfig);
      opacity.value = withSpring(1, springConfig);
    }, [targetWidth]);

    const animatedStyle = useAnimatedStyle(() => ({
      width: width.value,
      opacity: opacity.value,
    }));

    const handlePress = () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onPress();
    };

    const handleClose = () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onClose();
    };

    return (
      <Animated.View style={[animatedStyle, { overflow: "hidden", height: "100%" }]}>
        <TouchableOpacity
          onPress={handlePress}
          activeOpacity={0.8}
          style={{
            height: "100%",
            paddingLeft: 12,
            paddingRight: 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: isActive ? colors.bg.base : "transparent",
            borderRightWidth: isLast ? 0 : 0.5,
            borderRightColor: colors.bg.raised,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 6 }}>
            {showIcon ? (
              <Terminal
                size={14}
                color={isActive ? colors.fg.default : colors.fg.muted}
                strokeWidth={2}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={{
                fontSize: 13,
                fontFamily: isActive ? fonts.sans.semibold : fonts.sans.regular,
                color: isActive ? colors.fg.default : colors.fg.muted,
                flex: 1,
              }}
            >
              {tab.title}
              {tab.exited ? ` [${tab.exitCode ?? "?"}]` : ""}
            </Text>
          </View>
          <TouchableOpacity
            onPress={handleClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <X size={13} color={isActive ? colors.fg.default : colors.fg.muted} strokeWidth={2} />
          </TouchableOpacity>
        </TouchableOpacity>
      </Animated.View>
    );
  },
);

// ============================================================================
// Main Panel
// ============================================================================

export default function TerminalPanel({
  instanceId,
  isActive,
  bottomBarHeight,
}: PluginPanelProps) {
  const { t } = useTranslation();
  const { colors, radius, fonts } = useTheme();
  const headerHeight = useHeaderHeight();
  const { status } = useConnection();
  const isConnected = status === "connected";
  const { register, unregister } = useSessionRegistryActions();
  const { bottom: bottomInset } = useSafeAreaInsets();

  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState("");
  const [viewport, setViewport] = useState<{ width: number; height: number }>();
  const terminalFont = useTerminalFont();
  const [cursorVisible, setCursorVisible] = useState(true);
  const [, setActiveTerminalVersion] = useState(0);
  const inputRef = useRef<TextInput>(null);
  const processedLengthRef = useRef(0);
  const scrollOffsetRef = useRef(new Map<string, number>());
  const sentScrollOffsets = useRef(new Map<string, number>());
  const scrollTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const terminalStatesRef = useRef<Map<string, TerminalState>>(new Map());
  const [, setScrollRenderKey] = useState(0);
  const ctrlActiveRef = useRef(false);
  const altActiveRef = useRef(false);
  const [ctrlActive, setCtrlActive] = useState(false);
  const [altActive, setAltActive] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [quickInputVisible, setQuickInputVisible] = useState(false);
  const [micInputVisible, setMicInputVisible] = useState(false);
  const [micInputLoading, setMicInputLoading] = useState(false);
  const [quickInputText, setQuickInputText] = useState("");
  const quickInputRef = useRef<TextInput>(null);
  const micRecordingRef = useRef<Audio.Recording | null>(null);
  const [micWave, setMicWave] = useState<number[]>(
    () => Array.from({ length: MIC_WAVE_BAR_COUNT }, () => MIC_WAVE_IDLE_LEVEL)
  );
  const latestMicLevelRef = useRef(MIC_WAVE_IDLE_LEVEL);
  const micWaveIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [micDurationMs, setMicDurationMs] = useState(0);

  const updateMicEqualizer = useCallback((metering?: number) => {
    const normalized = typeof metering === "number"
      ? Math.max(0, Math.min(1, (metering + 40) / 40))
      : MIC_WAVE_IDLE_LEVEL;
    const gated = normalized < 0.25 ? 0 : normalized;
    latestMicLevelRef.current = Math.max(
      MIC_WAVE_IDLE_LEVEL,
      Math.min(1, gated * (0.9 + Math.random() * 0.2))
    );
  }, []);

  const resetMicEqualizer = useCallback(() => {
    latestMicLevelRef.current = MIC_WAVE_IDLE_LEVEL;
    setMicWave(Array.from({ length: MIC_WAVE_BAR_COUNT }, () => MIC_WAVE_IDLE_LEVEL));
  }, []);

  const terminalColors = colors.terminal as Record<string, string>;

  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const keyboardHeightSV = useSharedValue(0);

  useKeyboardHandler(
    {
      onMove: e => {
        "worklet";
        keyboardHeightSV.value = e.height;
      },
      onStart: e => {
        "worklet";
        runOnJS(setKeyboardVisible)(e.height > 0);
      },
      onEnd: e => {
        "worklet";
        keyboardHeightSV.value = e.height;
        runOnJS(setKeyboardHeight)(e.height);
      },
    },
    [],
  );

  // Reset input states on new connection
  const prevIsConnectedRef = useRef(false);
  useEffect(() => {
    if (isConnected && !prevIsConnectedRef.current) {
      setQuickInputVisible(false);
      setMicInputVisible(false);
      setCtrlActive(false);
      setAltActive(false);
      ctrlActiveRef.current = false;
      altActiveRef.current = false;
    }
    prevIsConnectedRef.current = isConnected;
  }, [isConnected]);

  // Cursor blink
  useEffect(() => {
    const interval = setInterval(() => {
      setCursorVisible((v) => !v);
    }, 530);
    return () => clearInterval(interval);
  }, []);

  // useTerminal hook
  const { spawn, write, resize, kill, scroll } = useTerminal({
    onState: (terminalId, state) => {
      terminalStatesRef.current.set(terminalId, state);
      const activeTab = tabs.find((tab) => tab.id === activeTabId);

      if (activeTab?.terminalId === terminalId) {
        setActiveTerminalVersion((version) => version + 1);
      }

      const title = state.title;
      if (title && tabs.some((tab) => tab.terminalId === terminalId && tab.title !== title)) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.terminalId === terminalId && tab.title !== title
              ? { ...tab, title }
              : tab,
          ),
        );
      }
    },
    onExit: (terminalId, code) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.terminalId === terminalId
            ? { ...t, exited: true, exitCode: code }
            : t,
        ),
      );
      setActiveTerminalVersion((version) => version + 1);
    },
  });

  const cancelScroll = useCallback((terminalId: string) => {
    clearTimeout(scrollTimers.current.get(terminalId));
    scrollTimers.current.delete(terminalId);
  }, []);

  useEffect(() => {
    const timers = scrollTimers.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, [isConnected]);

  const setScrollOffset = useCallback((terminalId: string, offset: number, final: boolean) => {
    if (!isConnected) return;
    const state = terminalStatesRef.current.get(terminalId);
    if (!state) return;
    scrollOffsetRef.current.set(terminalId, clampScrollOffset(offset, state.scrollbackLength));

    const flush = () => {
      cancelScroll(terminalId);
      const target = scrollOffsetRef.current.get(terminalId) ?? 0;
      if (target !== (sentScrollOffsets.current.get(terminalId) ?? 0)) {
        sentScrollOffsets.current.set(terminalId, target);
        scroll(terminalId, target);
        setScrollRenderKey((key) => key + 1);
      }
    };
    if (final) flush();
    else if (!scrollTimers.current.has(terminalId)) {
      scrollTimers.current.set(terminalId, setTimeout(flush, SCROLL_INTERVAL_MS));
    }
  }, [cancelScroll, isConnected, scroll]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setViewport((previous) => previous?.width === width && previous.height === height ? previous : { width, height });
    }
  }, []);

  const cols = terminalFont && viewport
    ? Math.max(1, Math.min(240, Math.floor((viewport.width - TERMINAL_PADDING - TERMINAL_PADDING_RIGHT) / terminalFont.cellWidth)))
    : 80;
  const rows = terminalFont && viewport
    ? Math.max(1, Math.min(100, Math.floor((viewport.height - TERMINAL_PADDING * 2) / terminalFont.lineHeight)))
    : 24;
  const dimensions = { cols, rows };

  // Resize all active terminals when dimensions change
  const dimensionsRef = useRef(dimensions);
  dimensionsRef.current = dimensions;
  useEffect(() => {
    for (const tab of tabs) {
      if (tab.terminalId && !tab.exited) {
        resize(tab.terminalId, dimensions.cols, dimensions.rows).catch(
          () => {},
        );
      }
    }
  }, [dimensions.cols, dimensions.rows]);

  const getTabWidth = useCallback(() => 120, []);

  const createNewTab = useCallback(async () => {
    if (!isConnected) return;

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const newId = Date.now().toString();
    const newTab: TerminalTab = {
      id: newId,
      title: t('nav.terminal'),
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newId);
    setQuickInputVisible(false);
    setQuickInputText("");
    if (micRecordingRef.current) {
      micRecordingRef.current.stopAndUnloadAsync().catch(() => {});
      micRecordingRef.current = null;
    }
    if (micWaveIntervalRef.current) {
      clearInterval(micWaveIntervalRef.current);
      micWaveIntervalRef.current = null;
    }
    setMicInputVisible(false);
    resetMicEqualizer();

    try {
      const initialSize = dimensionsRef.current;
      const terminalId = await spawn(initialSize);
      const { cols, rows } = dimensionsRef.current;
      if (cols !== initialSize.cols || rows !== initialSize.rows) {
        void resize(terminalId, cols, rows).catch(() => {});
      }
      setTabs((prev) =>
        prev.map((t) => (t.id === newId ? { ...t, terminalId } : t)),
      );
      // Auto-focus to bring up keyboard for new terminal
      setTimeout(() => focusInput(), 200);
    } catch (err) {
      setTabs((prev) => prev.filter((t) => t.id !== newId));
      Alert.alert(t('common.error'), err instanceof Error ? err.message : String(err));
    }
  }, [isConnected, resize, spawn]);

  const closeTab = useCallback(
    async (tabId: string) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      // Stop mic if running
      if (micRecordingRef.current) {
        micRecordingRef.current.stopAndUnloadAsync().catch(() => {});
        micRecordingRef.current = null;
      }
      if (micWaveIntervalRef.current) {
        clearInterval(micWaveIntervalRef.current);
        micWaveIntervalRef.current = null;
      }
      setMicInputVisible(false);
      setQuickInputVisible(false);
      setQuickInputText("");
      resetMicEqualizer();

      const tab = tabs.find((t) => t.id === tabId);
      if (tab?.terminalId) {
        cancelScroll(tab.terminalId);
        sentScrollOffsets.current.delete(tab.terminalId);
        scrollOffsetRef.current.delete(tab.terminalId);
        terminalStatesRef.current.delete(tab.terminalId);
        if (!tab.exited) {
          try {
            await kill(tab.terminalId);
          } catch {}
        }
      }

      const newTabs = tabs.filter((t) => t.id !== tabId);
      setTabs(newTabs);

      if (activeTabId === tabId) {
        if (newTabs.length > 0) {
          const index = tabs.findIndex((t) => t.id === tabId);
          const newActiveTab = newTabs[Math.max(0, index - 1)];
          setActiveTabId(newActiveTab.id);
        } else {
          setActiveTabId("");
        }
      }
    },
    [tabs, activeTabId, cancelScroll, kill],
  );

  // Keyboard input
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activeTerminalState = activeTab?.terminalId
    ? terminalStatesRef.current.get(activeTab.terminalId)
    : undefined;
  const controlsBottomOffset =
    keyboardHeight > 0
      ? Math.max(
          0,
          keyboardHeight -
            bottomBarHeight +
            (Platform.OS === "ios" ? 0 : bottomInset),
        )
      : FLOATING_CONTROLS_REST_BOTTOM;
  const hasBottomControls = !!(tabs.length > 0 && activeTab && !activeTab.exited);
  const controlsReserve = hasBottomControls
    ? TOOLBAR_RESERVED_HEIGHT +
      (quickInputVisible ? QUICK_INPUT_RESERVED_HEIGHT : 0) +
      controlsBottomOffset
    : 0;
  const floatingControlsAnimatedStyle = useAnimatedStyle(() => {
    if (keyboardHeightSV.value > 0) {
      return { bottom: Math.max(0, keyboardHeightSV.value - bottomBarHeight + (Platform.OS === "ios" ? 0 : bottomInset)) };
    }
    return { bottom: FLOATING_CONTROLS_REST_BOTTOM };
  });

  // Snap to bottom when user types (standard terminal UX)
  const snapToBottom = useCallback(() => {
    if (activeTab?.terminalId) setScrollOffset(activeTab.terminalId, 0, true);
  }, [activeTab?.terminalId, setScrollOffset]);

  const handleKeyPress = useCallback(
    (e: { nativeEvent: { key: string } }) => {
      const key = e.nativeEvent.key;
      const appCursorKeys = activeTerminalState?.appCursorKeys || false;
      const mapped = mapSpecialKey(key, appCursorKeys);
      if (activeTab?.terminalId && mapped && !activeTab.exited) {
        snapToBottom();
        write(activeTab.terminalId, mapped);
      }
    },
    [
      activeTab?.terminalId,
      activeTab?.exited,
      activeTerminalState?.appCursorKeys,
      write,
      snapToBottom,
    ],
  );

  const handleChangeText = useCallback(
    (text: string) => {
      if (activeTab?.terminalId && !activeTab.exited) {
        snapToBottom();
        const newChars = text.slice(processedLengthRef.current);
        if (newChars) {
          let dataToSend = newChars;
          if (ctrlActiveRef.current) {
            const code = newChars.charAt(0).toLowerCase().charCodeAt(0) - 96;
            if (code >= 1 && code <= 26) {
              dataToSend = String.fromCharCode(code) + newChars.slice(1);
            }
            ctrlActiveRef.current = false;
            setCtrlActive(false);
          } else if (altActiveRef.current) {
            dataToSend = "\x1b" + newChars;
            altActiveRef.current = false;
            setAltActive(false);
          } else if (newChars.length > 1 && activeTerminalState?.bracketedPaste) {
            // Multi-char input is likely a paste — wrap with bracketed paste sequences
            dataToSend = "\x1b[200~" + newChars + "\x1b[201~";
          }
          write(activeTab.terminalId, dataToSend);
        }
      }
      processedLengthRef.current = text.length;
      if (text.length > 100) {
        processedLengthRef.current = 0;
        inputRef.current?.setNativeProps({ text: "" });
      }
    },
    [
      activeTab?.terminalId,
      activeTab?.exited,
      activeTerminalState?.bracketedPaste,
      write,
      snapToBottom,
    ],
  );

  const handleSubmit = useCallback(() => {
    if (activeTab?.terminalId && !activeTab.exited) {
      snapToBottom();
      write(activeTab.terminalId, "\r");
    }
  }, [activeTab?.terminalId, activeTab?.exited, write, snapToBottom]);

  const handleToolbarKey = useCallback(
    (key: ToolbarKey) => {
      if (!activeTab?.terminalId || activeTab.exited) return;

      if (key.isModifier) {
        if (key.modifierType === "ctrl") {
          const next = !ctrlActiveRef.current;
          ctrlActiveRef.current = next;
          setCtrlActive(next);
          altActiveRef.current = false;
          setAltActive(false);
        } else if (key.modifierType === "alt") {
          const next = !altActiveRef.current;
          altActiveRef.current = next;
          setAltActive(next);
          ctrlActiveRef.current = false;
          setCtrlActive(false);
        }
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        return;
      }

      let data = key.value;

      // Remap arrow key toolbar values for application cursor keys mode
      const appCK = activeTerminalState?.appCursorKeys;
      if (appCK) {
        if (data === "\x1b[A") data = "\x1bOA";
        else if (data === "\x1b[B") data = "\x1bOB";
        else if (data === "\x1b[C") data = "\x1bOC";
        else if (data === "\x1b[D") data = "\x1bOD";
      }

      if (ctrlActiveRef.current && data.length === 1) {
        const code = data.toLowerCase().charCodeAt(0) - 96;
        if (code >= 1 && code <= 26) {
          data = String.fromCharCode(code);
        }
        ctrlActiveRef.current = false;
        setCtrlActive(false);
      } else if (altActiveRef.current) {
        data = "\x1b" + data;
        altActiveRef.current = false;
        setAltActive(false);
      }

      snapToBottom();
      write(activeTab.terminalId, data);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [activeTab?.terminalId, activeTab?.exited, activeTerminalState?.appCursorKeys, write, snapToBottom],
  );

  // Focus input when terminal is tapped
  // On Android, .focus() on an already-focused input with hidden keyboard does nothing,
  // so we blur first to force the keyboard to reappear
  const focusInput = useCallback(() => {
    if (Platform.OS === "android") {
      inputRef.current?.blur();
      setTimeout(() => inputRef.current?.focus(), 100);
    } else {
      inputRef.current?.focus();
    }
  }, []);

  // Toggle keyboard visibility
  const toggleKeyboard = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (keyboardVisible) {
      Keyboard.dismiss();
    } else {
      focusInput();
    }
  }, [keyboardVisible, focusInput]);

  // Quick input
  const sendQuickInput = useCallback(() => {
    if (!activeTab?.terminalId || activeTab.exited) return;
    if (!quickInputText.trim()) return;
    snapToBottom();
    write(activeTab.terminalId, quickInputText + "\r");
    setQuickInputText("");
  }, [activeTab?.terminalId, activeTab?.exited, quickInputText, write, snapToBottom]);


  const toggleQuickInput = useCallback(() => {
    if (quickInputVisible) {
      setQuickInputText("");
      if (keyboardVisible) {
        inputRef.current?.focus();
      } else {
        Keyboard.dismiss();
      }
      setQuickInputVisible(false);
    } else {
      setMicInputVisible(false);
      setQuickInputVisible(true);
      setTimeout(() => quickInputRef.current?.focus(), 50);
    }
  }, [quickInputVisible, keyboardVisible]);

  const startMicRecording = useCallback(async () => {
    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        t('terminal.micPermTitle'),
        t('terminal.micPermDesc')
      );
      return;
    }
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });
    const recording = new Audio.Recording();
    recording.setProgressUpdateInterval(100);
    recording.setOnRecordingStatusUpdate((status) => {
      if (!status.isRecording) {
        latestMicLevelRef.current = MIC_WAVE_IDLE_LEVEL;
        return;
      }
      setMicDurationMs(status.durationMillis ?? 0);
      updateMicEqualizer(typeof status.metering === "number" ? status.metering : undefined);
    });
    await recording.prepareToRecordAsync({
      ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
      isMeteringEnabled: true,
    } as Audio.RecordingOptions);
    await recording.startAsync();
    setMicDurationMs(0);
    micRecordingRef.current = recording;
  }, [updateMicEqualizer]);

  const stopMicRecording = useCallback(async (): Promise<string | null> => {
    const recording = micRecordingRef.current;
    if (!recording) return null;
    micRecordingRef.current = null;
    if (micWaveIntervalRef.current) {
      clearInterval(micWaveIntervalRef.current);
      micWaveIntervalRef.current = null;
    }
    try {
      await recording.stopAndUnloadAsync();
    } catch {
      // noop
    }
    recording.setOnRecordingStatusUpdate(null);
    const uri = recording.getURI();
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
      });
    } catch {
      // noop
    }
    resetMicEqualizer();
    return uri;
  }, [resetMicEqualizer]);

  const toggleMicInput = useCallback(() => {
    if (micInputVisible) {
      setMicInputVisible(false);
      stopMicRecording().catch(() => {});
      inputRef.current?.focus();
    } else {
      setQuickInputVisible(false);
      setMicInputVisible(true);
      startMicRecording().catch((err) => {
        console.error("Terminal mic start error:", err);
        setMicInputVisible(false);
      });
    }
  }, [micInputVisible, startMicRecording, stopMicRecording]);

  const cancelMicInput = useCallback(() => {
    setMicInputVisible(false);
    stopMicRecording().catch(() => {});
  }, [stopMicRecording]);

  const sendMicInput = useCallback(async () => {
    if (micInputLoading) return;
    setMicInputLoading(true);
    try {
      const uri = await stopMicRecording();
      if (!uri) {
        return;
      }
      const audioBase64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const res = await fetch(TERMINAL_TRANSCRIBE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio: audioBase64 }),
      });
      if (!res.ok) {
        throw new Error(`Transcription failed (${res.status})`);
      }
      const data = (await res.json()) as { text?: string };
      const transcribed = (data.text || "").trim();
      setMicInputVisible(false);
      if (transcribed) {
        setQuickInputText(transcribed);
        setQuickInputVisible(true);
        setTimeout(() => quickInputRef.current?.focus(), 50);
      } else {
        inputRef.current?.focus();
      }
    } catch (err) {
      console.error("Terminal voice transcription error:", err);
    } finally {
      setMicInputLoading(false);
    }
  }, [micInputLoading, stopMicRecording]);

  // Drive the waveform from real metering while mic is open
  useEffect(() => {
    if (micInputVisible) {
      resetMicEqualizer();
      if (micWaveIntervalRef.current) clearInterval(micWaveIntervalRef.current);
      micWaveIntervalRef.current = setInterval(() => {
        const next = latestMicLevelRef.current;
        setMicWave((prev) => {
          const shifted = prev.slice(1);
          shifted.push(next);
          return shifted;
        });
      }, 100);
    } else if (micWaveIntervalRef.current) {
      clearInterval(micWaveIntervalRef.current);
      micWaveIntervalRef.current = null;
    }
  }, [micInputVisible, resetMicEqualizer]);

  useEffect(() => {
    return () => {
      if (micRecordingRef.current) {
        micRecordingRef.current.stopAndUnloadAsync().catch(() => {});
        micRecordingRef.current = null;
      }
      if (micWaveIntervalRef.current) {
        clearInterval(micWaveIntervalRef.current);
        micWaveIntervalRef.current = null;
      }
    };
  }, []);

  const renderTerminalTab = useCallback(
    (
      tab: TerminalTab,
      isActive: boolean,
      isLast: boolean,
      showDivider: boolean,
      targetWidth: number,
      onPress: () => void,
      onClose: () => void,
      isNew: boolean,
    ) => (
      <AnimatedTerminalTab
        tab={tab}
        isActive={isActive}
        isLast={isLast}
        showDivider={showDivider}
        targetWidth={targetWidth}
        colors={colors}
        onPress={onPress}
        onClose={onClose}
        isNew={isNew}
        showIcon={false}
      />
    ),
    [colors],
  );

  const reconnectRefreshTerminal = useCallback(async (tabId: string) => {
    setMicInputLoading(false);
    setMicInputVisible(false);
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab?.terminalId || tab.exited) return;
    try {
      await resize(tab.terminalId, dimensionsRef.current.cols, dimensionsRef.current.rows);
    } finally {
      setMicInputLoading(false);
    }
  }, [resize, tabs]);

  useEffect(() => {
    register('terminal', {
      sessions: tabs,
      activeSessionId: activeTabId || null,
      onSessionPress: setActiveTabId,
      onSessionClose: closeTab,
      onCreateSession: createNewTab,
      onReconnectRefreshSession: reconnectRefreshTerminal,
    });
  }, [tabs, activeTabId, register, closeTab, createNewTab, reconnectRefreshTerminal]);

  useEffect(() => () => unregister('terminal'), [unregister]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg.base }}>
      {/* Header */}
      <Header
        title={activeTab?.title || t('nav.terminal')}
        colors={colors}
        showBottomBorder={tabs.length > 0}
      />

      {/* Hidden keyboard input */}
      <TextInput
        ref={inputRef}
        style={{
          position: "absolute",
          opacity: 0,
          height: 1,
          width: 1,
          top: -100,
        }}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        textContentType="none"
        importantForAutofill="no"
        spellCheck={false}
        keyboardType={
          Platform.OS === "ios" ? "ascii-capable" : "visible-password"
        }
        returnKeyType="default"
        blurOnSubmit={false}
        multiline={false}
        onKeyPress={handleKeyPress}
        onChangeText={handleChangeText}
        onSubmitEditing={handleSubmit}
      />

      {/* Terminal Content */}
      <View style={{ flex: 1, paddingBottom: controlsReserve }}>
        <View style={{ flex: 1 }} onLayout={onLayout}>
          {tabs.length === 0 ? (
            <View
              style={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                gap: 20,
              }}
            >
              <View style={{ alignItems: "center", gap: 8 }}>
                <Terminal size={48} color={colors.fg.muted} strokeWidth={1.5} />
                <Text style={{ color: colors.fg.muted, fontSize: 16, fontFamily: fonts.sans.regular }}>
                  {isConnected ? t('common.noTerminalsOpen') : t('common.notConnected')}
                </Text>
              </View>
              {isConnected && (
                <TouchableOpacity
                  onPress={createNewTab}
                  style={{
                    alignItems: "center",
                    backgroundColor: colors.bg.raised,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    borderRadius: 10,
                  }}
                >
                  <Text
                    style={{
                      color: colors.fg.default,
                      fontSize: 14,
                      fontFamily: fonts.sans.medium,
                    }}
                  >
                    {t('common.openNewTerminal')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            tabs.map((tab) => {
              const terminalState = tab.terminalId
                ? terminalStatesRef.current.get(tab.terminalId)
                : undefined;

              return (
                <View
                  key={tab.id}
                  style={{
                    flex: 1,
                    display: activeTabId === tab.id ? "flex" : "none",
                  }}
                >
                  {terminalState && terminalFont && tab.terminalId ? (
                    <TerminalViewport
                      terminalId={tab.terminalId}
                      state={terminalState}
                      exited={!!tab.exited}
                      scrollEnabled={isConnected && !tab.exited}
                      scrollOffset={scrollOffsetRef.current.get(tab.terminalId) ?? 0}
                      setScrollOffset={setScrollOffset}
                      showCursor={cursorVisible}
                      focusInput={focusInput}
                      terminalColors={terminalColors}
                      font={terminalFont}
                    />
                  ) : (
                    <View style={{ flex: 1, backgroundColor: terminalColors.bg, justifyContent: "center", alignItems: "center" }}>
                      {tab.exited ? (
                        <Text style={{ fontFamily: MONO_FONT, fontSize: FONT_SIZE, color: terminalColors.fg, opacity: 0.5 }}>
                          Process exited with code {tab.exitCode ?? "?"}
                        </Text>
                      ) : <Loading color={terminalColors.fg} />}
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      </View>

      {hasBottomControls && (
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              right: 0,
            },
            floatingControlsAnimatedStyle,
          ]}
        >
          {/* Toolbar — always visible at the bottom, above the keyboard */}
          <TerminalToolbar
            colors={colors}
            fonts={fonts}
            ctrlActive={ctrlActive}
            altActive={altActive}
            onKeyPress={handleToolbarKey}
            onToggleKeyboard={toggleKeyboard}
            keyboardVisible={keyboardVisible}
            onToggleMicInput={toggleMicInput}
            micInputOpen={micInputVisible}
            micWave={micWave}
            onCancelMicInput={cancelMicInput}
            onSendMicInput={sendMicInput}
            micInputLoading={micInputLoading}
            micDurationMs={micDurationMs}
            onToggleQuickInput={toggleQuickInput}
            quickInputOpen={quickInputVisible}
            quickInputText={quickInputText}
            onQuickInputTextChange={setQuickInputText}
            onSendQuickInput={sendQuickInput}
            quickInputRef={quickInputRef}
          />
        </Animated.View>
      )}
    </View>
  );
}
