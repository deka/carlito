import { activeTab, useEditorStore } from '../store/useEditorStore';
import { openTerminalInNewGroup } from '../terminal/terminalTabs';
import { isTerminalUri } from '../terminal/terminalUri';

/**
 * Split the active group: its active tab moves to the new side. A group's only
 * tab is shown on both sides instead, except a terminal (one shell, one view),
 * for which a new terminal opens. Nothing happens in an empty group.
 */
export function splitEditor(direction: 'vertical' | 'horizontal'): void {
  const store = useEditorStore.getState();
  const tab = activeTab();
  const group = store.groups.find((candidate) => candidate.id === store.activeGroupId);
  if (tab && isTerminalUri(tab.uri) && group?.tabIds.length === 1) {
    openTerminalInNewGroup(direction);
    return;
  }
  store.splitActive(direction);
}
