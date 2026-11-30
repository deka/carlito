import { useEffect, useRef, useState } from 'react';
import type { FileTreeNode } from '@shared/file-types';
import { DevIcon } from './DevIcon';
import { iconForNode } from './icons';

export function InlineRenameRow({
  node,
  depth,
  expanded,
  onSubmit,
  onCancel,
}: {
  node: FileTreeNode;
  depth: number;
  expanded: boolean;
  onSubmit: (node: FileTreeNode, newName: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState(node.name);
  const isDirectory = node.type === 'directory';

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the name without its extension, so typing keeps the file type.
    const extensionStart = isDirectory ? -1 : node.name.lastIndexOf('.');
    input.setSelectionRange(0, extensionStart > 0 ? extensionStart : node.name.length);
  }, [isDirectory, node.name]);

  return (
    <form
      className="tree-row tree-create-row"
      style={{ paddingLeft: 8 + depth * 14 }}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(node, name);
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <span className="tree-chevron">{isDirectory ? (expanded ? '▾' : '▸') : ''}</span>
      <DevIcon icon={iconForNode({ ...node, name: name || node.name }, expanded)} />
      <input
        ref={inputRef}
        className="tree-create-input"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
        onBlur={onCancel}
        aria-label={`Rename ${node.name}`}
      />
    </form>
  );
}
