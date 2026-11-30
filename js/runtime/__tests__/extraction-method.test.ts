import { expect, test } from 'vitest';
import type { Code } from '../../contracts/visitor';
import { codeFactory } from '../fragments';
import {
  classMethodInstallation,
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

test('class installs actual async method before authored static initialization', async () => {
  const recipe = classMethodInstallation(
    owner(),
    'home=>({async action(n=++defaults){return [this.answer,n,home]}}).action',
    'Reflect',
    context(),
  );
  const result = new Function(
    `let defaults=0;class C {${text(recipe.initialization)}${text(recipe.replacement)}static value=new this().action();answer=42}return {C,defaults:()=>defaults}`,
  )();
  const [answer, argument, home] = await result.C.value;
  expect([answer, argument, result.defaults()]).toEqual([42, 1, 1]);
  expect(home).toBe(result.C.prototype);
  expect(result.C.prototype.action.constructor.name).toBe('AsyncFunction');
  expect(result.C.prototype.action.length).toBe(0);
  expect(Object.getOwnPropertyDescriptor(result.C.prototype, 'action')).toMatchObject({
    writable: true,
    enumerable: false,
    configurable: true,
  });
});

test('class installs generator callable without a forwarding iterator', () => {
  const recipe = classMethodInstallation(
    owner({ static: true }),
    '()=>({*action(n){yield n;return this}}).action',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class C {${text(recipe.initialization)}${text(recipe.replacement)}}`,
  )();
  const iterator = C.action(42);
  expect(Object.getPrototypeOf(iterator)).toBe(C.action.prototype);
  expect(iterator.next()).toEqual({ value: 42, done: false });
  expect(iterator.next()).toEqual({ value: C, done: true });
});

test('accessor installation preserves the opposite descriptor slot', () => {
  const recipe = classMethodInstallation(
    owner({ methodKind: 'get' }),
    '()=>Object.getOwnPropertyDescriptor({get action(){return this.value}},"action").get',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class C {${text(recipe.initialization)}${text(recipe.replacement)}set action(value){this.value=value}}`,
  )();
  const instance = new C();
  instance.action = 42;
  expect(instance.action).toBe(42);
  const descriptor = Object.getOwnPropertyDescriptor(C.prototype, 'action')!;
  expect(descriptor.get!.name).toBe('get action');
  expect(descriptor.set).toBeTypeOf('function');
});

test('overridden method slot does not install an earlier method', () => {
  const recipe = classMethodInstallation(
    owner({ activeSlot: false }),
    '()=>{throw 1}',
    'Reflect',
    context(),
  );
  expect(text(recipe.initialization)).toBe('');
  const C = new Function(`return class C {${text(recipe.replacement)}action(){return 42}}`)();
  expect(new C().action()).toBe(42);
});

test('explicit home capability preserves super lookup with the invocation receiver', () => {
  const recipe = classMethodInstallation(
    owner(),
    'home=>({action(n){return Reflect.apply(Reflect.get(Object.getPrototypeOf(home),"action",this),this,[n])+1}}).action',
    'Reflect',
    context(),
  );
  const C = new Function(
    `class Base {action(n){return this.value+n}}return class C extends Base {${text(recipe.initialization)}${text(recipe.replacement)}}`,
  )();
  const method = C.prototype.action;
  expect(method.call({ value: 40 }, 1)).toBe(42);
  Object.setPrototypeOf(C.prototype, {
    action(this: { value: number }, n: number) {
      return this.value * n;
    },
  });
  expect(method.call({ value: 3 }, 4)).toBe(13);
});

test('private method reads preserve callable identity, brand, readonly writes and early fields', async () => {
  const recipe = classMethodInstallation(
    owner({ private: true, name: '#action', classReference: 'C' }),
    '()=>({async ["#action"](n){return this.value+n}})["#action"]',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class C {${text(recipe.initialization)}${text(recipe.replacement)}value=40;early=this.#action;read(){return this.#action}has(o){return #action in o}write(){this.#action=1}}`,
  )();
  const instance = new C();
  expect(instance.early).toBe(instance.read());
  expect(instance.read()).toBe(new C().read());
  expect(instance.read().name).toBe('#action');
  expect(instance.read().constructor.name).toBe('AsyncFunction');
  expect(await instance.early(2)).toBe(42);
  expect(instance.has(instance)).toBe(true);
  expect(instance.has({})).toBe(false);
  expect(() => instance.write()).toThrow(TypeError);
});

test('private static generator exists before authored static fields and keeps its prototype', () => {
  const recipe = classMethodInstallation(
    owner({ private: true, static: true, name: '#action', classReference: 'C' }),
    '()=>({*["#action"](n){yield n;return this}})["#action"]',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class C {${text(recipe.initialization)}${text(recipe.replacement)}static early=this.#action;static read(){return this.#action}}`,
  )();
  expect(C.early).toBe(C.read());
  const iterator = C.early(42);
  expect(Object.getPrototypeOf(iterator)).toBe(C.early.prototype);
  expect(iterator.next()).toEqual({ value: 42, done: false });
  expect(iterator.next()).toEqual({ value: C, done: true });
});

test('private accessor forwarders preserve own arguments and evaluate setter defaults once', () => {
  const shared = context();
  const getter = classMethodInstallation(
    owner({ private: true, name: '#value', methodKind: 'get', classReference: 'C' }),
    '()=>({["get #value"](){return [this.value,arguments.length]}})["get #value"]',
    'Reflect',
    shared,
  );
  const setter = classMethodInstallation(
    owner({ private: true, name: '#value', methodKind: 'set', classReference: 'C' }),
    '()=>({["set #value"](value=++defaults){this.value=[value,arguments.length]}})["set #value"]',
    'Reflect',
    shared,
  );
  const C = new Function(
    `let defaults=0;return class C {${text(getter.initialization)}${text(setter.initialization)}${text(getter.replacement)}${text(setter.replacement)}set(value){this.#value=value}read(){return this.#value}defaults(){return defaults}}`,
  )();
  const instance = new C();
  instance.set(undefined);
  expect(instance.read()).toEqual([[1, 1], 0]);
  expect(instance.defaults()).toBe(1);
});

test('private class self-reference survives reassignment of the external class binding', () => {
  const recipe = classMethodInstallation(
    owner({ private: true, name: '#action', classReference: 'C' }),
    '()=>({["#action"](){return 42}})["#action"]',
    'Reflect',
    context(),
  );
  const instance = new Function(
    `let C=class C {${text(recipe.initialization)}${text(recipe.replacement)}read(){return this.#action}};const value=new C();C=null;return value`,
  )();
  expect(instance.read()()).toBe(42);
});

test('private owners require identity-safe class references and native private UID allocation', () => {
  expect(() =>
    classMethodInstallation(
      owner({ private: true, name: '#action' }),
      'factory',
      'Reflect',
      context(),
    ),
  ).toThrow(/class-internal binding/);
  expect(() =>
    classMethodInstallation(
      owner({ private: true, name: '#action', classReference: 'C' }),
      'factory',
      'Reflect',
      { ...context(), generatePrivateUid: undefined },
    ),
  ).toThrow(/native private-name allocation/);
});

test('anonymous private owner injects a self binding and restores inferred name before static fields', () => {
  const recipe = classMethodInstallation(
    owner({
      private: true,
      name: '#action',
      classId: 10,
      classNameInsertion: 5,
      inferredClassName: 'Original',
    }),
    '()=>({["#action"](){return 42}})["#action"]',
    'Reflect',
    context(),
  );
  expect(recipe.headerInsertion?.start).toBe(5);
  const C = new Function(
    `const Original=class${text(recipe.headerInsertion!.code)} {${text(recipe.initialization)}${text(recipe.replacement)}static observedName=this.name;read(){return this.#action}};return Original`,
  )();
  expect(C.name).toBe('Original');
  expect(C.observedName).toBe('Original');
  expect(new C().read()()).toBe(42);
  expect(Object.getOwnPropertyDescriptor(C, 'name')).toEqual({
    value: 'Original',
    writable: false,
    enumerable: false,
    configurable: true,
  });
});

test('multiple anonymous private extractions share one class-identity binding and header edit', () => {
  const shared = context();
  const common = { private: true, classId: 10, classNameInsertion: 5, inferredClassName: '' };
  const first = classMethodInstallation(
    owner({ ...common, name: '#first' }),
    '()=>({["#first"](){return 20}})["#first"]',
    'Reflect',
    shared,
  );
  const second = classMethodInstallation(
    owner({ ...common, name: '#second' }),
    '()=>({["#second"](){return 22}})["#second"]',
    'Reflect',
    shared,
  );
  expect(first.headerInsertion).toBeDefined();
  expect(second.headerInsertion).toBeUndefined();
  const C = new Function(
    `return class${text(first.headerInsertion!.code)} {${text(first.initialization)}${text(second.initialization)}${text(first.replacement)}${text(second.replacement)}read(){return this.#first()+this.#second()}}`,
  )();
  expect(C.name).toBe('');
  expect(new C().read()).toBe(42);
});

test('anonymous class name restoration uses the final deferred inferred name', () => {
  const recipe = classMethodInstallation(
    owner({
      private: true,
      name: '#action',
      classId: 10,
      classNameInsertion: 5,
      inferredClassName: 'Before',
      inferredClassNameReference: '"After"',
    }),
    '()=>({["#action"](){return 42}})["#action"]',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class${text(recipe.headerInsertion!.code)} {${text(recipe.initialization)}${text(recipe.replacement)}}`,
  )();
  expect(C.name).toBe('After');
});

test('dynamic inferred class names require the already evaluated owner name', () => {
  const dynamic = owner({
    private: true,
    name: '#action',
    classId: 10,
    classNameInsertion: 5,
    inferredClassNameDynamic: true,
  });
  expect(() => classMethodInstallation(dynamic, 'factory', 'Reflect', context())).toThrow(
    /already evaluated inferred property name/,
  );
  const recipe = classMethodInstallation(
    { ...dynamic, inferredClassNameReference: '"[runtime symbol]"' },
    '()=>({["#action"](){}})["#action"]',
    'Reflect',
    context(),
  );
  const C = new Function(
    `return class${text(recipe.headerInsertion!.code)} {${text(recipe.initialization)}${text(recipe.replacement)}}`,
  )();
  expect(C.name).toBe('[runtime symbol]');
});

test.each([
  'static name(){return 42}',
  'static ["name"](){return 42}',
  'static get [nameKey](){reads++;return 42}',
])('anonymous name restoration preserves authored descriptor: %s', member => {
  const recipe = classMethodInstallation(
    owner({
      private: true,
      name: '#action',
      classId: 10,
      classNameInsertion: 5,
      inferredClassName: 'Original',
    }),
    '()=>({["#action"](){return 42}})["#action"]',
    'Reflect',
    context(),
  );
  const value = new Function(
    `let reads=0;const nameKey='name';const C=class${text(recipe.headerInsertion!.code)} {${text(recipe.initialization)}${member}${text(recipe.replacement)}read(){return this.#action}};return {C,reads:()=>reads}`,
  )();
  expect(value.reads()).toBe(0);
  const descriptor = Object.getOwnPropertyDescriptor(value.C, 'name')!;
  expect(descriptor.value ? descriptor.value() : descriptor.get!()).toBe(42);
  expect(new value.C().read()()).toBe(42);
});

test('dynamic and decorated owners fail before generating a placeholder', () => {
  for (const changes of [{ dynamic: true }, { decorated: true }])
    expect(() =>
      classMethodInstallation(owner(changes), 'factory', 'Reflect', context()),
    ).toThrow();
});
