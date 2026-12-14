// A character of a text: its glyph's ink, in the text's color.

uniform vec4 color;

vec4 draw(vec2 at) {
  return vec4(color.rgb, color.a * picture(at).a);
}
