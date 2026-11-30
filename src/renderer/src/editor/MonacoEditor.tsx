import { useRef } from 'react';
import type { ReactNode } from 'react';
import { useEditorStore } from '../store/useEditorStore';
import { useActiveEditorModel } from './useActiveEditorModel';
import { useModelDirtyTracking } from './useModelDirtyTracking';
import { useMonacoEditorInstance } from './useMonacoEditorInstance';

interface Props {
  groupId: string;
  children?: ReactNode;
}

export function MonacoEditor({ groupId, children }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const group = useEditorStore((state) => state.groups.find((candidate) => candidate.id === groupId));
  const setActiveGroup = useEditorStore((state) => state.setActiveGroup);
  const editorVersion = useMonacoEditorInstance({ groupId, containerRef, setActiveGroup });

  useActiveEditorModel({ groupId, activeTabId: group?.activeTabId ?? undefined, editorVersion });
  useModelDirtyTracking();

  return (
    <div className="editor-stack">
      <div className="editor-host" ref={containerRef} />
      {children}
    </div>
  );
}
