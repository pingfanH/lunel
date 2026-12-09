import { usePlugins } from "@/plugins";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/contexts/ThemeContext";
import DrawerContent from "@/components/DrawerContent";
import { Drawer } from "expo-router/drawer";
import * as NavigationBar from "expo-navigation-bar";
import { useEffect } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

export default function WorkspaceLayout() {
  const { colors, chatSkin, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const { conversationScope, openTabs, activeTabId } = usePlugins();
  const hasToolTitle = !!conversationScope;
  const activePluginId = openTabs.find(tab => tab.id === activeTabId)?.pluginId;

  useEffect(() => {
    if (Platform.OS === "android") {
      NavigationBar.setBackgroundColorAsync("transparent");
      NavigationBar.setButtonStyleAsync(chatSkin === "gpt" && !isDark ? "dark" : "light");
    }
  }, [chatSkin, isDark]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Drawer
        drawerContent={(props) => <DrawerContent {...props} />}
        screenOptions={{
          headerShown: false,
          drawerType: chatSkin === "gpt" ? "front" : "slide",
          drawerStyle: {
            backgroundColor: colors.bg.base,
            width: "80%",
          },
          overlayColor: "rgba(0, 0, 0, 0.5)",
          // The conversation drawer belongs to Chat. Other tools use their
          // headers for navigation so horizontal gestures stay inside the
          // editor, browser, and terminal.
          swipeEnabled: activePluginId === "ai",
          configureGestureHandler: hasToolTitle ? gesture => {
            const hitSlop = gesture.config.hitSlop;
            // Title gestures stay in the top bar. The drawer can still open
            // from the middle of the conversation below it.
            return gesture.hitSlop({ ...(typeof hitSlop === "object" && hitSlop), top: -(top + 56) });
          } : undefined,
          swipeEdgeWidth: Platform.OS === "android" ? Math.round(width * 0.65) : 30,
        }}
      />
    </GestureHandlerRootView>
  );
}
