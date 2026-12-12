import { operations, uvOperations } from './model';

export const nodeCatalog = {
  image: { label: 'Image from file…', tone: 'image', key: 'KeyZ' },
  output: { label: 'Output', tone: 'output', key: 'KeyW' },
  split: { label: 'Split Channels', tone: 'channels', key: 'KeyB', keywords: 'break separate extract unpack rgba mask' },
  combine: { label: 'Combine Channels', tone: 'channels', key: 'KeyV', keywords: 'pack join merge compose append rgba' },
  radial: { label: uvOperations.radial, tone: 'radial', key: 'KeyC' },
  transform: { label: uvOperations.transform, tone: 'transform', key: 'KeyT' },
  shape: { label: 'Shapes', tone: 'mask', key: 'KeyQ', keywords: 'circle mask square line triangle diamond pentagon hexagon octagon polygon' },
  posterize: { label: 'Posterize', tone: 'posterize', key: 'KeyS' },
  add: { label: operations.add.title, tone: 'math', key: 'KeyA' },
  power: { label: operations.power.title, tone: 'math', key: 'KeyE' },
  multiply: { label: operations.multiply.title, tone: 'math', key: 'KeyG' },
  lerp: { label: operations.lerp.title, tone: 'math', key: 'KeyX' },
  subtract: { label: operations.subtract.title, tone: 'math', key: 'KeyR' },
  divide: { label: operations.divide.title, tone: 'math', key: 'KeyD' },
  oneMinus: { label: 'One Minus', tone: 'math', key: 'KeyO', keywords: 'oneminus one-minus invert inverse negative color complement 1-x' },
} as const;

export type NodeAction = keyof typeof nodeCatalog;
export const nodeChoices = (Object.keys(nodeCatalog) as NodeAction[]).map((id) => ({ id, ...nodeCatalog[id] }));
