export const SETTINGS_FILE: 'game.json'
export const PALETTE_FILE: 'palette.json'
export const BOARD_FILE: 'board.json'
export const GAME_CODE_FILE: 'game.js'
export const TSCONFIG_FILE: 'tsconfig.json'
export const ENGINE_DIR: 'lucarne'
export const TYPES_FILE: 'lucarne/lucarne.d.ts'
export const GUIDE_DIR: 'lucarne/docs'
export const AGENT_RULES_FILE: '.claude/rules/lucarne.md'
export const ACTORS_DIR: 'actors'
export const SERVICES_DIR: 'services'
export const CODE_DIR: 'code'
export const SPRITES_DIR: 'sprites'
export const TILES_DIR: 'tiles'
export const FONTS_DIR: 'fonts'
export const MAPS_DIR: 'maps'
export const INSTRUMENTS_DIR: 'instruments'
export const SONGS_DIR: 'songs'
export const SOUNDS_DIR: 'sounds'
export type EditorFolder = 'sprites' | 'tiles' | 'fonts' | 'maps' | 'instruments' | 'songs' | 'sounds'
export const EDITOR_FOLDERS: Record<EditorFolder, string[]>
export const EDITOR_FILES: string[]
export function isEditorFile(path: string): boolean
export function isCodeSource(path: string): boolean
