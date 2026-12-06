import { createContext } from 'react';
import type { Node as FlowNode } from '@xyflow/react';
import type { ImageNode, MathNode, OneMinusNode, OutputNode, PosterizeNode, ShapeNode, UvNode } from '../state/model';

export type ImageFlow = FlowNode<{ node: ImageNode }, 'image'>;
export type MathFlow = FlowNode<{ node: MathNode }, 'math'>;
export type OutputFlow = FlowNode<{ node: OutputNode }, 'packed-output'>;
export type UvFlow = FlowNode<{ node: UvNode }, 'uv'>;
export type ShapeFlow = FlowNode<{ node: ShapeNode }, 'shape'>;
export type PosterizeFlow = FlowNode<{ node: PosterizeNode }, 'posterize'>;
export type OneMinusFlow = FlowNode<{ node: OneMinusNode }, 'oneMinus'>;
export type GraphFlowNode = ImageFlow | MathFlow | OutputFlow | UvFlow | ShapeFlow | PosterizeFlow | OneMinusFlow;

export const NodeActions = createContext({ relink: (_id: string) => {} });
