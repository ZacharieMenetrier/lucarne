// The prelude: what the engine puts in front of every shader (shaders/<name>.glsl). A shader is
// one function, `vec4 draw(vec2 at)`, run once per pixel of the target it draws into; it
// returns that pixel's color, straight alpha (not premultiplied).
//
//   at        game pixels from the top left of what is drawn, y down, at the pixel's center
//             (floor(at) is the pixel): a sprite's frame pixels, mirrored when it is.
//   size      the size of what is drawn, in game pixels.
//   time      the game's clock, in seconds, moving between updates: one for every shader.
//   picture(at)         the art drawn (a sprite's frame, a tile, a glyph) at `at`.
//   picture(input, at)  another target (in a pass), at `at` in its game pixels.
//
// A shader's values are its uniforms (`uniform vec4 color;`). Everything named `lucarne_` is
// the engine's plumbing: never use it.

precision highp float;
precision highp int;
precision highp sampler2D;

/** The game's clock, in seconds. */
uniform float time;
/** The size of what is drawn, in game pixels. */
vec2 size;

/** Another target read by a pass (`uniform sampler2D name;` in a shader). */
struct Input {
  sampler2D image;
  vec2 origin;
  vec2 size;
  float density;
  bool premultiplied;
};

// --- The engine's plumbing ---

uniform sampler2D lucarne_page;
uniform int lucarne_keep;
in vec2 lucarne_at;
flat in vec2 lucarne_size;
flat in vec2 lucarne_art;
flat in vec4 lucarne_values[4];
out vec4 lucarne_color;

/** The art drawn, at `at` in its own pixels: transparent outside it. */
vec4 picture(vec2 at) {
  if (any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, lucarne_size))) return vec4(0.0);
  vec4 c = texelFetch(lucarne_page, ivec2(lucarne_art) + ivec2(floor(at)), 0);
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}

/** Another target at `at`, in its game pixels: transparent outside it. */
vec4 picture(Input from, vec2 at) {
  if (any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, from.size))) return vec4(0.0);
  vec4 c = texelFetch(from.image, ivec2(from.origin) + ivec2(floor(at * from.density)), 0);
  if (!from.premultiplied) return c;
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}

/** Keeps the pixel or not (keep: 1 opaque only, 2 see-through only), then blends it premultiplied. */
void lucarne_finish(vec4 c) {
  if (lucarne_keep == 1 && c.a < 1.0) discard;
  if (lucarne_keep == 2 && (c.a <= 0.0 || c.a >= 1.0)) discard;
  lucarne_color = vec4(c.rgb * c.a, c.a);
}
