import InfoSheet from '@/components/InfoSheet';
import { typography } from '@/constants/themes';
import { useTheme } from '@/contexts/ThemeContext';
import { ArrowUp, ChevronRight, Folder } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

type Props = {
  visible: boolean;
  host: string;
  initialDirectory?: string;
  canConfirm: boolean;
  onClose: () => void;
  onChoose: (directory?: string) => void;
  listDirectories: () => Promise<{ directories: string[]; currentDirectory: string }>;
  listWorkspaceFolders: (path: string) => Promise<{ rootDir: string; folders: string[] }>;
};

type Workspace = { parts: string[]; folders: string[] };

export default function SessionFolderPicker({
  visible, host, initialDirectory, canConfirm, onClose, onChoose, listDirectories, listWorkspaceFolders,
}: Props) {
  const { t } = useTranslation();
  const { colors, fonts } = useTheme();
  const [directory, setDirectory] = useState(initialDirectory ?? '');
  const [recent, setRecent] = useState<string[]>([]);
  const [currentDirectory, setCurrentDirectory] = useState<string>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState(false);
  const workspaceRequest = useRef(0);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setDirectory(initialDirectory ?? '');
    setRecent([]);
    setCurrentDirectory(undefined);
    setWorkspace(undefined);
    setWorkspaceLoading(false);
    setWorkspaceError(false);
    void listDirectories().then(result => {
      if (!active) return;
      setRecent(result.directories);
      setCurrentDirectory(result.currentDirectory);
    }).catch(() => {});
    return () => { active = false; workspaceRequest.current++; };
  }, [visible, initialDirectory, listDirectories]);

  const browse = async (parts: string[]) => {
    const request = ++workspaceRequest.current;
    setWorkspaceLoading(true);
    setWorkspaceError(false);
    try {
      const { rootDir, folders } = await listWorkspaceFolders(parts.join('/') || '.');
      if (request !== workspaceRequest.current) return;
      setWorkspace({ parts, folders: [...folders].sort((a, b) => a.localeCompare(b)) });
      setDirectory(parts.length ? [rootDir.endsWith('/') ? rootDir.slice(0, -1) : rootDir, ...parts].join('/') : rootDir);
    } catch {
      if (request === workspaceRequest.current) setWorkspaceError(true);
    } finally {
      if (request === workspaceRequest.current) setWorkspaceLoading(false);
    }
  };

  const canChooseDirectory = canConfirm && !workspaceLoading && directory.trim().startsWith('/');
  const text = { color: colors.fg.default, fontFamily: fonts.sans.regular, fontSize: typography.body };
  const muted = { ...text, color: colors.fg.muted, fontSize: typography.caption };
  // Keep the connection and path visible even while the folder list scrolls.
  return (
    <InfoSheet visible={visible} onClose={onClose} title={t('aiPanel.sessionFolder.title')} description={host}>
      <TextInput
        accessibilityLabel={t('aiPanel.sessionFolder.path')}
        value={directory}
        onChangeText={setDirectory}
        placeholder={t('aiPanel.sessionFolder.path')}
        placeholderTextColor={colors.fg.subtle}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        style={[styles.input, text, { backgroundColor: colors.bg.raised }]}
      />
      <View style={styles.actions}>
        <TouchableOpacity accessibilityRole="button" disabled={!canConfirm} onPress={() => onChoose()} style={styles.action}>
          <Text style={muted}>{t('aiPanel.sessionFolder.defaultDirectory')}</Text>
          {currentDirectory && <Text numberOfLines={1} ellipsizeMode="middle" style={muted}>{currentDirectory}</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          disabled={!canChooseDirectory}
          onPress={() => onChoose(directory.trim())}
          style={[styles.action, { borderRadius: 12, backgroundColor: colors.bg.raised, opacity: canChooseDirectory ? 1 : 0.45 }]}
        >
          <Text style={[text, { fontFamily: fonts.sans.medium }]}>{t('aiPanel.sessionFolder.choose')}</Text>
        </TouchableOpacity>
      </View>
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {!workspace ? (
          <TouchableOpacity accessibilityRole="button" disabled={workspaceLoading} onPress={() => void browse([])} style={styles.row}>
            <Folder size={17} color={colors.fg.muted} />
            <Text style={[text, styles.rowLabel]}>{t('aiPanel.sessionFolder.browse')}</Text>
            {!workspaceLoading && <ChevronRight size={16} color={colors.fg.muted} />}
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity accessibilityRole="button" disabled={workspaceLoading} onPress={() => setWorkspace(undefined)} style={styles.row}>
              <Text style={[muted, styles.rowLabel]}>{t('aiPanel.sessionFolder.recent')}</Text>
            </TouchableOpacity>
            {workspace.parts.length > 0 && (
              <TouchableOpacity accessibilityRole="button" disabled={workspaceLoading} onPress={() => void browse(workspace.parts.slice(0, -1))} style={styles.row}>
                <ArrowUp size={17} color={colors.fg.muted} />
                <Text style={[text, styles.rowLabel]}>{t('aiPanel.sessionFolder.parent')}</Text>
              </TouchableOpacity>
            )}
          </>
        )}
        {workspaceLoading && <ActivityIndicator color={colors.fg.muted} style={styles.notice} />}
        {workspaceError && <Text style={[muted, styles.notice]}>{t('aiPanel.sessionFolder.browseError')}</Text>}
        {!workspace && recent.length > 0 && <Text style={[muted, styles.notice]}>{t('aiPanel.sessionFolder.recent')}</Text>}
        {(workspace ? workspace.folders : recent).map(path => (
          <TouchableOpacity
            key={path}
            accessibilityRole="button"
            accessibilityLabel={path}
            disabled={workspaceLoading}
            onPress={() => workspace ? void browse([...workspace.parts, path]) : setDirectory(path)}
            style={styles.row}
          >
            <Folder size={17} color={colors.fg.muted} />
            <Text numberOfLines={1} ellipsizeMode="middle" style={[text, styles.rowLabel]}>{path}</Text>
            {workspace && <ChevronRight size={16} color={colors.fg.muted} />}
          </TouchableOpacity>
        ))}
      </ScrollView>
    </InfoSheet>
  );
}

const styles = StyleSheet.create({
  input: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, borderRadius: 12 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginVertical: 8 },
  action: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 12, flexShrink: 1 },
  list: { flexShrink: 1, maxHeight: 245 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, minHeight: 44 },
  rowLabel: { flex: 1 },
  notice: { paddingHorizontal: 12, paddingVertical: 8 },
});
