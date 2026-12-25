/**
 * Every number that shapes how the jeep feels lives here.
 * Open the game with ?tune to change them live.
 *
 * Axes: +x right, +y up, -z forward (jeep-local). Units are SI.
 */
export interface VehicleConfig {
  mass: number;
  /** Centre of mass relative to the body origin. Lower = more stable. */
  comY: number;
  comZ: number;
  /** Principal inertia (pitch, yaw, roll) as multiples of a solid box. */
  inertiaScale: [number, number, number];

  wheelRadius: number;
  wheelbase: number;
  track: number;
  /** Suspension top mount height relative to body origin. */
  mountY: number;

  suspRest: number;
  suspTravel: number;
  /** Natural frequency in Hz; spring rate is derived from it. */
  suspFreq: number;
  dampBump: number;
  dampRebound: number;
  antiRoll: number;

  gripFront: number;
  gripRear: number;
  /** Slip angle (deg) where cornering force peaks. */
  slipPeakFront: number;
  slipPeakRear: number;
  /** Grip left once fully sliding, as a fraction of peak. */
  slideGrip: number;
  /** How much drive/brake force eats into cornering grip, 0..1. */
  combinedSlip: number;
  /** Grip lost per unit of extra load; makes weight transfer matter. */
  loadSensitivity: number;
  /** 0 = tyre forces act at ground level (full body roll), 1 = at the centre of mass. */
  rollRelief: number;
  pitchRelief: number;

  maxTorque: number;
  idleRpm: number;
  redlineRpm: number;
  gears: number[];
  reverseGear: number;
  finalDrive: number;
  shiftUpRpm: number;
  shiftDownRpm: number;
  shiftTime: number;
  engineBrake: number;
  /** Fraction of drive torque sent to the front axle. */
  frontDrive: number;

  brakeForce: number;
  brakeBias: number;
  handbrakeGrip: number;

  drag: number;
  rolling: number;

  steerLock: number;
  /** >1 lets the driver ask for more than the tyres can give at speed. */
  steerOverdrive: number;
  steerSpeed: number;
  steerReturn: number;
  /** How strongly the front wheels self-align with the direction of travel in a slide. */
  caster: number;
  /** Driver steering authority (deg) around the self-aligned angle while sliding. */
  driftSteer: number;
  /** Extra self-alignment while steering into a slide; higher = smaller, steadier drift angle. */
  driftStability: number;
  /** Body slip angle (deg) where the jeep counts as sliding and the drift helpers fade in. */
  slideOnset: number;
  /** Rear cornering grip given up to the throttle while sliding; this is what sustains a drift. */
  powerSlide: number;
  /** Extra yaw damping while sliding, to keep slides catchable. */
  yawDamp: number;
  /** Fraction of drive torque removed when fully sideways; stops slides becoming spins. */
  slideThrottleCut: number;
  /** Reverse speed limit, m/s. */
  reverseMax: number;
}

export const JEEP: VehicleConfig = {
  mass: 1250,
  comY: -0.3,
  comZ: -0.08,
  inertiaScale: [1.0, 1.0, 1.3],

  wheelRadius: 0.38,
  wheelbase: 2.4,
  track: 1.5,
  mountY: -0.15,

  suspRest: 0.5,
  suspTravel: 0.26,
  suspFreq: 1.35,
  dampBump: 0.4,
  dampRebound: 0.6,
  antiRoll: 3000,

  gripFront: 1.0,
  gripRear: 1.1,
  slipPeakFront: 7,
  slipPeakRear: 8,
  slideGrip: 0.78,
  combinedSlip: 0.75,
  loadSensitivity: 0.12,
  rollRelief: 0.05,
  pitchRelief: 0.1,

  maxTorque: 300,
  idleRpm: 900,
  redlineRpm: 4600,
  gears: [3.6, 2.1, 1.4, 1.0],
  reverseGear: 3.4,
  finalDrive: 4.3,
  shiftUpRpm: 3900,
  shiftDownRpm: 1700,
  shiftTime: 0.22,
  engineBrake: 0.14,
  frontDrive: 0,

  brakeForce: 13000,
  brakeBias: 0.62,
  handbrakeGrip: 0.6,

  drag: 2.5,
  rolling: 0.014,

  steerLock: 34,
  steerOverdrive: 1.7,
  steerSpeed: 2.6,
  steerReturn: 4.5,
  caster: 1.0,
  driftSteer: 15,
  driftStability: 0.3,
  slideOnset: 10,
  powerSlide: 0.4,
  yawDamp: 1.2,
  slideThrottleCut: 0.1,
  reverseMax: 8,
};

export interface SurfaceInfo {
  /** Friction multiplier. */
  grip: number;
  /** Rolling resistance multiplier. */
  drag: number;
  /** Bump height in metres. */
  bump: number;
  kind: 'asphalt' | 'dirt' | 'ground' | 'water';
}

export const SURFACES: Record<SurfaceInfo['kind'], SurfaceInfo> = {
  asphalt: { grip: 1.0, drag: 1, bump: 0, kind: 'asphalt' },
  dirt: { grip: 0.8, drag: 2.2, bump: 0.02, kind: 'dirt' },
  ground: { grip: 0.68, drag: 3.5, bump: 0.035, kind: 'ground' },
  water: { grip: 0.6, drag: 7, bump: 0.02, kind: 'water' },
};

/** What the tyres need to know about the ground under one wheel. */
export interface GroundSample {
  surface: SurfaceInfo;
  /** Height of the driving surface above the physics ground here (a road sits a little proud of its verge). */
  lift: number;
}

const DRY = { asphalt: SURFACES.asphalt.grip, dirt: SURFACES.dirt.grip, ground: SURFACES.ground.grip };

/** Rain on the roads, 0 dry to 1 soaked: asphalt loses a tenth of its grip, earth turns to mud. */
export function setWetness(wet: number) {
  SURFACES.asphalt.grip = DRY.asphalt * (1 - 0.1 * wet);
  SURFACES.dirt.grip = DRY.dirt * (1 - 0.16 * wet);
  SURFACES.ground.grip = DRY.ground * (1 - 0.14 * wet);
}
