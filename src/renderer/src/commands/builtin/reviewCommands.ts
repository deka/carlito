import { agentConfigured } from '../../review/agentAvailability';
import { annotate, sendStackedComments } from '../../review/reviewController';
import { useReviewStore } from '../../review/useReviewStore';
import { useWorkbenchUiStore } from '../../store/useWorkbenchUiStore';
import { registerCommand } from '../registry';

export function registerReviewCommands(): void {
  registerCommand({
    id: 'review.toggleMode',
    title: 'Toggle Comment Mode (Off / Last Used)',
    category: 'Review',
    enabled: agentConfigured,
    keybinding: 'Ctrl+Alt+R',
    run: () => useReviewStore.getState().toggleMode(),
  });
  registerCommand({
    id: 'review.mode.single',
    title: 'Comment Mode: Single (send each comment)',
    category: 'Review',
    enabled: agentConfigured,
    run: () => useReviewStore.getState().setMode('single'),
  });
  registerCommand({
    id: 'review.mode.multiple',
    title: 'Comment Mode: Multiple (stack comments)',
    category: 'Review',
    enabled: agentConfigured,
    run: () => useReviewStore.getState().setMode('multiple'),
  });
  registerCommand({
    id: 'review.showComments',
    title: 'Show Comments',
    category: 'Review',
    enabled: agentConfigured,
    run: () => useWorkbenchUiStore.getState().toggleSidebarView('comments'),
  });
  registerCommand({
    id: 'agent.start',
    title: 'Start Agent',
    category: 'Agent',
    enabled: agentConfigured,
    run: async () => {
      await window.api.agent.start();
    },
  });
  registerCommand({
    id: 'agent.stop',
    title: 'Stop Agent',
    category: 'Agent',
    enabled: agentConfigured,
    run: () => window.api.agent.stop(),
  });
  registerCommand({
    id: 'agent.cancel',
    title: 'Cancel Agent Turn',
    category: 'Agent',
    enabled: agentConfigured,
    run: () => window.api.agent.cancel(),
  });
  registerCommand({
    id: 'review.sendAll',
    title: 'Send All Stacked Comments to the Agent',
    category: 'Review',
    enabled: agentConfigured,
    run: () => sendStackedComments(),
  });
  registerCommand({
    id: 'review.annotate',
    title: 'Comment Selection or Screen Area for the Agent',
    category: 'Review',
    enabled: agentConfigured,
    keybinding: 'Ctrl+Alt+C',
    run: annotate,
  });
}
