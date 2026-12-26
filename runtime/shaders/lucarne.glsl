// The prelude: what the engine puts in front of every shader (shaders/<name>.glsl). A shader is
// one function, `vec4 draw(vec2 at)`, run once per pixel of the target it draws into; it
// returns that pixel's color, straight alpha (not premultiplied).
//
//   at        game pixels from the top left of what is drawn, y down, at the pixel's center
//             (floor(at) is the pixel): a sprite's frame pixels, mirrored when it is.
//   size      the size of what is drawn, in game pixels.
//   time      the game's clock, in seconds, moving between updates: one for every shader.
//   picture(at)         the art drawn (a sprite's frame, a tile, a glyph) at `at`; a panel's
//                       frame stretched over its box, as it is drawn; nothing for a rectangle.
//   picture(input, at)  an input: a sprite given as a value, in its frame's pixels (mirrored
//                       when it is), or in a pass another target, in its game pixels.
//
// The palette (palette.json), to call, never applied by the engine:
//   paletteSize         how many colors it has.
//   palette(i)          its color i, from 0.
//   nearest(c)          its color closest to c, as the eye sees colors (opacity counts too).
//   shadowOf(c)         the shadow of nearest(c): the one picked in the color dialog, else guessed.
//
// A shader's values are its uniforms, one per line, a default after `=`:
// `uniform float density = 0.5;` (float, int, bool, vec2, vec3, vec4; a sampler2D is an input).
// Everything named `lucarne_` is the engine's plumbing: never use it.

precision highp float;
precision highp int;
precision highp sampler2D;

/** The game's clock, in seconds. */
uniform float time;
/** The size of what is drawn, in game pixels. */
vec2 size;
/** How many colors the palette has. */
int paletteSize;

/**
 * An input (`uniform sampler2D name;` in a shader): a sprite given as a value, or another target in a pass.
 * `image` is its number among the shader's inputs, never the sampler itself: some Android phones
 * do not compile a struct holding a sampler given to a function.
 */
struct Input {
  int image;
  vec2 origin;
  vec2 size;
  float density;
  bool premultiplied;
  bool mirrored;
};

// --- The engine's plumbing ---

uniform sampler2D lucarne_page;
// The palette, one column per color: its color (row 0), in Oklab with its opacity (row 1), its shadow (row 2).
uniform sampler2D lucarne_palette;
uniform int lucarne_paletteSize;
uniform int lucarne_keep;
in vec2 lucarne_at;
flat in vec2 lucarne_size;
flat in vec2 lucarne_art;
// The art's own size (zero without art): `size` but for a panel, whose frame is stretched over it.
flat in vec2 lucarne_frame;
flat in vec4 lucarne_values[4];
out vec4 lucarne_color;

/** The art drawn, at `at`: transparent outside it, and for a rectangle. */
vec4 picture(vec2 at) {
  if (any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, lucarne_size)) || lucarne_frame.x <= 0.0) return vec4(0.0);
  // A panel's frame stretched over its box: what is past its middle pixel keeps to the far
  // edge, the middle pixel fills between (for anything else, size and frame are the same).
  vec2 middle = floor(lucarne_frame / 2.0);
  vec2 far = lucarne_size - (lucarne_frame - middle - 1.0);
  vec2 p = mix(min(floor(at), middle), floor(at - lucarne_size + lucarne_frame), greaterThanEqual(at, far));
  vec4 c = texelFetch(lucarne_page, ivec2(lucarne_art) + ivec2(p), 0);
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}

/** The pixel `at` of input number `image`: written by the engine after this file, from the shader's inputs. */
vec4 lucarne_read(int image, ivec2 at);

/** An input at `at`, in its game pixels: transparent outside it. */
vec4 picture(Input from, vec2 at) {
  if (any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, from.size))) return vec4(0.0);
  vec2 p = floor(at * from.density);
  if (from.mirrored) p.x = from.size.x * from.density - 1.0 - p.x;
  vec4 c = lucarne_read(from.image, ivec2(from.origin) + ivec2(p));
  if (!from.premultiplied) return c;
  return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}

/** The palette's color `i` (0 to paletteSize - 1). */
vec4 palette(int i) {
  return texelFetch(lucarne_palette, ivec2(i, 0), 0);
}

/** A color in Oklab: lightness, then two axes of hue, where distances match what the eye sees. */
vec3 lucarne_oklab(vec3 c) {
  vec3 lin = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  vec3 lms = vec3(
    dot(lin, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
    dot(lin, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
    dot(lin, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
  lms = pow(lms, vec3(1.0 / 3.0));
  return vec3(
    dot(lms, vec3(0.2104542553, 0.793617785, -0.0040720468)),
    dot(lms, vec3(1.9779984951, -2.428592205, 0.4505937099)),
    dot(lms, vec3(0.0259040371, 0.7827717662, -0.808675766)));
}

/** The place in the palette of the color closest to `c`; -1 without a palette. */
int lucarne_nearest(vec4 c) {
  vec4 lab = vec4(lucarne_oklab(c.rgb), c.a);
  int best = -1;
  float distance = 1e30;
  for (int i = 0; i < lucarne_paletteSize; i++) {
    vec4 d = texelFetch(lucarne_palette, ivec2(i, 1), 0) - lab;
    float dd = dot(d, d);
    if (dd < distance) {
      distance = dd;
      best = i;
    }
  }
  return best;
}

/** The palette's color closest to `c`, as the eye sees colors, opacity counting too (`c` itself without a palette). */
vec4 nearest(vec4 c) {
  int i = lucarne_nearest(c);
  return i < 0 ? c : palette(i);
}

/** The shadow of the palette's color closest to `c` (`c` itself without a palette). */
vec4 shadowOf(vec4 c) {
  int i = lucarne_nearest(c);
  return i < 0 ? c : texelFetch(lucarne_palette, ivec2(i, 2), 0);
}

/** Keeps the pixel or not (keep: 1 opaque only, 2 see-through only), then blends it premultiplied. */
void lucarne_finish(vec4 c) {
  if (lucarne_keep == 1 && c.a < 1.0) discard;
  if (lucarne_keep == 2 && (c.a <= 0.0 || c.a >= 1.0)) discard;
  lucarne_color = vec4(c.rgb * c.a, c.a);
}
