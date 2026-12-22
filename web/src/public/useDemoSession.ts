import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  createInitialDemoState,
  demoStageFromQuery,
  reduceDemoState,
  type DemoAction,
  type DemoStage,
  type DemoState
} from './demoMachine';

export const DEMO_PLAYBACK_INTERVAL_MS = 1200;

export const DEMO_PLAYBACK_STEPS: DemoAction[] = [
  { type: 'inspectStage', stage: 'changes' },
  { type: 'inspectStage', stage: 'checks' },
  { type: 'runChecks' },
  { type: 'applyCorrection' },
  { type: 'inspectStage', stage: 'checks' },
  { type: 'runChecks' },
  { type: 'inspectStage', stage: 'review' }
];

export function useDemoSession(options: { initialStage?: DemoStage; onStageChange?: (stage: DemoStage) => void } = {}) {
  const initialStage = options.initialStage || demoStageFromQuery(undefined);
  const state = ref<DemoState>(createInitialDemoState(initialStage));
  const announcement = ref(state.value.announcement);
  const initialReduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
  const reducedMotion = ref(initialReduced);
  const motionEnabled = ref(!initialReduced);
  const playing = ref(false);
  const playbackIndex = ref(0);

  let playbackTimer: ReturnType<typeof setTimeout> | null = null;
  let mediaQuery: MediaQueryList | null = null;
  let mediaHandler: ((event: MediaQueryListEvent) => void) | null = null;

  function clearPlaybackTimer() {
    if (playbackTimer !== null) {
      clearTimeout(playbackTimer);
      playbackTimer = null;
    }
  }

  function cancelPlayback(resetIndex = true) {
    clearPlaybackTimer();
    playing.value = false;
    if (resetIndex) playbackIndex.value = 0;
  }

  function dispatch(action: DemoAction): DemoState {
    const next = reduceDemoState(state.value, action);
    state.value = next;
    announcement.value = next.announcement;
    options.onStageChange?.(next.stage);
    return next;
  }

  function dispatchManual(action: DemoAction): DemoState {
    cancelPlayback();
    return dispatch(action);
  }

  function scheduleNext() {
    clearPlaybackTimer();
    if (!playing.value || !motionEnabled.value) return;
    playbackTimer = setTimeout(() => {
      playbackTimer = null;
      if (!playing.value || !motionEnabled.value) return;
      if (playbackIndex.value >= DEMO_PLAYBACK_STEPS.length) {
        playing.value = false;
        return;
      }
      const step = DEMO_PLAYBACK_STEPS[playbackIndex.value];
      playbackIndex.value += 1;
      const next = reduceDemoState(state.value, step);
      state.value = next;
      options.onStageChange?.(next.stage);
      if (playbackIndex.value >= DEMO_PLAYBACK_STEPS.length) {
        playing.value = false;
        announcement.value = 'Walkthrough stopped at review. Approval and draft creation remain manual; choose whether to approve this sample candidate.';
        return;
      }
      announcement.value = next.announcement;
      scheduleNext();
    }, DEMO_PLAYBACK_INTERVAL_MS);
  }

  function togglePlayback() {
    if (!motionEnabled.value) return;
    if (playing.value) {
      clearPlaybackTimer();
      playing.value = false;
      announcement.value = 'Walkthrough paused. Manual steps remain available; approval and draft creation are never automated.';
      return;
    }
    if (playbackIndex.value >= DEMO_PLAYBACK_STEPS.length || playbackIndex.value === 0) {
      const fresh = createInitialDemoState('task', 'Walkthrough started from the fictional task. Approval and draft creation are never automated.');
      state.value = fresh;
      announcement.value = fresh.announcement;
      options.onStageChange?.(fresh.stage);
      playbackIndex.value = 0;
    }
    playing.value = true;
    announcement.value = playbackIndex.value > 0
      ? 'Walkthrough resumed. Approval and draft creation are never automated.'
      : 'Walkthrough started. Approval and draft creation are never automated.';
    scheduleNext();
  }

  function toggleMotion() {
    if (reducedMotion.value) return;
    if (motionEnabled.value) {
      motionEnabled.value = false;
      cancelPlayback();
      announcement.value = 'Motion disabled. Manual steps remain available.';
    } else {
      motionEnabled.value = true;
      announcement.value = 'Motion enabled.';
    }
  }

  function resetSession() {
    cancelPlayback();
    dispatch({ type: 'reset' });
  }

  function onVisibilityChange() {
    if (document.hidden) {
      cancelPlayback();
      announcement.value = 'Walkthrough paused because the page is hidden.';
    }
  }

  function onPageHide() {
    cancelPlayback();
  }

  onMounted(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      reducedMotion.value = mediaQuery.matches;
      if (mediaQuery.matches) {
        motionEnabled.value = false;
        cancelPlayback();
      }
      mediaHandler = event => {
        reducedMotion.value = event.matches;
        if (event.matches) {
          motionEnabled.value = false;
          cancelPlayback();
          announcement.value = 'Reduced motion enabled by your device. Animation and automatic playback are off; manual steps remain available.';
        }
      };
      if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', mediaHandler);
      else mediaQuery.addListener(mediaHandler);
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
  });

  onBeforeUnmount(() => {
    cancelPlayback();
    if (mediaQuery && mediaHandler) {
      if (typeof mediaQuery.removeEventListener === 'function') mediaQuery.removeEventListener('change', mediaHandler);
      else mediaQuery.removeListener(mediaHandler);
    }
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
  });

  const playbackLabel = computed(() => {
    if (playing.value) return 'Pause walkthrough';
    if (playbackIndex.value > 0 && playbackIndex.value < DEMO_PLAYBACK_STEPS.length) return 'Resume walkthrough';
    if (playbackIndex.value >= DEMO_PLAYBACK_STEPS.length) return 'Replay walkthrough';
    return 'Play walkthrough';
  });

  return {
    state,
    announcement,
    reducedMotion,
    motionEnabled,
    playing,
    playbackLabel,
    dispatch,
    dispatchManual,
    cancelPlayback,
    togglePlayback,
    toggleMotion,
    resetSession
  };
}
