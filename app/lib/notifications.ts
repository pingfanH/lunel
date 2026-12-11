import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

export type AgentNotificationEvent =
  | "permission"
  | "question"
  | "complete"
  | "stopped"
  | "error"
  | "network"
  | "retry"
  | "blocked";

type NotifyOptions = {
  key: string;
  sessionId: string;
  event: AgentNotificationEvent;
  title: string;
  body: string;
  soundEnabled: boolean;
  permissionGranted?: boolean;
};

const recentlyDelivered = new Set<string>();
let notificationPermissionGranted: boolean | undefined;

Notifications.setNotificationHandler({
  handleNotification: async (notification) => ({
    shouldShowBanner: true,
    shouldShowList: true,
    // Android uses the channel for sound; turning this off also hides the heads-up alert.
    shouldPlaySound: Platform.OS === "android" || notification.request.content.data?.soundEnabled !== false,
    shouldSetBadge: false,
  }),
});

export async function configureAgentNotifications() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("codex-agent", {
    name: "Codex 会话",
    description: "权限请求、任务结果、重试与错误提醒",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    vibrationPattern: [0, 250, 180, 250],
    lightColor: "#FFFFFF",
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync("codex-agent-silent", {
    name: "Codex 会话（静音）",
    importance: Notifications.AndroidImportance.HIGH,
    sound: null,
    enableVibrate: false,
  });
}

export async function requestAgentNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) {
    await configureAgentNotifications();
    notificationPermissionGranted = true;
    return true;
  }
  const requested = await Notifications.requestPermissionsAsync();
  notificationPermissionGranted = requested.granted;
  if (requested.granted) await configureAgentNotifications();
  return requested.granted;
}

async function ensureNotificationPermission(): Promise<boolean> {
  if (notificationPermissionGranted !== undefined) return notificationPermissionGranted;
  return requestAgentNotificationPermission();
}

export async function notifyAgentEvent({
  key,
  sessionId,
  event,
  title,
  body,
  soundEnabled,
  permissionGranted = true,
}: NotifyOptions) {
  if (!permissionGranted) return false;
  // A settings load can race with the first event. Ask the system before the
  // first delivery instead of silently dropping approval and failure alerts.
  if (!(await ensureNotificationPermission())) return false;
  const dedupeKey = `${sessionId}:${event}:${key}`;
  if (recentlyDelivered.has(dedupeKey)) return;
  recentlyDelivered.add(dedupeKey);
  // Keep dedupe memory bounded for long running sessions.
  if (recentlyDelivered.size > 256) {
    const oldest = recentlyDelivered.values().next().value;
    if (oldest) recentlyDelivered.delete(oldest);
  }
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      sound: soundEnabled,
      data: { sessionId, event, soundEnabled },
    },
    trigger: Platform.OS === "android" ? { channelId: soundEnabled ? "codex-agent" : "codex-agent-silent" } : null,
  });
  return true;
}
