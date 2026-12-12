export const channels = ['R', 'G', 'B', 'A'] as const;
export const outputPorts = ['r', 'g', 'b', 'a'] as const;
export type Channel = typeof channels[number];
export type OutputPort = typeof outputPorts[number];
export type MathPort = 'a' | 'b' | 'alpha';
export type Port = OutputPort | MathPort | 'texture';
export type TargetPort = Port | 'rgba';
export type Socket = Channel | 'Value';
export type SourceSocket = Socket | 'RGB' | 'RGBA';
export const isBundle = (socket: SourceSocket | undefined): socket is 'RGB' | 'RGBA' => socket === 'RGB' || socket === 'RGBA';
export type ViewMode = 'RGBA' | 'RGB' | Channel;
export type Position = { x: number; y: number };
export type Viewport = Position & { zoom: number };

export interface Info {
  width: number;
  height: number;
  bitDepth: 8 | 16 | 32;
  layout: 'GRAY' | 'GRAYA' | 'RGB' | 'RGBA';
  format: string;
}

export interface ImageNode {
  id: string;
  kind: 'image';
  path: string;
  position: Position;
  info: Info;
  missing?: boolean;
}

export interface Input {
  source: { nodeId: string; channel: SourceSocket } | null;
  fill: number;
  invert: boolean;
}

export const operations = {
  add: { title: 'Add', b: 0, shader: 0 },
  power: { title: 'Power', b: 2, shader: 1 },
  multiply: { title: 'Multiply', b: 1, shader: 2 },
  lerp: { title: 'Lerp', b: 1, shader: 3 },
  subtract: { title: 'Subtract', b: 0, shader: 4 },
  divide: { title: 'Divide', b: 1, shader: 5 },
} as const;
export type MathOp = keyof typeof operations;
export const mathFill = (op: MathOp, port: Port) => port === 'b' ? operations[op].b : port === 'alpha' ? 0.5 : 0;
export const outputFill = (port: OutputPort) => port === 'a' ? 1 : 0;

export interface MathNode {
  id: string;
  kind: 'math';
  op: MathOp;
  position: Position;
  inputs: { a: Input; b: Input; alpha?: Input };
}

export const uvOperations = { radial: 'Radial Coordinates', transform: 'Transform' } as const;
export type UvOp = keyof typeof uvOperations;
export interface TransformSettings {
  op: 'transform';
  percent: number;
  rotation: number;
  offsetX: number;
  offsetY: number;
  clamp: boolean;
  seamless: boolean;
}

export const defaultTransform: TransformSettings = {
  op: 'transform', percent: 100, rotation: 0, offsetX: 0, offsetY: 0, clamp: false, seamless: true,
};

export interface RadialSettings { op: 'radial'; vertical: boolean; twist: number; }
export const defaultRadial: RadialSettings = { op: 'radial', vertical: false, twist: 100 };
export const radialTwistMax = 300;
export type UvSettings = RadialSettings | TransformSettings;
export type UvEdit = (Pick<RadialSettings, 'op'> & Partial<RadialSettings>) |
  (Pick<TransformSettings, 'op'> & Partial<TransformSettings>);

export interface UvNode {
  id: string;
  kind: 'uv';
  position: Position;
  settings: UvSettings;
  inputs: { texture: Input };
}

export const posterizeLevels = { min: 2, max: 64, initial: 6 } as const;

export interface PosterizeNode {
  id: string;
  kind: 'posterize';
  position: Position;
  inputs: { texture: Input };
  levels: number;
}

export interface OneMinusNode {
  id: string;
  kind: 'oneMinus';
  position: Position;
  inputs: { texture: Input };
  invertAlpha: boolean;
}

export interface SplitNode {
  id: string;
  kind: 'split';
  position: Position;
  inputs: { texture: Input };
  channels: Channel[];
}

export interface CombineNode {
  id: string;
  kind: 'combine';
  position: Position;
  inputs: Record<OutputPort, Input>;
  channels: Channel[];
}

export const shapeForms = { circle: 'Circle', square: 'Square', line: 'Line' } as const;
export type ShapeForm = keyof typeof shapeForms;

export interface ShapeSettings {
  form: ShapeForm;
  size: number;
  sizeX: number;
  sizeY: number;
  softness: number;
  invert: boolean;
  corners: number;
  vertical: boolean;
  thickness: number;
}

export const defaultShape: ShapeSettings = {
  form: 'circle', size: 75, sizeX: 100, sizeY: 100, softness: 0, invert: false,
  corners: 0, vertical: false, thickness: 10,
};
export const shapeAxisMax = 200;
export const polygonCorners = { min: 3, max: 64 } as const;

export interface ShapeNode extends ShapeSettings {
  id: string;
  kind: 'shape';
  position: Position;
}

export const formatOptions = {
  png: { label: 'PNG', depths: [8, 16] },
  tga: { label: 'TGA', depths: [8] },
  tif: { label: 'TIFF', depths: [8, 16] },
  jpg: { label: 'JPEG', depths: [8] },
  exr: { label: 'EXR', depths: [16, 32] },
} as const;
export type Format = keyof typeof formatOptions;

export interface ExportSettings {
  format: Format;
  size: 'source' | 256 | 512 | 1024 | 2048 | 4096;
  bitDepth: 8 | 16 | 32;
  jpgQuality: 80 | 90 | 95;
  straightAlpha: boolean;
  saveDir: string;
  alsoCopy: boolean;
  copyDir: string;
}

export interface OutputNode {
  id: string;
  kind: 'output';
  name: string;
  position: Position;
  inputs: Record<OutputPort, Input>;
  export: ExportSettings;
}

export type InputNode = MathNode | OutputNode | UvNode | PosterizeNode | OneMinusNode | SplitNode | CombineNode;
export type Node = ImageNode | ShapeNode | InputNode;
export interface Graph { nodes: Node[]; library: string[] }
export interface Project {
  version: 1;
  nodes: Exclude<Node, OutputNode>[];
  outputs: OutputNode[];
  view: Viewport;
  library?: string[];
}
export type Extent = [number, number];
export interface Asset {
  info?: Info;
  preview?: { size: Extent; pixels: Uint8Array; range: [number, number][] };
  thumbnail?: { size: Extent; pixels: Uint8Array };
  error?: string;
  flash?: boolean;
}

export const defaultViewport: Viewport = { x: 0, y: 0, zoom: 1 };
export const pathKey = (path: string) => path.replaceAll('\\', '/').toLowerCase();
export const basename = (path: string) => path.replaceAll('\\', '/').split('/').at(-1) ?? '';
export const stem = (path: string) => basename(path).replace(/\.[^.]+$/, '');
export const directory = (path: string) => path.replaceAll('\\', '/').replace(/[^/]+$/, '');
export const join = (dir: string, file: string) => dir.replaceAll('\\', '/').replace(/\/+$/, '') + '/' + file;
export const freshInput = (fill: number): Input => ({ source: null, fill, invert: false });
export const channelInputs = () => ({
  r: freshInput(0), g: freshInput(0), b: freshInput(0), a: freshInput(1),
});
export const edgeKey = (id: string, port: Port) => JSON.stringify([id, port]);
export const channelPort = (channel: Channel) => outputPorts[channels.indexOf(channel)];
export function nodeTitle(node: Node) {
  switch (node.kind) {
    case 'image': return basename(node.path);
    case 'math': return operations[node.op].title;
    case 'uv': return uvOperations[node.settings.op];
    case 'posterize': return 'Posterize';
    case 'oneMinus': return 'One Minus';
    case 'split': return 'Split Channels';
    case 'combine': return 'Combine Channels';
    case 'shape': return 'Shapes';
    case 'output': return node.name || 'Output';
  }
}

export function hasInputs(node: Node): node is InputNode {
  return node.kind !== 'image' && node.kind !== 'shape';
}

export function takesTexture(node: Node): node is UvNode | PosterizeNode | OneMinusNode | SplitNode {
  return node.kind === 'uv' || node.kind === 'posterize' || node.kind === 'oneMinus' || node.kind === 'split';
}

export function channelPorts(node: OutputNode | CombineNode): readonly OutputPort[] {
  if (node.kind === 'output') return outputPorts;
  return outputPorts.filter((_, index) => node.channels.includes(channels[index]));
}

export function inputPorts(node: InputNode): readonly Port[] {
  if (node.kind === 'output' || node.kind === 'combine') return channelPorts(node);
  if (takesTexture(node)) return ['texture'];
  return node.op === 'lerp' ? ['a', 'b', 'alpha'] : ['a', 'b'];
}

export function portInput(node: InputNode, port: Port): Input {
  return (node.inputs as Partial<Record<Port, Input>>)[port]!;
}

export function sourceLabel(nodes: Node[], source: NonNullable<Input['source']>): string {
  const node = nodes.find((candidate) => candidate.id === source.nodeId);
  if (!node) return 'Missing source';
  if (takesTexture(node) || node.kind === 'combine') return nodeTitle(node) + ' · ' + source.channel;
  if (node.kind !== 'image') return nodeTitle(node);
  const name = stem(node.path);
  return (name.startsWith('T_') ? name.split('_').at(-1) : name) + ' · ' + source.channel;
}

export function upstream(nodes: Node[], inputs: Pick<Input, 'source'>[]): ImageNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const stack = inputs.map((input) => input.source).reverse();
  const visited = new Set<string>();
  const images: ImageNode[] = [];
  while (stack.length) {
    const source = stack.pop();
    if (!source) continue;
    const node = byId.get(source.nodeId);
    if (!node) continue;
    const channel = source.channel;
    const key = JSON.stringify([node.id, node.kind === 'image' ? null : channel]);
    if (visited.has(key)) continue;
    visited.add(key);
    if (node.kind === 'image') images.push(node);
    if (!hasInputs(node)) continue;
    if (!isBundle(channel) && channel !== 'Value') {
      if (node.kind === 'combine') {
        stack.push(node.inputs[channelPort(channel)].source);
        continue;
      }
      if (takesTexture(node)) {
        const texture = node.inputs.texture.source;
        if (texture && isBundle(texture.channel)) {
          stack.push({ nodeId: texture.nodeId, channel });
          continue;
        }
      }
    }
    stack.push(...inputPorts(node).map((port) => portInput(node, port).source).reverse());
  }
  return images;
}

export function extentFor(node: Node, nodes: Node[], assets: Record<string, Asset>, useSource = false): Extent {
  if (node.kind === 'image') {
    const { width, height } = assets[pathKey(node.path)]?.info ?? node.info;
    return [width, height];
  }
  if (node.kind === 'shape') return [1024, 1024];
  if (node.kind === 'output' && !useSource && node.export.size !== 'source') return [node.export.size, node.export.size];
  const inputs = node.kind === 'split'
    ? node.channels.map((channel) => ({ source: { nodeId: node.id, channel } }))
    : inputPorts(node).map((port) => portInput(node, port));
  const sizes = upstream(nodes, inputs).map((image) => extentFor(image, nodes, assets));
  sizes.sort(([aw, ah], [bw, bh]) => bw * bh - aw * ah || bw - aw || bh - ah);
  return sizes[0] ?? [1024, 1024];
}

export const formatExtent = ([width, height]: Extent) => width === height ? width + '²' : width + '×' + height;

export function warnsJpeg(output: OutputNode) {
  const { a } = output.inputs;
  return output.export.format === 'jpg' && (a.source !== null || (a.invert ? 1 - a.fill : a.fill) !== 1);
}

export function editFormat(settings: ExportSettings, format: Format): ExportSettings {
  const depths: readonly ExportSettings['bitDepth'][] = formatOptions[format].depths;
  return { ...settings, format, bitDepth: depths.includes(settings.bitDepth) ? settings.bitDepth : depths[0] };
}

export function projectFrom(graph: Graph, view: Viewport): Project {
  return {
    version: 1, nodes: graph.nodes.filter((node) => node.kind !== 'output'),
    outputs: graph.nodes.filter((node) => node.kind === 'output'), view, library: graph.library,
  };
}

export function outputPaths(output: OutputNode) {
  const file = output.name + '.' + output.export.format;
  const { saveDir, alsoCopy, copyDir } = output.export;
  return [saveDir, ...(alsoCopy ? [copyDir] : [])].filter(Boolean).map((dir) => join(dir, file));
}
