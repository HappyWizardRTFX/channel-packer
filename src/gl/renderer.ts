import fragment from './composite.frag?raw';
import vertex from './fullscreen.vert?raw';
import { channelPort, channels, extentFor, freshInput, inputPorts, isBundle, operations, outputFill, pathKey, portInput, takesTexture } from '../state/model';
import type { Asset, Extent, Input, Node, TransformSettings, ViewMode } from '../state/model';

type AssetMap = Record<string, Asset>;
type Proxy = NonNullable<Asset['preview']>;
type Pass = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> };

const COPY = 6;
const RADIAL = 7;
const TRANSFORM = 8;
const SHAPE = 9;
const POSTERIZE = 10;

type PreviewInput = Input & { grid?: boolean };
type PreviewStep = {
  key: string;
  operation: number;
  inputs: PreviewInput[];
  parameter?: number;
  mask?: [scaleX: number, scaleY: number, size: number, sector: number];
  maskBox?: boolean;
  maskLineAxis?: number;
  toggle?: boolean;
  seamless?: boolean;
  transform?: [number, number, number, number];
};

const sampleKey = (source: NonNullable<Input['source']>) => JSON.stringify([source.nodeId, source.channel]);
const fromSocket = (nodeId: string, channel: NonNullable<Input['source']>['channel']): Input =>
  ({ ...freshInput(0), source: { nodeId, channel } });

function transformUniform(settings: TransformSettings): NonNullable<PreviewStep['transform']> {
  const turn = Math.fround(settings.rotation) % 360;
  const angle = turn < 0 ? Math.fround(turn + 360) : turn;
  const periodic = !settings.clamp && Math.fround(settings.percent) === 100 && (angle === 0 || angle === 360);
  const phase = (value: number) => (periodic ? Math.fround(value) % 100 : Math.fround(value)) / 100 || 0;
  const offset: [number, number] = [phase(settings.offsetX), phase(settings.offsetY)];
  if (angle === 0 || angle === 360) return [1, 0, ...offset];
  if (angle === 90) return [0, 1, ...offset];
  if (angle === 180) return [-1, 0, ...offset];
  if (angle === 270) return [0, -1, ...offset];
  const radians = Math.fround(angle * Math.fround(Math.PI / 180));
  return [Math.cos(radians), Math.sin(radians), ...offset];
}

export function previewPlan(node: Node, nodes: Node[]) {
  const sources = new Map(nodes.map((item) => [item.id, item]));
  const result: PreviewInput[] = channels.map((channel) => {
    if (node.kind === 'output') return node.inputs[channelPort(channel)];
    if (node.kind === 'shape' || node.kind === 'math') return fromSocket(node.id, 'Value');
    if (node.kind === 'split') {
      if (node.channels.length === 1) return fromSocket(node.id, node.channels[0]);
      if (!node.channels.includes(channel)) return freshInput(outputFill(channelPort(channel)));
    }
    return fromSocket(node.id, channel);
  });
  const order: PreviewStep[] = [];
  const completed = new Set<string>();
  const visiting = new Set<string>();
  const refs = new Map<string, number>();
  const compute = (input: PreviewInput): PreviewStep | undefined => {
    const source = input.source;
    const item = source && sources.get(source.nodeId);
    if (!source || !item) return;
    const key = sampleKey(source);
    if (item.kind === 'image' && input.grid) {
      return { key, operation: COPY, inputs: [fromSocket(item.id, source.channel)] };
    }
    if (item.kind === 'math') {
      return { key, operation: operations[item.op].shader, inputs: inputPorts(item).map((port) => portInput(item, port)) };
    }
    if (item.kind === 'combine' && !isBundle(source.channel) && source.channel !== 'Value') {
      return { key, operation: COPY, inputs: [item.inputs[channelPort(source.channel)]] };
    }
    if (item.kind === 'shape') {
      const x = item.sizeX / 100;
      const y = item.sizeY / 100;
      const thickness = item.thickness / 100;
      const line = item.form === 'line';
      const sector = item.corners === 0 ? 0 : Math.fround(2 * Math.PI) / item.corners;
      return {
        key, operation: SHAPE, inputs: [], parameter: item.softness / 100, toggle: item.invert,
        mask: [line && item.vertical ? x * thickness : x, line && !item.vertical ? y * thickness : y, item.size / 100, sector],
        maskBox: item.form !== 'circle',
        maskLineAxis: line ? (item.vertical ? 1 : 2) : 0,
      };
    }
    if (takesTexture(item)) {
      const texture = item.inputs.texture.source;
      const channel = isBundle(texture?.channel) ? source.channel : texture?.channel;
      const opaque = texture?.channel === 'RGB' && source.channel === 'A';
      const binding: PreviewInput = opaque ? freshInput(1) : texture && channel ? fromSocket(texture.nodeId, channel) : freshInput(0);
      if (item.kind === 'split') return { key, operation: COPY, inputs: [binding] };
      if (item.kind === 'oneMinus') {
        binding.invert = !opaque && !!texture && (texture.channel !== 'RGBA' || source.channel !== 'A' || item.invertAlpha);
        return { key, operation: COPY, inputs: [binding] };
      }
      if (item.kind === 'posterize') {
        return { key, operation: POSTERIZE, inputs: [binding], parameter: item.levels };
      }
      binding.grid = true;
      if (item.settings.op === 'transform') {
        return {
          key, operation: TRANSFORM, inputs: [binding], parameter: Math.fround(item.settings.percent) / 100,
          toggle: item.settings.clamp, seamless: !item.settings.clamp && item.settings.seamless,
          transform: transformUniform(item.settings),
        };
      }
      return {
        key, operation: RADIAL, inputs: [binding], toggle: item.settings.vertical,
        parameter: (Math.fround(item.settings.twist) - 100) / 100,
      };
    }
  };
  const require = (inputs: PreviewInput[]) => inputs.flatMap((input) => {
    const step = compute(input);
    if (!step) return [];
    refs.set(step.key, (refs.get(step.key) ?? 0) + 1);
    return [{ step, finish: false }];
  });
  const stack = require(result).reverse();
  while (stack.length) {
    const { step, finish } = stack.pop()!;
    if (completed.has(step.key)) continue;
    if (finish) {
      visiting.delete(step.key);
      completed.add(step.key);
      order.push(step);
      continue;
    }
    if (visiting.has(step.key)) throw new Error('The preview graph contains a cycle');
    visiting.add(step.key);
    stack.push({ step, finish: true });
    stack.push(...require(step.inputs).reverse());
  }
  // Match the exporter's edge handling when an input image is resampled to
  // the graph grid. Propagate each UV lookup through pointwise operations.
  const repeat = new Map<string, [boolean, boolean]>();
  const required = new Map<string, [boolean, boolean]>();
  for (let i = order.length - 1; i >= 0; i--) {
    const step = order[i];
    const axes = step.operation === TRANSFORM ? [!step.toggle, !step.toggle] :
      step.operation === RADIAL ? [!step.toggle, !!step.toggle] : required.get(step.key);
    if (!axes || (!axes[0] && !axes[1])) continue;
    for (const { source } of step.inputs) {
      if (!source) continue;
      const upstream = sources.get(source.nodeId);
      const image = upstream?.kind === 'image';
      const map = image ? repeat : required;
      const key = image ? pathKey(upstream.path) : sampleKey(source);
      const previous = map.get(key);
      map.set(key, [axes[0] || !!previous?.[0], axes[1] || !!previous?.[1]]);
    }
  }
  return { sources, result, order, refs, repeat };
}

export const viewModes: ViewMode[] = ['RGBA', 'RGB', ...channels];

class Renderer {
  canvas = document.createElement('canvas');
  gl: WebGL2RenderingContext;
  operator: Pass;
  display: Pass;
  framebuffer: WebGLFramebuffer;
  scratchImage: WebGLTexture;
  scratchNumber: WebGLTexture;
  textures = new Map<Proxy, WebGLTexture>();

  constructor() {
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is unavailable');
    this.gl = gl;
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      window.dispatchEvent(new Event('channel-preview-reset'));
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      if (renderer === this) renderer = undefined;
      window.dispatchEvent(new Event('channel-preview-reset'));
    });
    this.operator = this.pass(fragment.replace('#version 300 es', '#version 300 es\n#define OPERATOR_PASS'));
    this.display = this.pass(fragment);
    this.framebuffer = gl.createFramebuffer()!;
    this.scratchImage = this.texture([1, 1], false, new Uint8Array(4));
    this.scratchNumber = this.texture([1, 1], true, new Uint8Array(4));
  }

  private pass(code: string): Pass {
    const gl = this.gl;
    const shader = (type: number, source: string) => {
      const result = gl.createShader(type)!;
      gl.shaderSource(result, source);
      gl.compileShader(result);
      if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(result) || 'WebGL shader failed');
      return result;
    };
    const vert = shader(gl.VERTEX_SHADER, vertex);
    const frag = shader(gl.FRAGMENT_SHADER, code);
    const program = gl.createProgram()!;
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'WebGL link failed');
    gl.useProgram(program);
    for (let n = 0; n < 4; n++) {
      gl.uniform1i(gl.getUniformLocation(program, 'image' + n), n);
      gl.uniform1i(gl.getUniformLocation(program, 'number' + n), n + 4);
    }
    const names = ['channel', 'inverted', 'fill', 'rangeLow', 'rangeHigh', 'operation', 'parameter', 'toggle', 'seamless', 'mask', 'maskBox', 'maskLineAxis', 'aspect', 'transform', 'viewMode', 'storedPremultiplied', 'opaqueOutput', 'displayScale', 'nearest', 'discrete', 'tiled'];
    return { program, uniforms: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)])) };
  }

  private texture(size: Extent, packed: boolean, pixels: Uint8Array | null) {
    const gl = this.gl;
    const result = gl.createTexture();
    if (!result) throw new Error('Unable to allocate preview texture');
    gl.bindTexture(gl.TEXTURE_2D, result);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, packed ? gl.RGBA8UI : gl.RGBA8, ...size, 0,
      packed ? gl.RGBA_INTEGER : gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return result;
  }

  private image(proxy: Proxy) {
    let result = this.textures.get(proxy);
    if (result) this.textures.delete(proxy);
    else result = this.texture(proxy.size, false, proxy.pixels);
    this.textures.set(proxy, result);
    return result;
  }

  render(destination: HTMLCanvasElement, node: Node, nodes: Node[], assets: AssetMap, mode: ViewMode, zoom: number, tiled = false) {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('WebGL context lost. Waiting for recovery.');
    const { order, result, refs, sources, repeat } = previewPlan(node, nodes);
    const extent = extentFor(node, nodes, assets);
    const max = Math.max(...extent);
    const display = Math.min(1024, Math.max(1, Math.round(destination.clientWidth * (window.devicePixelRatio || 1))));
    const resolution = Math.min(1024, max);
    const size = extent.map((v) => Math.max(1, Math.round(v / max * resolution))) as Extent;
    const numberTextures = new Map<string, WebGLTexture>();
    const pool: WebGLTexture[] = [];
    const free: WebGLTexture[] = [];
    const bind = (inputs: PreviewInput[], pass: Pass, nearest: boolean) => {
      const kinds = [5, 5, 5, 5], invert = [0, 0, 0, 0], fill = [0, 0, 0, 0];
      const discrete = [0, 0, 0, 0];
      const low = [0, 0, 0, 0], high = [1, 1, 1, 1];
      gl.useProgram(pass.program);
      for (let n = 0; n < 4; n++) {
        const input = inputs[n];
        const src = input?.source;
        const source = src ? sources.get(src.nodeId) : null;
        let image = this.scratchImage;
        let number = this.scratchNumber;
        gl.activeTexture(gl.TEXTURE0 + n);
        const raster = src && numberTextures.get(sampleKey(src));
        if (raster && (source?.kind !== 'image' || input.grid)) {
          number = raster;
          kinds[n] = 4;
          if (source?.kind === 'posterize') discrete[n] = 1;
        } else if (src && source?.kind === 'image' && src.channel !== 'Value' && !isBundle(src.channel)) {
          const asset = assets[pathKey(source.path)];
          if (!asset?.preview) throw new Error(asset?.error ? 'Source unavailable. Relink it to preview.' : 'Loading source…');
          image = this.image(asset.preview);
          const channel = channels.indexOf(src.channel);
          kinds[n] = channel;
          [low[n], high[n]] = asset.preview.range[channel];
        }
        gl.bindTexture(gl.TEXTURE_2D, image);
        const filter = nearest ? gl.NEAREST : gl.LINEAR;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        const axes = source?.kind === 'image' ? repeat.get(pathKey(source.path)) : undefined;
        const grid = tiled && pass === this.display;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, grid || axes?.[0] ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, grid || axes?.[1] ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.activeTexture(gl.TEXTURE4 + n);
        gl.bindTexture(gl.TEXTURE_2D, number);
        invert[n] = input?.invert ? 1 : 0;
        fill[n] = input?.fill ?? 0;
      }
      const u = pass.uniforms;
      gl.uniform4iv(u.channel, kinds);
      gl.uniform4iv(u.inverted, invert);
      if (pass === this.display) gl.uniform4iv(u.discrete, discrete);
      gl.uniform4fv(u.fill, fill);
      gl.uniform4fv(u.rangeLow, low);
      gl.uniform4fv(u.rangeHigh, high);
    };

    try {
      if (this.canvas.width !== display || this.canvas.height !== display) {
        this.canvas.width = display;
        this.canvas.height = display;
      }
      if (order.length) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
        gl.viewport(0, 0, ...size);
      }
      for (const item of order) {
        let target = free.pop();
        if (!target) {
          target = this.texture(size, true, null);
          pool.push(target);
        }
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Cannot create a WebGL preview buffer');
        bind(item.inputs, this.operator, false);
        const uniforms = this.operator.uniforms;
        gl.uniform1i(uniforms.operation, item.operation);
        gl.uniform1f(uniforms.parameter, item.parameter ?? 0);
        gl.uniform1i(uniforms.toggle, item.toggle ? 1 : 0);
        gl.uniform1i(uniforms.seamless, item.seamless ? 1 : 0);
        if (item.mask) {
          gl.uniform4f(uniforms.mask, ...item.mask);
          gl.uniform1i(uniforms.maskBox, item.maskBox ? 1 : 0);
          gl.uniform1i(uniforms.maskLineAxis, item.maskLineAxis ?? 0);
        }
        if (item.transform) gl.uniform4f(uniforms.transform, ...item.transform);
        const minimum = Math.min(...extent);
        gl.uniform2f(uniforms.aspect, extent[0] / minimum, extent[1] / minimum);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        numberTextures.set(item.key, target);
        for (const input of item.inputs) {
          if (!input.source || (sources.get(input.source.nodeId)?.kind === 'image' && !input.grid)) continue;
          const key = sampleKey(input.source);
          const refsLeft = (refs.get(key) ?? 1) - 1;
          refs.set(key, refsLeft);
          if (!refsLeft) {
            const texture = numberTextures.get(key);
            if (texture) free.push(texture);
            numberTextures.delete(key);
          }
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, display, display);
      const nearest = display * zoom > max * (tiled ? 3 : 1);
      bind(result, this.display, nearest);
      const scalar = node.kind === 'math' || node.kind === 'shape' ||
        (node.kind === 'split' && node.channels.length === 1) ||
        (takesTexture(node) && node.inputs.texture.source && !isBundle(node.inputs.texture.source.channel));
      const displayMode = scalar && mode === 'RGBA' ? 'RGB' : mode;
      gl.uniform1i(this.display.uniforms.viewMode, viewModes.indexOf(displayMode));
      const output = node.kind === 'output' ? node.export : undefined;
      gl.uniform1i(this.display.uniforms.storedPremultiplied, output?.straightAlpha === false ? 1 : 0);
      gl.uniform1i(this.display.uniforms.opaqueOutput, output?.format === 'jpg' ? 1 : 0);
      gl.uniform1i(this.display.uniforms.nearest, nearest ? 1 : 0);
      gl.uniform1i(this.display.uniforms.tiled, tiled ? 1 : 0);
      gl.uniform2f(this.display.uniforms.displayScale, zoom * extent[0] / max, zoom * extent[1] / max);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const context = destination.getContext('2d');
      if (!context) throw new Error('Unable to show WebGL preview');
      if (destination.width !== display || destination.height !== display) {
        destination.width = display;
        destination.height = display;
      }
      context.globalCompositeOperation = 'copy';
      context.drawImage(this.canvas, 0, 0);
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      for (const texture of pool) gl.deleteTexture(texture);
      while (this.textures.size > 16) {
        const oldest = this.textures.keys().next().value as Proxy;
        gl.deleteTexture(this.textures.get(oldest)!);
        this.textures.delete(oldest);
      }
    }
  }
}

let renderer: Renderer | undefined;
export function renderTexture(...args: Parameters<Renderer['render']>) {
  renderer ??= new Renderer();
  renderer.render(...args);
}
