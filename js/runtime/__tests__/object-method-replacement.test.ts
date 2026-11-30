import { expect, test } from 'vitest';
import type { Code } from '../../contracts/visitor';
import { codeFactory } from '../fragments';
import {
  objectMethodReplacement,
  type AnonymousExtractionClass,
  type ExtractionMethodOwner,
} from '../extraction-method';

function text(code: Code): string {
  if (typeof code === 'string') return code;
  if ('code' in code) return code.code;
  if (code.kind === 'composite') return code.parts.map(text).join('');
  throw new Error('unexpected provenance in generated-only recipe');
}

function context() {
  let next = 0;
  const anonymous = new Map<number, AnonymousExtractionClass>();
  return {
    code: codeFactory,
    generateUid: (name: string) => `_${name}${next++}`,
    generatePrivateUid: (name: string) => `_${name}${next++}`,
    anonymousClass(owner: ExtractionMethodOwner): AnonymousExtractionClass {
      if (owner.classId == null || owner.classNameInsertion == null)
        throw new Error('missing Class identity');
      const existing = anonymous.get(owner.classId);
      if (existing) return { reference: existing.reference };
      const generatedName = `_anonymousClass${next++}`;
      const reference = codeFactory.identifier(generatedName);
      const resolved = {
        reference,
        generatedName,
        headerInsertion: {
          start: owner.classNameInsertion,
          code: codeFactory.template` ${reference}`,
        },
      };
      anonymous.set(owner.classId, resolved);
      return resolved;
    },
    fail: (message: string): never => {
      throw new Error(message);
    },
    instantiate: (factory: Code, home?: Code) =>
      codeFactory.template`(${factory})(${home ?? 'undefined'})`,
  };
}

function owner(changes: Partial<ExtractionMethodOwner> = {}): ExtractionMethodOwner {
  return {
    kind: 'class',
    name: 'action',
    methodKind: 'method',
    static: false,
    private: false,
    dynamic: false,
    decorated: false,
    activeSlot: true,
    classInsertion: 1,
    ...changes,
  };
}

test('object replacement keeps __proto__ as an own method value', () => {
  const replacement = objectMethodReplacement(
    owner({ kind: 'object', name: '__proto__' }),
    '()=>({["__proto__"](){return this.answer}})["__proto__"]',
    context(),
  );
  const object = new Function(`return {answer:42,${text(replacement)}}`)();
  expect(Object.getPrototypeOf(object)).toBe(Object.prototype);
  expect(Object.hasOwn(object, '__proto__')).toBe(true);
  expect(object.__proto__()).toBe(42);
  expect(object.__proto__.name).toBe('__proto__');
  expect(() => new object.__proto__()).toThrow(TypeError);
});
