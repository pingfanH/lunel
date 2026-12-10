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

type Workspace = { path: string; root: string; folders: string[] };
type BrowseError = 'browseError' | 'outsideWorkspace' | 'invalidDirectory' | 'absolutePath';

// Pocket paths are POSIX, including hosts deployed through WSL.
function normalizePath(path: string) {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return '/' + parts.join('/');
}

export default function SessionFolderPicker({
  visible, host, initialDirectory, canConfirm, onClose, onChoose, listDirectories, listWorkspaceFolders,
}: Props) {
  const { t } = useTranslation();
  const { colors, fonts } = useTheme();
  const [directory, setDirectory] = useState(initialDirectory ?? '');
  const [recent, setRecent] = useState<string[]>([]);
  const [currentDirectory, setCurrentDirectory] = useState<string>();
  const [browsing, setBrowsing] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<BrowseError>();
  const workspaceRequest = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setDirectory(initialDirectory ?? '');
    setRecent([]);
    setCurrentDirectory(undefined);
    setBrowsing(false);
    setWorkspace(undefined);
    setWorkspaceLoading(false);
    setWorkspaceError(undefined);
    void listDirectories().then(result => {
      if (!active) return;
      setRecent(result.directories);
      setCurrentDirectory(result.currentDirectory);
    }).catch(() => {});
    return () => {
      active = false;
      workspaceRequest.current++;
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
    };
  }, [visible, initialDirectory, listDirectories]);

  const browse = (path: string, delay = 0) => {
    const request = ++workspaceRequest.current;
    if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
    setWorkspace(undefined);
    setWorkspaceError(undefined);
    setBrowsing(Boolean(path));
    if (!path || (path !== '.' && !path.startsWith('/'))) {
      setWorkspaceLoading(false);
      if (path) setWorkspaceError('absolutePath');
      return;
    }
    setWorkspaceLoading(true);
    refreshTimer.current = setTimeout(async () => {
      refreshTimer.current = null;
      try {
        const { rootDir, folders } = await listWorkspaceFolders(path);
        if (request !== workspaceRequest.current) return;
        const root = normalizePath(rootDir);
        setWorkspace({ path: path === '.' ? root : normalizePath(path), root, folders: [...folders].sort((a, b) => a.localeCompare(b)) });
        if (path === '.') setDirectory(rootDir);
      } catch (error) {
        if (request !== workspaceRequest.current) return;
        const code = (error as { code?: string } | undefined)?.code;
        setWorkspaceError(code === 'forbidden' ? 'outsideWorkspace'
          : code === 'ENOENT' || code === 'ENOTDIR' ? 'invalidDirectory' : 'browseError');
      } finally {
        if (request === workspaceRequest.current) setWorkspaceLoading(false);
      }
    }, delay);
  };

  const updateDirectory = (path: string, delay = 0) => {
    setDirectory(path);
    browse(path.trim(), delay);
  };
  const parent = workspace && workspace.path !== workspace.root
    ? workspace.path.slice(0, workspace.path.lastIndexOf('/')) || '/'
    : undefined;
  const canChooseDirectory = canConfirm && !workspaceLoading && workspaceError !== 'invalidDirectory' && directory.trim().startsWith('/');
  const text = { color: colors.fg.default, fontFamily: fonts.sans.regular, fontSize: typography.body };
  const muted = { ...text, color: colors.fg.muted, fontSize: typography.caption };
  // Keep the connection and path visible even while the folder list scrolls.
  return (
    <InfoSheet visible={visible} onClose={onClose} title={t('aiPanel.sessionFolder.title')} description={host}>
      <TextInput
        accessibilityLabel={t('aiPanel.sessionFolder.path')}
        value={directory}
        onChangeText={path => updateDirectory(path, 280)}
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
        {!browsing || workspaceError ? (
          <TouchableOpacity accessibilityRole="button" onPress={() => browse('.')} style={styles.row}>
            <Folder size={17} color={colors.fg.muted} />
            <Text style={[text, styles.rowLabel]}>{t('aiPanel.sessionFolder.browse')}</Text>
            {!workspaceLoading && <ChevronRight size={16} color={colors.fg.muted} />}
          </TouchableOpacity>
        ) : null}
        {browsing && (
          <>
            <TouchableOpacity accessibilityRole="button" onPress={() => browse('')} style={styles.row}>
              <Text style={[muted, styles.rowLabel]}>{t('aiPanel.sessionFolder.recent')}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" disabled={!parent} accessibilityState={{ disabled: !parent }}
              onPress={() => parent && updateDirectory(parent)} style={[styles.row, !parent && { opacity: 0.45 }]}>
              <ArrowUp size={17} color={colors.fg.muted} />
              <Text style={[text, styles.rowLabel]}>../ {t('aiPanel.sessionFolder.parent')}</Text>
            </TouchableOpacity>
          </>
        )}
        {workspaceLoading && <ActivityIndicator color={colors.fg.muted} style={styles.notice} />}
        {workspaceError && <Text style={[muted, styles.notice]}>{t('aiPanel.sessionFolder.' + workspaceError)}</Text>}
        {!browsing && recent.length > 0 && <Text style={[muted, styles.notice]}>{t('aiPanel.sessionFolder.recent')}</Text>}
        {(browsing ? workspace?.folders ?? [] : recent).map(path => (
          <TouchableOpacity
            key={path}
            accessibilityRole="button"
            accessibilityLabel={path}
            onPress={() => updateDirectory(workspace ? normalizePath(workspace.path + '/' + path) : path)}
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
