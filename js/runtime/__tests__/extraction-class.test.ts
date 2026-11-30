import { expect, test } from 'vitest';
import type { Code } from '../../contracts/visitor';
import { codeFactory } from '../fragments';
import {
  createClassMethodKeyLog,
  loggedClassMethodInstallation,
  type ClassMethodKeyDefinition,
} from '../extraction-class';

function text(code: Code): string {
  if (typeof code === 'string') return code;
  if ('code' in code) return code.code;
  if (code.kind === 'composite') return code.parts.map(text).join('');
  throw new Error('unexpected provenance in generated recipe');
}
function context() {
  let uid = 0;
  return {
    code: codeFactory,
    generateUid: (name: string) => `_${name}${uid++}`,
    fail: (message: string): never => {
      throw new Error(message);
    },
  };
}
function method(
  id: number,
  changes: Partial<ClassMethodKeyDefinition> = {},
): ClassMethodKeyDefinition {
  return { id, kind: 'method', computed: true, private: false, static: false, ...changes };
}

test('computed keys coerce once and retain symbol identity and evaluation order', () => {
  const methods = [method(1), method(2)];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const value = new Function(
    `${text(log.declaration)}const order=[];const symbol=Symbol('action');const key={[Symbol.toPrimitive](){order.push('coerce');return symbol}};class C{[${text(log.key(methods[0]!, '(order.push("first"),key)'))}](){return 1}[${text(log.key(methods[1]!, '(order.push("second"),symbol)'))}](){return 2}static {this.owners=[${text(log.owner(1))},${text(log.owner(2))}]}}return {C,symbol,order}`,
  )();
  expect(value.order).toEqual(['first', 'coerce', 'second']);
  expect(value.C.owners).toEqual([
    { key: value.symbol, active: false },
    { key: value.symbol, active: true },
  ]);
  expect(new value.C()[value.symbol]()).toBe(2);
});

test('runtime ownership resets accessor groups across a data method and separates static slots', () => {
  const methods = [
    method(1, { kind: 'get' }),
    method(2, { kind: 'set' }),
    method(3),
    method(4, { kind: 'get' }),
    method(5, { kind: 'set' }),
    method(6, { static: true, computed: false, name: 'x' }),
  ];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const key = (index: number) => text(log.key(methods[index]!, '"x"'));
  const C = new Function(
    `const undefined=1;${text(log.declaration)}return class {get [${key(0)}](){return 1}set [${key(1)}](v){}[${key(2)}](){}get [${key(3)}](){return 42}set [${key(4)}](v){this.value=v}static ${key(5)}(){}static {this.owners=[${methods.map(m => text(log.owner(m.id))).join(',')}]}}`,
  )();
  expect(C.owners.map((item: { active: boolean }) => item.active)).toEqual([
    false,
    false,
    false,
    true,
    true,
    true,
  ]);
  const instance = new C();
  instance.x = 20;
  expect([instance.x, instance.value]).toEqual([42, 20]);
});

test('repeated class evaluations reset their log and leave interleaved field keys in place', () => {
  const methods = [method(1), method(2)];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const value = new Function(
    `${text(log.declaration)}const order=[];const results=[];for(let run=0;run<2;run++){class C{[${text(log.key(methods[0]!, '(order.push("method1"),"x")'))}](){}[(order.push("field"),"field")]=1;[${text(log.key(methods[1]!, '(order.push("method2"),run?"y":"x")'))}](){}static {results.push([${text(log.owner(1))},${text(log.owner(2))}])}}}return {order,results}`,
  )();
  expect(value.order).toEqual(['method1', 'field', 'method2', 'method1', 'field', 'method2']);
  expect(value.results).toEqual([
    [
      { key: 'x', active: false },
      { key: 'x', active: true },
    ],
    [
      { key: 'x', active: true },
      { key: 'y', active: true },
    ],
  ]);
});

test('await and yield remain at the original computed-key evaluation site', async () => {
  const methods = [method(1)];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const asyncResult = await new Function(
    `return (async()=>{${text(log.declaration)}return class {[${text(log.key(methods[0]!, 'await Promise.resolve("x")'))}](){return 42}static {this.owner=${text(log.owner(1))}}}})()`,
  )();
  expect(asyncResult.owner).toEqual({ key: 'x', active: true });
  const iterator = new Function(
    `return (function*(){${text(log.declaration)}return class {[${text(log.key(methods[0]!, 'yield "key"'))}](){return 42}static {this.owner=${text(log.owner(1))}}}})()`,
  )();
  expect(iterator.next()).toEqual({ value: 'key', done: false });
  const C = iterator.next('x').value;
  expect(C.owner).toEqual({ key: 'x', active: true });
  expect(new C().x()).toBe(42);
});

test('private and foreign definition IDs are rejected', () => {
  const methods = [method(1), method(2, { private: true })];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  expect(() => log.owner(2)).toThrow(/public method identity/);
  expect(() => log.key({ ...methods[0]! }, '"x"')).toThrow(/native method definition/);
});

test('actual constructors are excluded while computed constructor-named methods stay ordinary', () => {
  const methods = [
    method(0, { kind: 'constructor', computed: false, name: 'constructor' }),
    method(1, { computed: false, name: 'constructor' }),
  ];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  expect(() => log.key(methods[0]!, 'constructor')).toThrow(/native method definition/);
  expect(() => log.owner(0)).toThrow(/public method identity/);
  const C = new Function(
    `${text(log.declaration)}return class C {constructor(value){this.value=value}${text(log.key(methods[1]!, 'constructor'))}(){return this.value}static {this.owner=${text(log.owner(1))}}}`,
  )();
  expect(new C(42).constructor()).toBe(42);
  expect(C.owner).toEqual({ key: 'constructor', active: true });
});

test('runtime installer skips overwritten definitions and preserves actual symbol function names', () => {
  const methods = [method(1), method(2)];
  const shared = context();
  const log = createClassMethodKeyLog(methods, 'Reflect', shared);
  const installContext = {
    ...shared,
    instantiate: (factory: Code, home: Code, name: Code) =>
      codeFactory.template`(${factory})(${home},${name})`,
  };
  const factory =
    '((home,name)=>{installed++;return ({[name](n){return [this.value+n,home]}})[name]})';
  const installations = methods
    .map(m =>
      text(loggedClassMethodInstallation(m, log.owner(m.id), factory, 'Reflect', installContext)),
    )
    .join('');
  const value = new Function(
    `${text(log.declaration)}let installed=0;const symbol=Symbol('action');class C {${installations}[${text(log.key(methods[0]!, 'symbol'))}](n){}[${text(log.key(methods[1]!, 'symbol'))}](n){}}return {C,symbol,installed}`,
  )();
  expect(value.installed).toBe(1);
  expect(value.C.prototype[value.symbol].name).toBe('[action]');
  expect(value.C.prototype[value.symbol].length).toBe(1);
  expect(value.C.prototype[value.symbol].call({ value: 40 }, 2)).toEqual([42, value.C.prototype]);
  expect(Object.getOwnPropertyDescriptor(value.C.prototype, value.symbol)).toMatchObject({
    writable: true,
    enumerable: false,
    configurable: true,
  });
});

test('slot tables keep prototype-looking strings and symbols separate without Object or Map globals', () => {
  const methods = [method(0), method(1), method(2), method(3, { static: true }), method(4)];
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const keys = ['"__proto__"', '"constructor"', 'symbol', '"__proto__"', '"__proto__"'];
  const C = new Function(
    `const Object=null,Map=null,symbol=Symbol("__proto__");${text(log.declaration)}return class {${methods.map((m, index) => `${m.static ? 'static ' : ''}[${text(log.key(m, keys[index]!))}](){}`).join('')}static {this.owners=[${methods.map(m => text(log.owner(m.id))).join(',')}]}}`,
  )();
  expect(C.owners.map((item: { active: boolean }) => item.active)).toEqual([
    false,
    true,
    true,
    true,
    true,
  ]);
  expect(C.owners[0].key).toBe('__proto__');
  expect(typeof C.owners[2].key).toBe('symbol');
  expect(Object.getPrototypeOf(C.prototype)).toBe(Object.prototype);
});

test('bulk slot ownership uses constant-size lookups and coerces each computed key once', () => {
  const count = 1000;
  const methods = Array.from({ length: count }, (_, index) => method(index));
  const log = createClassMethodKeyLog(methods, 'Reflect', context());
  const lookups = methods.map(m => text(log.owner(m.id))).join(',');
  expect(lookups.length).toBeLessThan(count * 50);
  const result = new Function(
    `${text(log.declaration)}let conversions=0;const key={[Symbol.toPrimitive](){conversions++;return "x"}};class C{${methods.map(m => `[${text(log.key(m, 'key'))}](){}`).join('')}static {this.owners=[${lookups}]}}return [conversions,C.owners.filter(owner=>owner.active).length,C.owners[${count - 1}].active]`,
  )();
  expect(result).toEqual([count, 1, true]);
});
