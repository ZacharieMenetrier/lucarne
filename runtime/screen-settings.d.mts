// The types of the shared screen settings.
interface ScreenSettings {
  columns: number
  rows: number
  tileSize: number
}

export const DEFAULT_COLUMNS: 20
export const DEFAULT_ROWS: 11
export const DEFAULT_TILE_SIZE: 16
export const SETTING_LIMITS: Record<keyof ScreenSettings, { min: number; max: number }>
export const MAX_SCREEN_PIXELS: 4096
export function screenSize(settings: ScreenSettings): { width: number; height: number }
export function readSettings(text: string | null): Record<string, unknown>
export function parseScreenSettings(raw: Record<string, unknown>): ScreenSettings
