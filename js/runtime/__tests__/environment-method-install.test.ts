import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';
function lift(source: string, typescript = false) {
  let visits = 0;
  const result = transform(
    source,
    typescript ? 'methods.ts' : 'methods.js',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'methods',
              visitors: [
                defineVisitor('Function', { extraction: true, scope: true }, path => {
                  if (!path.sourceText().includes('"use server"')) return;
                  visits++;
                  const factory = path.scope.generateUid('factory');
                  const extracted = path
                    .planFunctionExtraction({ removeDirectives: ['use server'] })
                    .emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                  extracted.installMethod({
                    factory,
                    declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                  });
                }),
              ],
            }),
          ],
        },
        ...(typescript ? [{ name: 'strip-types', native: { typescript: 'strip' as const } }] : []),
      ],
    }),
  );
  expect(visits).toBeGreaterThan(0);
  if (result.status !== 'complete') throw new Error('method bailout');
  return result.code;
}

test('class installer preserves method signature, receiver, kind and early static observations', async () => {
  const code = lift(
    'class C{static action=7;async run(n=this.value){"use server";return [n,arguments.length,this.value];}value=3;static seen=Object.getOwnPropertyDescriptor(this.prototype,"run").value.length;}',
  );
  const { C } = new Function(`${code};return {C};`)();
  expect(C.seen).toBe(0);
  expect(C.prototype.run.constructor.name).toBe('AsyncFunction');
  expect(await new C().run()).toEqual([3, 0, 3]);
  expect(() => Reflect.construct(C.prototype.run, [])).toThrow(TypeError);
});

test('class installer keeps dynamic super receiver and prototype changes', () => {
  const code = lift(
    'class B{read(){return this.value;}}class C extends B{value=4;run(){"use server";return super.read();}}',
  );
  expect(
    new Function(
      `${code};const c=new C;const before=c.run();Object.setPrototypeOf(C.prototype,{read(){return this.value+1}});return [before,c.run()];`,
    )(),
  ).toEqual([4, 5]);
});

test('class getter and setter installations preserve descriptor pairs and defaults once', () => {
  const code = lift(
    'let defaults=0;class C{get value(){"use server";return this.stored;}set value(v=(defaults++,3)){"use server";this.stored=v;}}',
  );
  expect(
    new Function(
      `${code};const c=new C;c.value=undefined;const descriptor=Object.getOwnPropertyDescriptor(C.prototype,"value");return [c.value,defaults,descriptor.get.name,descriptor.set.name,descriptor.enumerable,descriptor.configurable];`,
    )(),
  ).toEqual([3, 1, 'get value', 'set value', false, true]);
});

test('private method installation preserves brands, identity and strict write failures', () => {
  const code = lift(
    'class C{#run(n){"use server";return n+1;}call(n){return this.#run(n)}same(other){return this.#run===other.#run}brand(o){return #run in o}write(){this.#run=()=>0}}',
  );
  expect(
    new Function(
      `${code};const a=new C,b=new C;let threw=false;try{a.write()}catch(e){threw=e instanceof TypeError}return [a.call(2),a.same(b),a.brand(a),a.brand({}),threw];`,
    )(),
  ).toEqual([3, true, true, false, true]);
});

test('scalar method installation directs matching TypeScript overloads to the owning operation', () => {
  expect(() =>
    lift(
      `class C {
    run(value:number):number;
    run(value:number){"use server";return value}
  }`,
      true,
    ),
  ).toThrow(/owning Class\.installMethods/);
});

test('scalar method installation accepts unrelated TypeScript signatures', () => {
  const code = lift(
    `class C {
    other(value:number):number;
    other(value:number){return value}
    run(){"use server";return 42}
  }`,
    true,
  );
  expect(new Function(`${code};return [new C().run(),new C().other(42)];`)()).toEqual([42, 42]);
});
