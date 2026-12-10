import { useEffect } from 'react';
import { isGitMetadataPath, notifyGitStateChanged, onGitStateChanged } from '../git/gitState';
import { useEditorStore } from '../store/useEditorStore';

export function useWorkspaceExternalChanges(): void {
  useEffect(() => {
    // Gutters compare with the index: reload them once a git command has settled.
    const unsubscribeGit = onGitStateChanged(() => {
      void (async () => {
        const [{ refreshVisibleGitGutters }, { invalidateAllGitBaselines }] = await Promise.all([
          import('../editor/editorRegistry'),
          import('../editor/gitGutter'),
        ]);
        invalidateAllGitBaselines();
        refreshVisibleGitGutters();
      })();
    });

    const unsubscribe = window.api.workspace.onChanged(({ path }) => {
      if (!path || isGitMetadataPath(path)) {
        notifyGitStateChanged();
        return;
      }
      void (async () => {
        const [{ refreshVisibleGitGuttersForPath }, models] = await Promise.all([
          import('../editor/editorRegistry'),
          import('../editor/models'),
        ]);

        const tabs = useEditorStore.getState().tabs.filter((tab) => tab.path === path);
        await Promise.all(
          tabs.map(async (tab) => {
            const model = models.getModel(tab.uri);
            if (!model || tab.dirty) return;
            try {
              const file = await window.api.file.read(tab.path);
              models.replaceModelContentFromDisk(model, file.content);
            } catch (error) {
              console.error('failed to reload externally changed file', error);
            }
          }),
        );
        refreshVisibleGitGuttersForPath(path);
      })();
    });
    return () => {
      unsubscribeGit();
      unsubscribe();
    };
  }, []);
}
