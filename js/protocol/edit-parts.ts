import type { EditContentPart } from '../types';
export interface DeferredStructuredPart {
  readonly kind: 'structured-source';
  readonly parts: readonly RuntimeContentPart[];
  readonly text: string;
}
export type RuntimeContentPart = EditContentPart | DeferredStructuredPart;
