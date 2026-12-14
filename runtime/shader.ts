// A game's shaders as its code sees them: by name, each with its values (its uniforms) and
// their types in code. The files are shaders/<name>.glsl (see server/shaders.mjs); the engine
// has its own, readable in lucarne/shaders/ (sprite, fill, text).

/**
 * Every shader the game can draw with, by name, with its values: the engine's (sprite, fill,
 * text) and the game's own (shaders/<name>.glsl). In a game folder, lucarne.d.ts lists them
 * (see server/gametypes.mjs): a `float` or `int` is a number, a `bool` a boolean, a `vec2`
 * `{ x, y }`, a `vec3` or `vec4` a color ('#rrggbb'), a `sampler2D` a sprite.
 */
export type Shaders = Record<string, Record<string, unknown>>
