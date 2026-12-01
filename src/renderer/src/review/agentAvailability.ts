import { useSettingsStore } from '../store/useSettingsStore';
import { useWorkbenchUiStore } from '../store/useWorkbenchUiStore';
import { useReviewStore } from './useReviewStore';

/** Commenting only exists once an ACP agent is configured: comments have nowhere else to go. */
export function agentConfigured(): boolean {
  return useSettingsStore.getState().config.agent !== null;
}

export function useAgentConfigured(): boolean {
  return useSettingsStore((state) => state.config.agent !== null);
}

/** Turns commenting off when the agent is removed from the settings. Returns the unsubscribe function. */
export function watchAgentAvailability(): () => void {
  return useSettingsStore.subscribe((state, previous) => {
    if (state.config.agent !== null || previous.config.agent === null) return;
    void window.api.agent.stop().catch(console.error);
    const review = useReviewStore.getState();
    review.cancelCapture();
    review.closeBubble();
    review.setMode('off');
    const ui = useWorkbenchUiStore.getState();
    if (ui.sidebarView === 'comments') ui.showSidebarView('explorer');
  });
}
