// A band of light that crosses the art again and again: screen.sprite(coin, shader('shine')).
uniform float seconds = 2.0;
uniform float width = 4.0;
uniform vec4 light = vec4(1.0, 1.0, 1.0, 0.7);

vec4 draw(vec2 at) {
  vec4 c = picture(at);
  float band = mod(time / seconds, 1.0) * (size.x + size.y + width) - width;
  float there = floor(at.x) + floor(at.y) - band;
  if (there >= 0.0 && there < width) c.rgb = mix(c.rgb, light.rgb, light.a);
  return c;
}
