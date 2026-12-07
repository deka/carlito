import { useEffect } from 'react';
import { useEditorStore } from '../../store/useEditorStore';

export function useInitialWorkspace(): void {
  useEffect(() => {
    window.api.workspace
      .currentFolder()
      .then((folder) => useEditorStore.getState().setWorkspace(folder))
      .catch(console.error);
  }, []);

  useEffect(() => {
    // The same folder path on another machine is another workspace too.
    const machineOf = (workspace: { remote?: { host: string } } | null) => workspace?.remote?.host ?? '';
    let previousRootUri = useEditorStore.getState().workspace?.rootUri;
    let previousMachine = machineOf(useEditorStore.getState().workspace);
    return useEditorStore.subscribe((state) => {
      const nextRootUri = state.workspace?.rootUri;
      const nextMachine = machineOf(state.workspace);
      const machineChanged = nextMachine !== previousMachine;
      previousMachine = nextMachine;
      if (previousRootUri && nextRootUri && (previousRootUri !== nextRootUri || machineChanged)) {
        const oldRootUri = previousRootUri;
        void import('../../lsp/LanguageClientService')
          .then((service) => service.stopLanguageClientsForWorkspace(oldRootUri))
          .catch(console.error);
      }
      previousRootUri = nextRootUri;
    });
  }, []);
}
