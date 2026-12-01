import { annotate, sendStackedComments } from '../../review/reviewController';
import { useReviewStore } from '../../review/useReviewStore';
import { useWorkbenchUiStore } from '../../store/useWorkbenchUiStore';
import { registerCommand } from '../registry';

export function registerReviewCommands(): void {
  registerCommand({
    id: 'review.toggleMode',
    title: 'Toggle Comment Mode (Off / Last Used)',
    category: 'Review',
    keybinding: 'Ctrl+Alt+R',
    run: () => useReviewStore.getState().toggleMode(),
  });
  registerCommand({
    id: 'review.mode.single',
    title: 'Comment Mode: Single (send each comment)',
    category: 'Review',
    run: () => useReviewStore.getState().setMode('single'),
  });
  registerCommand({
    id: 'review.mode.multiple',
    title: 'Comment Mode: Multiple (stack comments)',
    category: 'Review',
    run: () => useReviewStore.getState().setMode('multiple'),
  });
  registerCommand({
    id: 'review.showComments',
    title: 'Show Comments',
    category: 'Review',
    run: () => useWorkbenchUiStore.getState().toggleSidebarView('comments'),
  });
  registerCommand({
    id: 'review.sendAll',
    title: 'Send All Stacked Comments to Claude',
    category: 'Review',
    run: () => sendStackedComments(),
  });
  registerCommand({
    id: 'review.annotate',
    title: 'Comment Selection or Screen Area for Claude',
    category: 'Review',
    keybinding: 'Ctrl+Alt+C',
    run: annotate,
  });
}
