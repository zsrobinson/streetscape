export type Snap = 'low' | 'mid' | 'high'

/** How tall the sheet stands at each stop, for a window this high. */
export const snapHeight = (snap: Snap, vh: number) => Math.round(snap === 'low' ? Math.min(150, vh * 0.24) : snap === 'mid' ? vh * 0.46 : vh - 76)
