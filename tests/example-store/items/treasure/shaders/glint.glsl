// Lit pixels that twinkle over the art: screen.sprite(chest, shader('glint')).
uniform float amount = 0.03;
uniform vec4 light = vec4(1.0, 0.95, 0.7, 1.0);

vec4 draw(vec2 at) {
  vec4 c = picture(at);
  vec2 p = floor(at);
  float seed = fract(sin(dot(p, vec2(12.9898, 78.233)) + floor(time * 4.0)) * 43758.5453);
  if (seed < amount && c.a > 0.0) c.rgb = light.rgb;
  return c;
}
