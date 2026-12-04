export const perimeterParticleUnits = [1, 10, 100] as const;

/** Diameter in unscaled canvas pixels, shared with the on-screen legend. */
export function perimeterParticleDiameter(unit: number): number {
  if (unit === 100) return 13;
  if (unit === 10) return 9;
  return 6;
}
