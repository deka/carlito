import { create } from 'zustand';
import { languageIdFromPath, type LanguageId } from '@shared/language-registry';
import { titleFromPath } from '../commands/builtin/pathUtils';
import { isTerminalUri } from '../terminal/terminalUri';
import { fileUriFromPath } from '../utils/uriUtils';
import type { RemoteWorkspaceInfo } from '@shared/remote-types';

export interface EditorTab {
  id: string;
  uri: string;
  path: string;
  languageId: LanguageId;
  title: string;
  dirty: boolean;
}

export interface EditorGroup {
  id: string;
  tabIds: string[];
  activeTabId: string | null;
}

export interface RecentFile {
  uri: string;
  path: string;
  languageId: LanguageId;
  title: string;
}

/** A tab to open: the store assigns its id. */
export type OpenTabRequest = Omit<EditorTab, 'id' | 'dirty'>;

interface WorkspaceState {
  rootUri: string;
  rootPath: string;
  name: string;
  /** Set when the folder is on an SSH host (`rootPath` is then a path there). */
  remote?: RemoteWorkspaceInfo;
}

interface EditorState {
  tabs: EditorTab[];
  groups: EditorGroup[];
  activeGroupId: string;
  activeTabId: string | null;
  splitDirection: 'vertical' | 'horizontal';
  workspace: WorkspaceState | null;
  recentFiles: RecentFile[];
  setWorkspace: (workspace: WorkspaceState) => void;
  openFile: (tab: OpenTabRequest) => void;
  /**
   * Open a tab in a new group, in one step so no empty group ever exists in
   * between. A terminal that is already shown is focused where it is instead.
   */
  openInNewGroup: (tab: OpenTabRequest, direction: 'vertical' | 'horizontal') => void;
  /** Close a tab globally, removing it from every editor group. */
  closeTab: (id: string) => EditorTab | undefined;
  /** Close only the tab representation in one group. The tab is removed when its last representation closes. */
  closeTabInGroup: (id: string, groupId: string) => EditorTab | undefined;
  setActive: (id: string, groupId?: string) => void;
  setActiveGroup: (id: string) => void;
  moveTabToGroup: (tabId: string, sourceGroupId: string, targetGroupId: string, targetIndex: number) => void;
  /**
   * Move the active tab into a new group and make that group active. A group's
   * only tab is shown on both sides instead, so no side is left empty. Only the
   * direction is recorded for an empty group or a lone terminal tab
   * (`splitEditor` opens a new terminal instead).
   */
  splitActive: (direction: 'vertical' | 'horizontal') => void;
  /** Remove an empty group. Groups with tabs close through `closeGroupWithPrompt`. */
  removeEmptyGroup: (id: string) => void;
  setDirty: (uri: string, dirty: boolean) => void;
  /** Record the language Monaco actually picked for a file (it may refine a `plaintext` guess). */
  setTabLanguage: (uri: string, languageId: LanguageId) => void;
  markSaved: (
    uri: string,
    savedAs?: { path: string; uri: string; languageId: LanguageId },
  ) => void;
  updateRenamedPath: (oldPath: string, newPath: string, newUri: string) => void;
}

const recentFilesStorageKey = 'carlo.recentFiles';
const maxRecentFiles = 30;
const initialGroupId = crypto.randomUUID();

function loadRecentFiles(): RecentFile[] {
  try {
    const raw = localStorage.getItem(recentFilesStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentFile[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((file) => file?.uri && file.path && file.languageId && file.title).slice(0, maxRecentFiles);
  } catch {
    return [];
  }
}

function storeRecentFiles(files: RecentFile[]): void {
  try {
    localStorage.setItem(recentFilesStorageKey, JSON.stringify(files.slice(0, maxRecentFiles)));
  } catch {
    // Ignore storage failures. Recent files are a convenience only.
  }
}

function updateRecentFiles(files: RecentFile[], file: RecentFile): RecentFile[] {
  // Terminal tabs are not files: never list them as recent.
  if (isTerminalUri(file.uri)) return files;
  const next = [file, ...files.filter((candidate) => candidate.uri !== file.uri)].slice(0, maxRecentFiles);
  storeRecentFiles(next);
  return next;
}

function replaceRecentFile(files: RecentFile[], oldUri: string, file: RecentFile): RecentFile[] {
  const oldIndex = files.findIndex((candidate) => candidate.uri === oldUri);
  if (oldIndex === -1) return updateRecentFiles(files, file);

  const next = files
    .map((candidate, index) => (index === oldIndex ? file : candidate))
    .filter((candidate, index) => candidate.uri !== file.uri || index === oldIndex)
    .slice(0, maxRecentFiles);
  storeRecentFiles(next);
  return next;
}

function renamedPath(path: string, oldPath: string, newPath: string): string | undefined {
  if (path === oldPath) return newPath;
  const oldPrefix = `${oldPath}${oldPath.includes('\\') ? '\\' : '/'}`;
  if (!path.startsWith(oldPrefix)) return undefined;
  return `${newPath}${path.slice(oldPath.length)}`;
}

/**
 * Drop groups left without tabs, always keeping at least one: the group
 * `keepId` if every group is empty.
 */
function pruneEmptyGroups(groups: EditorGroup[], keepId: string): EditorGroup[] {
  if (groups.length <= 1) return groups;
  const nonEmpty = groups.filter((group) => group.tabIds.length > 0);
  if (nonEmpty.length > 0) return nonEmpty;
  return [groups.find((group) => group.id === keepId) ?? groups[0]!];
}

/** The group already showing a terminal tab: its single xterm cannot be shown twice. */
function terminalOwner(state: EditorState, tab: EditorTab | undefined): EditorGroup | undefined {
  if (!tab || !isTerminalUri(tab.uri)) return undefined;
  return state.groups.find((group) => group.tabIds.includes(tab.id));
}

/** Open `tab` in the active group of `state` (or focus the terminal's own group). */
function openTab(state: EditorState, tab: OpenTabRequest): Partial<EditorState> {
  const existing = state.tabs.find((candidate) => candidate.uri === tab.uri);
  const owner = terminalOwner(state, existing);
  if (existing && owner) {
    const groups = state.groups.map((group) =>
      group.id === owner.id ? { ...group, activeTabId: existing.id } : group,
    );
    return { groups, activeGroupId: owner.id, activeTabId: existing.id };
  }
  const activeGroupId = state.activeGroupId;
  if (existing) {
    const groups = state.groups.map((group) =>
      group.id === activeGroupId && !group.tabIds.includes(existing.id)
        ? { ...group, tabIds: [...group.tabIds, existing.id], activeTabId: existing.id }
        : group.id === activeGroupId
          ? { ...group, activeTabId: existing.id }
          : group,
    );
    return {
      groups,
      activeTabId: existing.id,
      recentFiles: updateRecentFiles(state.recentFiles, existing),
    };
  }

  const id = crypto.randomUUID();
  const groups = state.groups.map((group) =>
    group.id === activeGroupId
      ? { ...group, tabIds: [...group.tabIds, id], activeTabId: id }
      : group,
  );
  const nextTab = { ...tab, id, dirty: false };
  return {
    tabs: [...state.tabs, nextTab],
    groups,
    activeTabId: id,
    recentFiles: updateRecentFiles(state.recentFiles, nextTab),
  };
}

function currentActiveTabId(groups: EditorGroup[], activeGroupId: string): string | null {
  return groups.find((group) => group.id === activeGroupId)?.activeTabId ?? null;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  tabs: [],
  groups: [{ id: initialGroupId, tabIds: [], activeTabId: null }],
  activeGroupId: initialGroupId,
  activeTabId: null,
  splitDirection: 'vertical',
  workspace: null,
  recentFiles: loadRecentFiles(),
  setWorkspace: (workspace) => set({ workspace }),
  openFile: (tab) => set((state) => openTab(state, tab)),
  openInNewGroup: (tab, direction) =>
    set((state) => {
      const existing = state.tabs.find((candidate) => candidate.uri === tab.uri);
      if (terminalOwner(state, existing)) return openTab(state, tab);
      const group: EditorGroup = { id: crypto.randomUUID(), tabIds: [], activeTabId: null };
      const withGroup = { ...state, groups: [...state.groups, group], activeGroupId: group.id };
      return { ...openTab(withGroup, tab), activeGroupId: group.id, splitDirection: direction };
    }),
  closeTab: (id) => {
    const tab = get().tabs.find((candidate) => candidate.id === id);
    set((state) => {
      let groups = state.groups.map((group) => {
        const tabIds = group.tabIds.filter((candidate) => candidate !== id);
        const activeTabId = group.activeTabId === id ? (tabIds.at(-1) ?? null) : group.activeTabId;
        return { ...group, tabIds, activeTabId };
      });
      groups = pruneEmptyGroups(groups, state.activeGroupId);
      const activeGroupId = groups.some((group) => group.id === state.activeGroupId)
        ? state.activeGroupId
        : (groups.at(-1)?.id ?? initialGroupId);
      return {
        tabs: state.tabs.filter((candidate) => candidate.id !== id),
        groups,
        activeGroupId,
        activeTabId: currentActiveTabId(groups, activeGroupId),
      };
    });
    return tab;
  },
  closeTabInGroup: (id, groupId) => {
    let removedTab: EditorTab | undefined;
    set((state) => {
      const targetGroup = state.groups.find((group) => group.id === groupId);
      if (!targetGroup?.tabIds.includes(id)) return {};

      let groups = state.groups.map((group) => {
        if (group.id !== groupId) return group;
        const tabIds = group.tabIds.filter((candidate) => candidate !== id);
        const activeTabId = group.activeTabId === id ? (tabIds.at(-1) ?? null) : group.activeTabId;
        return { ...group, tabIds, activeTabId };
      });
      groups = pruneEmptyGroups(groups, state.activeGroupId);
      const tabIsStillOpen = groups.some((group) => group.tabIds.includes(id));
      if (!tabIsStillOpen) removedTab = state.tabs.find((candidate) => candidate.id === id);
      const activeGroupId = groups.some((group) => group.id === state.activeGroupId)
        ? state.activeGroupId
        : (groups.at(-1)?.id ?? initialGroupId);
      return {
        tabs: tabIsStillOpen ? state.tabs : state.tabs.filter((candidate) => candidate.id !== id),
        groups,
        activeGroupId,
        activeTabId: currentActiveTabId(groups, activeGroupId),
      };
    });
    return removedTab;
  },
  setActive: (id, groupId) =>
    set((state) => {
      const activeGroupId = groupId ?? state.groups.find((group) => group.tabIds.includes(id))?.id ?? state.activeGroupId;
      const groups = state.groups.map((group) =>
        group.id === activeGroupId ? { ...group, activeTabId: id } : group,
      );
      return { groups, activeGroupId, activeTabId: id };
    }),
  setActiveGroup: (id) =>
    set((state) => ({ activeGroupId: id, activeTabId: currentActiveTabId(state.groups, id) })),
  moveTabToGroup: (tabId, sourceGroupId, targetGroupId, targetIndex) =>
    set((state) => {
      const source = state.groups.find((group) => group.id === sourceGroupId);
      const target = state.groups.find((group) => group.id === targetGroupId);
      const sourceIndex = source?.tabIds.indexOf(tabId) ?? -1;
      if (!source || !target || sourceIndex < 0) return {};

      if (sourceGroupId === targetGroupId) {
        const tabIds = source.tabIds.filter((id) => id !== tabId);
        const adjustedIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
        const insertAt = Math.max(0, Math.min(adjustedIndex, tabIds.length));
        tabIds.splice(insertAt, 0, tabId);
        const groups = state.groups.map((group) =>
          group.id === sourceGroupId ? { ...group, tabIds, activeTabId: tabId } : group,
        );
        return { groups, activeGroupId: targetGroupId, activeTabId: tabId };
      }

      const sourceTabIds = source.tabIds.filter((id) => id !== tabId);
      const existingTargetIndex = target.tabIds.indexOf(tabId);
      const targetTabIds = target.tabIds.filter((id) => id !== tabId);
      const adjustedTargetIndex = existingTargetIndex >= 0 && existingTargetIndex < targetIndex
        ? targetIndex - 1
        : targetIndex;
      const insertAt = Math.max(0, Math.min(adjustedTargetIndex, targetTabIds.length));
      targetTabIds.splice(insertAt, 0, tabId);

      let groups = state.groups.map((group) => {
        if (group.id === sourceGroupId) {
          const activeTabId = group.activeTabId === tabId
            ? (sourceTabIds[Math.min(sourceIndex, sourceTabIds.length - 1)] ?? null)
            : group.activeTabId;
          return { ...group, tabIds: sourceTabIds, activeTabId };
        }
        if (group.id === targetGroupId) return { ...group, tabIds: targetTabIds, activeTabId: tabId };
        return group;
      });
      if (groups.length > 1 && sourceTabIds.length === 0) {
        groups = groups.filter((group) => group.id !== sourceGroupId);
      }
      return { groups, activeGroupId: targetGroupId, activeTabId: tabId };
    }),
  splitActive: (direction) =>
    set((state) => {
      const source = state.groups.find((group) => group.id === state.activeGroupId);
      const activeTabId = source?.activeTabId;
      const activeTab = state.tabs.find((tab) => tab.id === activeTabId);
      if (!source || !activeTabId || !activeTab) return { splitDirection: direction };
      const group: EditorGroup = { id: crypto.randomUUID(), tabIds: [activeTabId], activeTabId };
      const moved = { activeGroupId: group.id, activeTabId, splitDirection: direction };

      const remainingTabIds = source.tabIds.filter((id) => id !== activeTabId);
      if (remainingTabIds.length === 0) {
        // The only tab is shown on both sides, so the split leaves no empty group.
        // A terminal cannot be: two views would fight over one xterm.
        if (isTerminalUri(activeTab.uri)) return { splitDirection: direction };
        return { ...moved, groups: [...state.groups, group] };
      }
      const index = source.tabIds.indexOf(activeTabId);
      const sourceActiveTabId = remainingTabIds[Math.min(index, remainingTabIds.length - 1)]!;
      const groups = state.groups.map((candidate) =>
        candidate.id === source.id
          ? { ...candidate, tabIds: remainingTabIds, activeTabId: sourceActiveTabId }
          : candidate,
      );
      return { ...moved, groups: [...groups, group] };
    }),
  removeEmptyGroup: (id) =>
    set((state) => {
      if (state.groups.length <= 1 || state.groups.find((group) => group.id === id)?.tabIds.length !== 0) return {};
      const groups = state.groups.filter((group) => group.id !== id);
      const activeGroupId = state.activeGroupId === id ? groups[0]!.id : state.activeGroupId;
      return { groups, activeGroupId, activeTabId: currentActiveTabId(groups, activeGroupId) };
    }),
  setDirty: (uri, dirty) =>
    set((state) =>
      state.tabs.some((tab) => tab.uri === uri && tab.dirty !== dirty)
        ? { tabs: state.tabs.map((tab) => (tab.uri === uri ? { ...tab, dirty } : tab)) }
        : {},
    ),
  setTabLanguage: (uri, languageId) =>
    set((state) =>
      state.tabs.some((tab) => tab.uri === uri && tab.languageId !== languageId)
        ? { tabs: state.tabs.map((tab) => (tab.uri === uri ? { ...tab, languageId } : tab)) }
        : {},
    ),
  markSaved: (uri, savedAs) =>
    set((state) => {
      const savedTab = state.tabs.find((tab) => tab.uri === uri);
      if (!savedTab) return {};

      const nextTab = {
        ...savedTab,
        uri: savedAs?.uri ?? savedTab.uri,
        languageId: savedAs?.languageId ?? savedTab.languageId,
        dirty: false,
        path: savedAs?.path ?? savedTab.path,
        title: savedAs ? titleFromPath(savedAs.path) : savedTab.title,
      };
      return {
        tabs: state.tabs.map((tab) => (tab.uri === uri ? nextTab : tab)),
        recentFiles: savedAs
          ? replaceRecentFile(state.recentFiles, uri, nextTab)
          : state.recentFiles,
      };
    }),
  updateRenamedPath: (oldPath, newPath, newUri) =>
    set((state) => {
      const renameFile = <T extends RecentFile>(file: T): T => {
        const path = renamedPath(file.path, oldPath, newPath);
        if (!path) return file;
        return {
          ...file,
          path,
          uri: file.path === oldPath ? newUri : fileUriFromPath(path),
          languageId: languageIdFromPath(path),
          title: titleFromPath(path),
        };
      };
      const seenRecentUris = new Set<string>();
      const recentFiles = state.recentFiles
        .map(renameFile)
        .filter((file) => {
          if (seenRecentUris.has(file.uri)) return false;
          seenRecentUris.add(file.uri);
          return true;
        })
        .slice(0, maxRecentFiles);
      storeRecentFiles(recentFiles);
      return {
        tabs: state.tabs.map(renameFile),
        recentFiles,
      };
    }),
}));

export function isUriOpen(uri: string): boolean {
  const { tabs, groups } = useEditorStore.getState();
  const tabIds = new Set(tabs.filter((tab) => tab.uri === uri).map((tab) => tab.id));
  return groups.some((group) => group.tabIds.some((tabId) => tabIds.has(tabId)));
}

/** Non-reactive: whether `groupId` is the group keyboard commands and focus belong to. */
export function isActiveGroup(groupId: string): boolean {
  return useEditorStore.getState().activeGroupId === groupId;
}

export function activeTab(): EditorTab | undefined {
  const { tabs, activeTabId } = useEditorStore.getState();
  return tabs.find((tab) => tab.id === activeTabId);
}

export function activeTabInGroup(groupId: string): EditorTab | undefined {
  const { tabs, groups } = useEditorStore.getState();
  const activeTabId = groups.find((group) => group.id === groupId)?.activeTabId;
  return tabs.find((tab) => tab.id === activeTabId);
}

/**
 * Reactive hook: returns the active tab in the currently active group.
 * Re-renders only when the active tab changes.
 */
export function useActiveTab(): EditorTab | undefined {
  return useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === state.activeGroupId)?.activeTabId;
    return state.tabs.find((tab) => tab.id === activeTabId);
  });
}

/**
 * Reactive hook: returns the active tab in the specified group.
 * Re-renders only when the active tab of that group changes.
 */
export function useActiveTabInGroup(groupId: string): EditorTab | undefined {
  return useEditorStore((state) => {
    const activeTabId = state.groups.find((group) => group.id === groupId)?.activeTabId;
    return state.tabs.find((tab) => tab.id === activeTabId);
  });
}
