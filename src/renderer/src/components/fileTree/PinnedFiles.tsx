import { useCallback, useState } from 'react';
import type { MouseEvent } from 'react';
import type { WorkspaceFolderResult } from '@shared/file-types';
import { directoryFromRelativePath, relativePath, titleFromPath } from '../../commands/builtin/pathUtils';
import { openFileByPath } from '../../editor/openFileByPath';
import { useContextMenuDismiss } from '../../hooks/useContextMenuDismiss';
import { useMenuPosition } from '../../hooks/useMenuPosition';
import { usePinnedFilesStore, usePinnedPaths } from '../../store/usePinnedFilesStore';
import { DevIcon } from './DevIcon';
import { iconForNode } from './icons';

interface PinnedContextMenu {
  x: number;
  y: number;
  path: string;
}

export function PinnedFiles({
  workspace,
  activePath,
}: {
  workspace: WorkspaceFolderResult;
  activePath: string | undefined;
}) {
  const paths = usePinnedPaths(workspace.rootPath);
  const [collapsed, setCollapsed] = useState(false);
  const [contextMenu, setContextMenu] = useState<PinnedContextMenu | undefined>(undefined);
  const closeContextMenu = useCallback(() => setContextMenu(undefined), []);
  useContextMenuDismiss(contextMenu !== undefined, closeContextMenu);

  if (paths.length === 0) return null;

  const unpin = (path: string) => usePinnedFilesStore.getState().unpin(workspace.rootPath, path);

  function open(path: string): void {
    openFileByPath(path).catch((error: unknown) => {
      console.error(error);
      window.alert(`Could not open “${titleFromPath(path)}”. It may have been moved or deleted outside Carlito.`);
    });
  }

  function openContextMenu(event: MouseEvent, path: string): void {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, path });
  }

  return (
    <section className="pinned-files">
      <button
        className="pinned-files-header"
        onClick={() => setCollapsed((value) => !value)}
        aria-expanded={!collapsed}
      >
        <span className="tree-chevron">{collapsed ? '▸' : '▾'}</span>
        <span>Pinned</span>
      </button>
      {collapsed ? null : (
        <ul>
          {paths.map((path) => {
            const name = titleFromPath(path);
            const relative = relativePath(path, workspace.rootPath);
            const directory = directoryFromRelativePath(relative);
            const icon = iconForNode({ name, path, uri: '', type: 'file' }, false);
            return (
              <li key={path} className="pinned-file">
                <button
                  className={`tree-row file ${path === activePath ? 'active' : ''}`}
                  style={{ paddingLeft: 8 }}
                  onClick={() => open(path)}
                  onContextMenu={(event) => openContextMenu(event, path)}
                  title={path}
                >
                  <span className="tree-chevron" />
                  <DevIcon icon={icon} />
                  <span className="tree-name">{name}</span>
                  {directory ? <span className="pinned-file-dir">{`\u200E${directory}\u200E`}</span> : null}
                </button>
                <button
                  className="pinned-file-unpin"
                  onClick={() => unpin(path)}
                  title="Unpin"
                  aria-label={`Unpin ${name}`}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" /></svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {contextMenu ? (
        <PinnedFileContextMenu
          menu={contextMenu}
          rootPath={workspace.rootPath}
          onUnpin={() => unpin(contextMenu.path)}
          onClose={closeContextMenu}
        />
      ) : null}
    </section>
  );
}

function PinnedFileContextMenu({
  menu,
  rootPath,
  onUnpin,
  onClose,
}: {
  menu: PinnedContextMenu;
  rootPath: string;
  onUnpin: () => void;
  onClose: () => void;
}) {
  const position = useMenuPosition<HTMLDivElement>(menu.x, menu.y);
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).catch(console.error);
    onClose();
  };
  return (
    <div
      className="tree-context-menu"
      ref={position.ref}
      style={position.style}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button onClick={() => copy(menu.path)}>Copy Path</button>
      <button onClick={() => copy(relativePath(menu.path, rootPath))}>Copy Relative Path</button>
      <button
        onClick={() => {
          void window.api.file.revealInFolder(menu.path).catch(console.error);
          onClose();
        }}
      >
        Reveal in Finder
      </button>
      <div className="tree-context-separator" />
      <button
        onClick={() => {
          onUnpin();
          onClose();
        }}
      >
        Unpin
      </button>
    </div>
  );
}

