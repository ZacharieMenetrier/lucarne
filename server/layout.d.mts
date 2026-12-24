export const SETTINGS_FILE: 'game.json'
export const PALETTE_FILE: 'palette.json'
export const TEXTS_FILE: 'texts.json'
export const BOARD_FILE: 'board.json'
export const GAME_CODE_FILE: 'game.js'
export const TSCONFIG_FILE: 'tsconfig.json'
export const ENGINE_DIR: 'lucarne'
export const TYPES_FILE: 'lucarne/lucarne.d.ts'
export const TEXT_TYPES_FILE: 'lucarne/text.d.ts'
export const GUIDE_DIR: 'lucarne/docs'
export const ENGINE_SHADERS_DIR: 'lucarne/shaders'
export const ENGINE_RENDER_FILE: 'lucarne/render.ts'
export const GAME_AGENTS_FILE: 'AGENTS.md'
export const GAME_CLAUDE_FILE: 'CLAUDE.md'
export const ENGINE_AGENTS_FILE: 'lucarne/AGENTS.md'
export const ACTORS_DIR: 'actors'
export const SERVICES_DIR: 'services'
export const CODE_DIR: 'code'
export const TEXT_EXTENSION: '.txt'
export const SHADERS_DIR: 'shaders'
export const RENDER_FILE: 'render.ts'
export const SPRITES_DIR: 'sprites'
export const ICON_SPRITE: 'icon'
export const TILES_DIR: 'tiles'
export const FONTS_DIR: 'fonts'
export const MAPS_DIR: 'maps'
export const INSTRUMENTS_DIR: 'instruments'
export const SONGS_DIR: 'songs'
export const SOUNDS_DIR: 'sounds'
export type EditorFolder = 'shaders' | 'sprites' | 'tiles' | 'fonts' | 'maps' | 'instruments' | 'songs' | 'sounds'
export const EDITOR_FOLDERS: Record<EditorFolder, string[]>
export const MAX_ART_SIZE: number
export const ART_FOLDERS: string[]
export const GROUP_FOLDERS: string[]
export function groupIn(path: string): string
export function withoutGroup(path: string): string
export function sameNameError(paths: Iterable<string>): string | null
export const EDITOR_FILES: string[]
export function isEditorFile(path: string): boolean
export function classFile(path: string): { kind: 'actor' | 'service'; name: string } | null
export function shaderIn(path: string): string | null
export const CODE_ROOTS: string[]
export function isInCode(path: string): boolean
export function isCodeSource(path: string): boolean
