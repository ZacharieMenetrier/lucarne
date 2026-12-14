// The shader files, imported as text (Vite's `?raw`): declared here too, for the compilers
// that run without Vite's types (scripts/dts.mjs).
declare module '*.glsl?raw' {
  const source: string
  export default source
}
