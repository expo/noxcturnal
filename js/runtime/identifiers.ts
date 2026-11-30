import { native } from '../native/binding';
import type { BindingIdentifierOptions } from '../contracts/visitor';

/** IdentifierName grammar, including reserved words and Unicode names. */
export function isIdentifierName(name: string): boolean {
  return native.isIdentifierName(name);
}

/** Binding grammar in the requested JavaScript context (strict module by default). */
export function isBindingIdentifier(name: string, options: BindingIdentifierOptions = {}): boolean {
  return native.isBindingIdentifier(name, options);
}
