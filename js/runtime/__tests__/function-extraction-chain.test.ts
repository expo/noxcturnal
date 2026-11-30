import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function evaluate(source: string, expression: string) {
  let visits = 0;
  const result = transform(
    source,
    'chains.js',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'extract',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  if (!/^(?:async )?function\s*\*?\s+action\(/.test(path.sourceText())) return;
                  visits++;
                  const extracted = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  extracted.hoist({
                    declaration: path.context.code.template`var moved=${extracted.code};`,
                    replacement: extracted.instantiate('moved'),
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBe(1);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  return new Function(`${result.code};return (${expression});`)();
}

test('non-root optional private accesses distinguish short circuit from undefined intermediates', () => {
  expect(
    evaluate(
      'class C {#x=42;make(){return function action(o){return o?.a.#x}}}',
      '(()=>{const c=new C(),f=c.make();let error;try{f({a:undefined})}catch(e){error=e.name}return [f(null),f({a:c}),error]})()',
    ),
  ).toEqual([undefined, 42, 'TypeError']);
});

test('optional private calls preserve receiver, once-only getters, and skipped arguments', () => {
  expect(
    evaluate(
      'const events=[];class C {value=42;get #f(){events.push("get");return function(n){return this.value+n}}make(){return function action(o){return o?.a.#f?.(events.push("argument"))}}}',
      '(()=>{const c=new C(),f=c.make();return [f(null),f({a:c}),events]})()',
    ),
  ).toEqual([undefined, 44, ['get', 'argument']]);
});

test('normal optional member calls after private accesses retain their receiver', () => {
  expect(
    evaluate(
      'class C {#obj={value:42,m(){return this.value}};make(){return function action(o){return o?.#obj.m?.()}}}',
      '(()=>{const c=new C(),f=c.make();return [f(null),f(c)]})()',
    ),
  ).toEqual([undefined, 42]);
});

test('parenthesized chain call and tag results retain member receivers', () => {
  expect(
    evaluate(
      'class C {#obj={value:42,m(){return this.value}};make(){return function action(o){return [(o?.#obj.m)(),(o?.#obj.m)`tag`]}}}',
      '(()=>{const c=new C();return c.make()(c)})()',
    ),
  ).toEqual([42, 42]);
});

test('parenthesized optional private method calls retain receivers and external argument timing', () => {
  expect(
    evaluate(
      'const events=[];class C {value=42;#f(){return this.value}make(){return function action(o){return (o?.a.#f)(events.push("argument"))}}}',
      '(()=>{const c=new C(),f=c.make();let error;try{f(null)}catch(e){error=e.name}return [f({a:c}),error,events]})()',
    ),
  ).toEqual([42, 'TypeError', ['argument', 'argument']]);
});

test('delete operates on final chain references and short circuits to true', () => {
  expect(
    evaluate(
      'class C {#obj={x:42};read(){return this.#obj.x}make(){return function action(o){return delete o?.#obj.x}}}',
      '(()=>{const c=new C(),f=c.make();return [f(null),f(c),c.read()]})()',
    ),
  ).toEqual([true, true, undefined]);
});

test('default-parameter chains use per-call local state before body bindings initialize', () => {
  expect(
    evaluate(
      'class C {#x=42;make(defaultValue){return function action(o=defaultValue,n=o?.a.#x){return n}}}',
      '(()=>{const c=new C();return [c.make(null)(),c.make({a:c})()]})()',
    ),
  ).toEqual([undefined, 42]);
});

test('native chain temporaries avoid source local and unresolved names', () => {
  expect(
    evaluate(
      'class C {#x=42;make(){return function action(o,_extractionChain0=1){return [o?.a.#x,_extractionChain0,typeof _extractionChain1]}}}',
      '(()=>{const c=new C();return c.make()({a:c})})()',
    ),
  ).toEqual([42, 1, 'undefined']);
});

test('optional private calls leave await in its original async body', async () => {
  await expect(
    evaluate(
      'const events=[];class C {#f(n){return n+1}make(){return async function action(o){return o?.a.#f(await(events.push("await"),Promise.resolve(41)))}}}',
      '(async()=>{const c=new C(),f=c.make();return [await f(null),await f({a:c}),events]})()',
    ),
  ).resolves.toEqual([undefined, 42, ['await']]);
});

test('optional private calls leave yield in its original generator body', () => {
  expect(
    evaluate(
      'class C {#f(n){return n+1}make(){return function* action(o){return o?.a.#f(yield "argument")}}}',
      '(()=>{const c=new C(),f=c.make(),skipped=f(null),active=f({a:c});return [skipped.next(),active.next(),active.next(41)]})()',
    ),
  ).toEqual([
    { value: undefined, done: true },
    { value: 'argument', done: false },
    { value: 42, done: true },
  ]);
});

test('nested async expression arrows own their chain temporaries across concurrent suspension', async () => {
  await expect(
    evaluate(
      'class C {#obj;constructor(value){this.#obj={value,m(){return this.value}}}make(){return function action(){return async(o,gate)=>o?.#obj[(await gate,"m")]?.()}}}',
      '(async()=>{const a=new C(1),b=new C(2),f=a.make()();let release;const first=f(a,new Promise(resolve=>release=resolve));const second=f(b,Promise.resolve());await second;release();return [await first,await second]})()',
    ),
  ).resolves.toEqual([1, 2]);
});

test('nested generator blocks own chain temporaries across independent iterators', () => {
  expect(
    evaluate(
      'class C {#obj;constructor(value){this.#obj={value,m(){return this.value}}}make(){return function action(){return function*(o){return o?.#obj[(yield "key","m")]?.()}}}}',
      '(()=>{const a=new C(1),b=new C(2),f=a.make()(),first=f(a),second=f(b);return [first.next(),second.next(),first.next(),second.next()]})()',
    ),
  ).toEqual([
    { value: 'key', done: false },
    { value: 'key', done: false },
    { value: 1, done: true },
    { value: 2, done: true },
  ]);
});
