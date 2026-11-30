import type { DragEvent, FormEvent, RefObject } from 'react';
import { createContext, useContext } from 'react';
import type { FileTreeNode } from '@shared/file-types';

export interface CreateContextValue {
  prompt: TreeCreatePrompt | undefined;
  name: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onNameChange: (name: string) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}

export const CreateContext = createContext<CreateContextValue>({
  prompt: undefined,
  name: '',
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  inputRef: { current: null },
  onNameChange: () => {},
  onSubmit: () => {},
  onCancel: () => {},
});

export function useCreateContext(): CreateContextValue {
  return useContext(CreateContext);
}

export interface RenameContextValue {
  /** Path of the node currently being renamed inline, if any. */
  path: string | undefined;
  onSubmit: (node: FileTreeNode, newName: string) => void;
  onCancel: () => void;
}

export const RenameContext = createContext<RenameContextValue>({
  path: undefined,
  onSubmit: () => {},
  onCancel: () => {},
});

export function useRenameContext(): RenameContextValue {
  return useContext(RenameContext);
}

export interface TreeContextMenu {
  x: number;
  y: number;
  node?: FileTreeNode;
}

export interface TreeClipboard {
  path: string;
  type: FileTreeNode['type'];
  name: string;
}

export interface TreeCreatePrompt {
  kind: 'file' | 'directory';
  parentPath: string;
}

export interface TreeDragContextValue {
  dropTarget: string | undefined;
  onDragStart: (event: DragEvent, node: FileTreeNode) => void;
  onDragOver: (event: DragEvent, node: FileTreeNode, destinationDirectory: string) => void;
  onDrop: (event: DragEvent, destinationDirectory: string) => void;
  onDragEnd: () => void;
}

export const TreeDragContext = createContext<TreeDragContextValue>({
  dropTarget: undefined,
  onDragStart: () => {},
  onDragOver: () => {},
  onDrop: () => {},
  onDragEnd: () => {},
});

export function useTreeDragContext(): TreeDragContextValue {
  return useContext(TreeDragContext);
}
