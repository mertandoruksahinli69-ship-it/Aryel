import { Easing, spring } from 'remotion';

export const slide = Easing.bezier(0.23, 0.72, 0.27, 1);
export const reveal = progress => spring({
  frame: progress * 24, fps: 60, durationInFrames: 24, config: { damping: 25, stiffness: 125, overshootClamping: true }
});
