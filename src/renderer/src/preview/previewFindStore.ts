import { create } from 'zustand';

/**
 * Find bar for rendered Markdown (side preview and rich editor), where
 * Monaco's find widget does not apply. One bar at most, owned by a group.
 */
interface PreviewFindState {
  /** Group whose find bar is open, if any. */
  groupId: string | null;
  /** Bumped on every open(), so the bar re-seeds and re-focuses its input. */
  focusRequest: number;
  /** F3 / Shift+F3 while the bar is open. */
  step: { direction: 1 | -1; seq: number };
  open: (groupId: string) => void;
  close: () => void;
  next: (direction: 1 | -1) => void;
}

export const usePreviewFindStore = create<PreviewFindState>((set) => ({
  groupId: null,
  focusRequest: 0,
  step: { direction: 1, seq: 0 },
  open: (groupId) => set((state) => ({ groupId, focusRequest: state.focusRequest + 1 })),
  close: () => set({ groupId: null }),
  next: (direction) => set((state) => ({ step: { direction, seq: state.step.seq + 1 } })),
}));
