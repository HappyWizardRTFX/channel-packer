#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;

in vec2 uv;
uniform sampler2D image0, image1, image2, image3;
uniform usampler2D number0, number1, number2, number3;
uniform ivec4 channel;
uniform ivec4 inverted;
uniform vec4 fill;
uniform vec4 rangeLow;
uniform vec4 rangeHigh;

#ifdef OPERATOR_PASS
uniform int operation;
uniform float parameter;
uniform vec4 mask;
uniform bool maskBox;
uniform int maskLineAxis;
uniform bool toggle;
uniform bool seamless;
uniform vec2 aspect;
uniform vec4 transform;
layout(location = 0) out uvec4 bitsOut;
#else
uniform int viewMode;
uniform bool storedPremultiplied;
uniform bool opaqueOutput;
uniform vec2 displayScale;
uniform bool nearest;
uniform bool tiled;
uniform ivec4 discrete;
layout(location = 0) out vec4 colorOut;
#endif

float unpackFloat(uvec4 bytes) {
  return uintBitsToFloat(bytes.r | (bytes.g << 8u) | (bytes.b << 16u) | (bytes.a << 24u));
}

int address(int index, int size, bool repeatAxis) {
  // Repeat offsets have already been reduced to less than one period.
  return repeatAxis ? (index + size) % size : clamp(index, 0, size - 1);
}

void neighbors(vec2 point, ivec2 extent, bvec2 repeatAxes, out ivec2 a, out ivec2 b) {
  ivec2 low = ivec2(floor(point));
  a = ivec2(address(low.x, extent.x, repeatAxes.x), address(low.y, extent.y, repeatAxes.y));
  b = ivec2(address(low.x + 1, extent.x, repeatAxes.x), address(low.y + 1, extent.y, repeatAxes.y));
}

float sampleNumber(usampler2D tex, vec2 st, int slot) {
  ivec2 extent = textureSize(tex, 0);
#ifdef OPERATOR_PASS
  return unpackFloat(texelFetch(tex, clamp(ivec2(st * vec2(extent)), ivec2(0), extent - 1), 0));
#else
  if (nearest || discrete[slot] != 0) return unpackFloat(texelFetch(tex, clamp(ivec2(st * vec2(extent)), ivec2(0), extent - 1), 0));
  vec2 point = st * vec2(extent) - 0.5;
  ivec2 low, high;
  neighbors(point, extent, bvec2(tiled), low, high);
  vec2 weight = fract(point);
  float a = unpackFloat(texelFetch(tex, low, 0));
  float b = unpackFloat(texelFetch(tex, ivec2(high.x, low.y), 0));
  float c = unpackFloat(texelFetch(tex, ivec2(low.x, high.y), 0));
  float d = unpackFloat(texelFetch(tex, high, 0));
  return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);
#endif
}

float readPort(sampler2D image, usampler2D number, int slot, vec2 st) {
  int ch = channel[slot];
  float value = fill[slot];
  if (ch < 4) {
    float proxy = texture(image, st)[ch];
    value = (1.0 - proxy) * rangeLow[slot] + proxy * rangeHigh[slot];
  } else if (ch == 4) {
    value = sampleNumber(number, st, slot);
  }
  return inverted[slot] != 0 ? 1.0 - value : value;
}

#ifdef OPERATOR_PASS
float calculate(float a, float b, float alpha) {
  if (operation == 0) return a + b;
  if (operation == 1) {
    if (b == 0.0) return 1.0;
    if (a == 0.0) return 0.0;
    return pow(abs(a), b);
  }
  if (operation == 2) return a * b;
  if (operation == 3) {
    if (alpha == 0.0) return a;
    if (alpha == 1.0) return b;
    return (1.0 - alpha) * a + alpha * b;
  }
  if (operation == 4) return a - b;
  return a / (b < 0.0 ? min(b, -1e-5) : max(b, 1e-5));
}

float blend(float a, float b, float weight) {
  return weight == 0.0 || a == b ? a : a * (1.0 - weight) + b * weight;
}

float bilinear(vec2 point, ivec2 extent, bvec2 repeatAxes, vec2 weight) {
  ivec2 a, b;
  neighbors(point, extent, repeatAxes, a, b);
  return blend(
    blend(unpackFloat(texelFetch(number0, a, 0)), unpackFloat(texelFetch(number0, ivec2(b.x, a.y), 0)), weight.x),
    blend(unpackFloat(texelFetch(number0, ivec2(a.x, b.y), 0)), unpackFloat(texelFetch(number0, b, 0)), weight.x),
    weight.y
  );
}

float warped(vec2 st, bvec2 repeatAxes) {
  if (channel[0] != 4) return fill[0];
  ivec2 extent = textureSize(number0, 0);
  vec2 wrapped = vec2(repeatAxes.x ? fract(st.x) : st.x, repeatAxes.y ? fract(st.y) : st.y);
  vec2 point = wrapped * vec2(extent) - 0.5;
  return bilinear(point, extent, repeatAxes, fract(point));
}

// Match spatial.rs. Whole source periods require no correction.
float edgeWeight(float position, vec2 period) {
  if (all(lessThan(abs(period - round(period)), vec2(1e-5)))) return 0.0;
  return 0.5 * smoothstep(0.4375, 0.5, abs(position));
}

float seamlessRow(vec2 st, vec2 dx, float wx) {
  float value = warped(st, bvec2(true));
  if (wx == 0.0) return value;
  return blend(value, warped(st + dx, bvec2(true)), wx);
}

float seamlessSample(vec2 st, vec2 center) {
  float ratio = aspect.x / aspect.y;
  vec2 dx = vec2(transform.x, -transform.y * ratio) / parameter;
  vec2 dy = vec2(transform.y / ratio, transform.x) / parameter;
  float wx = edgeWeight(center.x, dx);
  float wy = edgeWeight(center.y, dy);
  dx *= -sign(center.x);
  float value = seamlessRow(st, dx, wx);
  if (wy == 0.0) return value;
  return blend(value, seamlessRow(st - sign(center.y) * dy, dx, wx), wy);
}

float spatial() {
  vec2 delta = uv - 0.5;
  if (operation == 8) {
    bool unrotated = all(equal(transform.xy, vec2(1.0, 0.0)));
    if (unrotated && parameter == 1.0) {
      if (all(equal(transform.zw, vec2(0.0)))) return readPort(image0, number0, 0, uv);
      if (!toggle) {
        if (channel[0] != 4) return fill[0];
        ivec2 extent = textureSize(number0, 0);
        vec2 shift = -transform.zw * vec2(extent);
        return bilinear(floor(gl_FragCoord.xy) + floor(shift), extent, bvec2(true), fract(shift));
      }
    }
    delta -= transform.zw;
    if (!unrotated) {
      float ratio = aspect.x / aspect.y;
      vec2 horizontal = vec2(transform.x, transform.y / ratio);
      vec2 vertical = vec2(-transform.y * ratio, transform.x);
      delta = vec2(dot(horizontal, delta), dot(vertical, delta));
    }
    vec2 st = delta / parameter + 0.5;
    if (toggle && (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0))))) return 0.0;
    if (seamless && !toggle && any(greaterThan(abs(uv - 0.5), vec2(0.4375)))) {
      return seamlessSample(st, uv - 0.5);
    }
    return warped(st, bvec2(!toggle));
  }

  delta *= aspect;
  if (operation == 9) {
    float outer = mask.z;
    if (outer == 0.0 || any(equal(mask.xy, vec2(0.0)))) return toggle ? 1.0 : 0.0;
    vec2 p = delta / mask.xy;
    float distance = 2.0 * (maskBox ? max(abs(p.x), abs(p.y)) : length(p));
    if (maskLineAxis > 0) {
      int axis = maskLineAxis - 1;
      if (2.0 * abs(p[1 - axis]) > outer) return toggle ? 1.0 : 0.0;
      distance = 2.0 * abs(p[axis]);
    } else if (!maskBox && mask.w > 0.0) {
      // Measure from the upward vertex in the same sampling grid as the exporter.
      float angle = p.y == 0.0 ? sign(p.x) * 1.57079632679 : atan(p.x, -p.y);
      float halfSector = mask.w * 0.5;
      distance = distance * cos(mod(angle, mask.w) - halfSector) / cos(halfSector);
    }
    float inner = outer * (1.0 - parameter);
    float value = inner >= outer ? (distance <= outer ? 1.0 : 0.0) : 1.0 - smoothstep(inner, outer, distance);
    return toggle ? 1.0 - value : value;
  }

  float radius = 2.0 * length(delta);
  if (radius > 1.0) return 0.0;
  float angle = delta.y == 0.0 ? sign(delta.x) * 0.25 : atan(delta.x, -delta.y) / 6.28318530718;
  if (parameter != 0.0) angle += parameter * (radius - 1.0);
  return toggle ? warped(vec2(radius, angle), bvec2(false, true)) : warped(vec2(angle, radius), bvec2(true, false));
}
#endif

void main() {
#ifdef OPERATOR_PASS
  float value;
  if (operation < 6) {
    float a = readPort(image0, number0, 0, uv);
    float b = readPort(image1, number1, 1, uv);
    float alpha = readPort(image2, number2, 2, uv);
    value = calculate(a, b, alpha);
  } else if (operation == 6) {
    value = readPort(image0, number0, 0, uv);
  } else if (operation == 10) {
    float inputValue = readPort(image0, number0, 0, uv);
    float last = parameter - 1.0;
    value = isnan(inputValue) ? 0.0 : min(floor(clamp(inputValue, 0.0, 1.0) * parameter), last) / last;
  } else {
    value = spatial();
  }
  value = isnan(value) ? 0.0 : clamp(value, -3.402823466e38, 3.402823466e38);
  uint bits = floatBitsToUint(value);
  bitsOut = uvec4(bits & 255u, (bits >> 8u) & 255u, (bits >> 16u) & 255u, bits >> 24u);
#else
  vec2 st = (vec2(uv.x, 1.0 - uv.y) - 0.5) / displayScale + 0.5;
  if (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0)))) {
    colorOut = vec4(0.0);
    return;
  }
  if (tiled) st = fract(st * 3.0);
  vec4 value = vec4(
    readPort(image0, number0, 0, st), readPort(image1, number1, 1, st),
    readPort(image2, number2, 2, st), readPort(image3, number3, 3, st)
  );
  // Channel inspection shows the stored RGB. The transparent view blends once.
  if (storedPremultiplied && (viewMode != 0 || opaqueOutput)) value.rgb *= value.a;
  value = clamp(value, 0.0, 1.0);
  if (viewMode == 0) colorOut = vec4(value.rgb, opaqueOutput ? 1.0 : value.a);
  else if (viewMode == 1) colorOut = vec4(value.rgb, 1.0);
  else colorOut = vec4(vec3(value[viewMode - 2]), 1.0);
#endif
}
