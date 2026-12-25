/** What a text says in one language: its words, or its forms by number. */
export type Words = string | Record<string, string>
export interface TextsFile {
  /** The first is the one the game is written in. */
  languages: string[]
  /** Where the texts are written, in order: each one's title, and the names of its texts. */
  sections: { title: string; names: string[] }[]
  /** By name, then by language. */
  texts: Record<string, Record<string, Words>>
  /** When a text shows, by its name; none for one that does not say. */
  about: Record<string, string>
  /** What the maps and headers say, by its text in the first language. */
  lines: Record<string, Record<string, Words>>
}
export const FORMS: string[]
export const NO_TEXTS: Readonly<TextsFile>
export function isLanguage(tag: unknown): boolean
export function valuesIn(words: Words): string[]
export function isWritten(words: Words | undefined): boolean
export function parseTexts(text: string): TextsFile
export function serializeTexts(texts: TextsFile): string
export function textError(name: string, words: Record<string, Words>, languages: readonly string[]): string | null
export function textErrors(text: string): { line: number; col: number; message: string }[]
export function textsTypes(texts: TextsFile): { language: string; texts: string }
