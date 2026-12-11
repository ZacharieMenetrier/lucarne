export const NAME_RE: RegExp
export const NAME_RULE: string
export function nameError(name: string, kind: string, example: string, taken?: (name: string) => boolean, current?: string): string | null
export function uniqueName(base: string, taken: (name: string) => boolean): string
export function className(name: string): string
export function nameFromFile(file: string, fallback: string): string
