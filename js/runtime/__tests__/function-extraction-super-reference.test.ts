import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function lifted(source: string): string {
  let visits = 0;
  const result = transform(
    source,
    'super-reference.js',
    defineNativePipeline({
      phases: [
        {
          name: 'lift',
          plugins: [
            defineNativePlugin({
              name: 'lift',
              visitors: [
                defineVisitor(
                  'ArrowFunctionExpression',
                  { extraction: true, scope: true },
                  path => {
                    if (!path.sourceText().includes('"use server"')) return;
                    visits++;
                    const extracted = path
                      .planFunctionExtraction({ removeDirectives: ['use server'] })
                      .emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('environment') },
                      });
                    extracted.hoist({
                      declaration: path.context.code.template`var moved=${extracted.code};`,
                      replacement: extracted.instantiate('moved'),
                    });
                  },
                ),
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
  return result.code;
}

test.each([
  [
    'getter changes home prototype',
    `const events=[];const later={set x(v){events.push('later')}};const first={get x(){events.push('get');Object.setPrototypeOf(C.prototype,later);return 1},set x(v){events.push(['first',v])}};class C{method(){return ()=>{"use server";return super.x++}}}Object.setPrototypeOf(C.prototype,first);new C().method()();`,
  ],
  [
    'computed update coerces each access and retains the original base',
    `const events=[];let count=0;const key={[Symbol.toPrimitive](){events.push(++count);Object.setPrototypeOf(C.prototype,{});return count===1?'x':'y'}};const first={get x(){events.push('get');return 1},set y(v){events.push(['set',v])}};class C{method(){return ()=>{"use server";return super[key]++}}}Object.setPrototypeOf(C.prototype,first);new C().method()();`,
  ],
  [
    'simple assignment coerces after evaluating its RHS',
    `const events=[];const key={[Symbol.toPrimitive](){events.push('key');return 'x'}};const first={set x(v){events.push(['set',v])}};class C{method(){return ()=>{"use server";return super[key]=(events.push('rhs'),42)}}}Object.setPrototypeOf(C.prototype,first);new C().method()();`,
  ],
  [
    'null base still coerces the property name before throwing',
    `const events=[];const key={[Symbol.toPrimitive](){events.push('key');return 'x'}};class C{method(){return ()=>{"use server";return super[key]}}}Object.setPrototypeOf(C.prototype,null);try{new C().method()()}catch(error){events.push(error instanceof TypeError)}`,
  ],
  [
    'a method parameter can shadow the inferred class name',
    `const events=[];const first={get x(){events.push('get');return 1},set x(v){events.push(['set',v])}};class C{method(C){return ()=>{"use server";return super.x++}}}Object.setPrototypeOf(C.prototype,first);new C().method({})();`,
  ],
  [
    'instance field arrows use the instance prototype home',
    `const events=[];const first={get x(){events.push('get');return 1},set x(v){events.push(['set',v])}};class C{action=()=>{"use server";return super.x++}}Object.setPrototypeOf(C.prototype,first);new C().action();`,
  ],
  [
    'static field arrows use the class constructor home',
    `const events=[];const first={get x(){events.push('get');return 1},set x(v){events.push(['set',v])}};class C{static action=()=>{"use server";return super.x++}}Object.setPrototypeOf(C,first);C.action();`,
  ],
  [
    'static block arrows use the class constructor home',
    `const events=[];const first={get x(){events.push('get');return 1},set x(v){events.push(['set',v])}};class C{static {this.action=()=>{"use server";return super.x++}}}Object.setPrototypeOf(C,first);C.action();`,
  ],
  [
    'a super member can be used as a constructor',
    `const events=[];const first={Ctor:class Product{constructor(n){events.push(n)}}};class C{method(){return ()=>{"use server";return new super.Ctor(42)}}}Object.setPrototypeOf(C.prototype,first);new C().method()();`,
  ],
  [
    'a private member can be used as a constructor',
    `const events=[];class C{#Ctor=class Product{constructor(n){events.push(n)}};method(){return ()=>{"use server";return new this.#Ctor(42)}}}new C().method()();`,
  ],
  [
    'a lexical receiver member can be used as a constructor',
    `const events=[];class C{Ctor=class Product{constructor(n){events.push(n)}};method(){return ()=>{"use server";return new this.Ctor(42)}}}new C().method()();`,
  ],
  [
    'delete super evaluates the key expression without coercing it',
    `const events=[];const key={[Symbol.toPrimitive](){events.push('coercion');return 'x'}};class C{method(){return ()=>{"use server";return delete super[(events.push('expression'),key)]}}}try{new C().method()()}catch(error){events.push(error.name)}`,
  ],
  [
    'delete super protects the ReferenceError intrinsic from a local shadow',
    `const events=[];class C{method(ReferenceError){return ()=>{"use server";return delete super.x}}}try{new C().method(function Fake(){})()}catch(error){events.push(error.name)}`,
  ],
] as const)('%s', (_name, source) => {
  const original = new Function(`${source};return events;`)();
  expect(new Function(`${lifted(source)};return events;`)()).toEqual(original);
});
