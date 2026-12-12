import { createContext } from 'react';
import type { Node as FlowNode } from '@xyflow/react';
import type { CombineNode, ImageNode, MathNode, OneMinusNode, OutputNode, PosterizeNode, ShapeNode, SplitNode, UvNode } from '../state/model';

export type ImageFlow = FlowNode<{ node: ImageNode }, 'image'>;
export type MathFlow = FlowNode<{ node: MathNode }, 'math'>;
export type OutputFlow = FlowNode<{ node: OutputNode }, 'packed-output'>;
export type UvFlow = FlowNode<{ node: UvNode }, 'uv'>;
export type ShapeFlow = FlowNode<{ node: ShapeNode }, 'shape'>;
export type PosterizeFlow = FlowNode<{ node: PosterizeNode }, 'posterize'>;
export type OneMinusFlow = FlowNode<{ node: OneMinusNode }, 'oneMinus'>;
export type SplitFlow = FlowNode<{ node: SplitNode }, 'split'>;
export type CombineFlow = FlowNode<{ node: CombineNode }, 'combine'>;
export type GraphFlowNode = ImageFlow | MathFlow | OutputFlow | UvFlow | ShapeFlow | PosterizeFlow | OneMinusFlow | SplitFlow | CombineFlow;

export const NodeActions = createContext({ relink: (_id: string) => {} });
