/** What a footprint is known to be. Index is stored in buildings.bin. Append only. */
export const BUILDING_KINDS = ['unknown', 'residential', 'commercial', 'education', 'medical', 'religious', 'civic'] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];
