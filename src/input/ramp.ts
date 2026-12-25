/**
 * Keyboard pedals are switches; feet are not. Keys move the pedal over a short
 * time instead of instantly, so a tap is a dab and a hold is the full pedal.
 * Seconds from nothing to full (and from full to nothing).
 */
export const PEDAL_RAMP = { throttle: 0.18, brake: 0.3, release: 0.1 };
