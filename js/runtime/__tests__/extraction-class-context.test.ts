import { expect, test } from 'vitest';
import type { Code } from '../../contracts/visitor';
import { codeFactory } from '../fragments';
import {
  createClassContextualKey,
  createClassFieldContextualKey,
} from '../extraction-class-context';

function text(code: Code): string {
  if (typeof code === 'string') return code;
  if ('code' in code) return code.code;
  if (code.kind === 'composite') return code.parts.map(text).join('');
  throw new Error('unexpected provenance in generated recipe');
}
function context() {
  let uid = 0;
  return { code: codeFactory, generateUid: (name: string) => `_${name}${uid++}` };
}

test('contextual object keys coerce once before anonymous class evaluation and static initialization', () => {
  const recipe = createClassContextualKey('key', 'Reflect', context());
  const value = new Function(
    `${text(recipe.declaration)}const order=[];const key={[Symbol.toPrimitive](){order.push('key');return 'action'}};const owner={[${text(recipe.key)}]:class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=(order.push('class'),this.name)}};return {owner,order}`,
  )();
  expect(value.order).toEqual(['key', 'class']);
  expect(value.owner.action.name).toBe('action');
  expect(value.owner.action.seen).toBe('action');
});

test.each(['Symbol()', 'Symbol("")', 'Symbol("action")', '"__proto__"', '42', '1n'])(
  'contextual name uses native SetFunctionName for %s',
  keyExpression => {
    const recipe = createClassContextualKey('key', 'Reflect', context());
    const value = new Function(
      `${text(recipe.declaration)}const key=${keyExpression};const original={[key]:class {static seen=this.name}};const changed={[${text(recipe.key)}]:class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=this.name}};return {original:Reflect.ownKeys(original).map(k=>original[k]),changed:Reflect.ownKeys(changed).map(k=>changed[k])}`,
    )();
    expect(value.changed[0].name).toBe(value.original[0].name);
    expect(value.changed[0].seen).toBe(value.original[0].seen);
  },
);

test('contextual await stays in its original host and precedes class evaluation', async () => {
  const recipe = createClassContextualKey('await makeKey()', 'Reflect', context());
  const result = await new Function(
    `return (async()=>{${text(recipe.declaration)}const order=[];async function makeKey(){order.push('await');return Symbol('action')}const owner={[${text(recipe.key)}]:class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=(order.push('class'),this.name)}};const key=Reflect.ownKeys(owner)[0];return {name:owner[key].name,seen:owner[key].seen,order}})()`,
  )();
  expect(result).toEqual({ name: '[action]', seen: '[action]', order: ['await', 'class'] });
});

test('contextual yield suspends before class evaluation without crossing a synthetic function', () => {
  const recipe = createClassContextualKey('yield "key"', 'Reflect', context());
  const iterator = new Function(
    `return (function*(){${text(recipe.declaration)}const owner={[${text(recipe.key)}]:class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=this.name}};const key=Reflect.ownKeys(owner)[0];return {name:owner[key].name,seen:owner[key].seen}})()`,
  )();
  expect(iterator.next()).toEqual({ value: 'key', done: false });
  expect(iterator.next(Symbol('action'))).toEqual({
    value: { name: '[action]', seen: '[action]' },
    done: true,
  });
});

test('class-field contextual names snapshot per outer class evaluation before delayed instance initialization', () => {
  const shared = context();
  const recipe = createClassFieldContextualKey('key', 'Reflect', {
    ...shared,
    classReference: 'Outer',
    generatePrivateUid: name => shared.generateUid(name),
  });
  const value = new Function(
    `${text(recipe.declaration)}const classes=[];const keys=[Symbol('first'),Symbol('second')];for(const key of keys){class Outer {${text(recipe.initialization)}[${text(recipe.key)}]=class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=this.name}}classes.push(Outer)}return classes.map((C,i)=>{const inner=new C()[keys[i]];return [inner.name,inner.seen]})`,
  )();
  expect(value).toEqual([
    ['[first]', '[first]'],
    ['[second]', '[second]'],
  ]);
});

test('class-field snapshots precede authored static fields that instantiate the class', () => {
  const shared = context();
  const recipe = createClassFieldContextualKey('key', 'Reflect', {
    ...shared,
    classReference: 'Outer',
    generatePrivateUid: name => shared.generateUid(name),
  });
  const value = new Function(
    `${text(recipe.declaration)}let conversions=0;const key={[Symbol.toPrimitive](){conversions++;return 'Inner'}};class Outer {${text(recipe.initialization)}static early=new this();[${text(recipe.key)}]=class Injected {static {Reflect.defineProperty(this,'name',{value:${text(recipe.name)},configurable:true})}static seen=this.name}}return {name:Outer.early.Inner.name,seen:Outer.early.Inner.seen,conversions}`,
  )();
  expect(value).toEqual({ name: 'Inner', seen: 'Inner', conversions: 1 });
});
