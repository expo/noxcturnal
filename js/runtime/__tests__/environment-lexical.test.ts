import { expect, test } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function lift(source: string) {
  let visits = 0;
  const result = transform(
    source,
    'environment.js',
    defineNativePipeline({
      phases: [
        {
          name: 'environment',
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
                    const factory = path.scope.generateUid('factory');
                    const extracted = path
                      .planFunctionExtraction({ removeDirectives: ['use server'] })
                      .emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('environment') },
                      });
                    extracted.hoist({
                      declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                      replacement: extracted.instantiate(factory),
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
  if (result.status !== 'complete') throw new Error('unexpected environment bailout');
  return result.code;
}

test('environment arrows preserve lexical this, arguments and new.target', () => {
  const code = lift(
    'function Outer(seed){this.seed=seed;return ()=>{"use server";return [this.seed,arguments[0],new.target===Outer];};}',
  );
  expect(new Function(`${code};return new Outer(7)();`)()).toEqual([7, 7, true]);
});

test('private environment bridges preserve reads, writes, updates, calls and brand tests', () => {
  const code = lift(
    'class C{#n=3;#inc(x){this.#n+=x;return this.#n;}action(){return (o,x)=>{"use server";o.#n+=x;return [o.#n++,o.#inc(1),#n in o];};}}',
  );
  expect(new Function(`${code};const o=new C;return o.action()(o,2);`)()).toEqual([5, 7, true]);
});

test('private call bridges read the callee before arguments and preserve its receiver', () => {
  const code = lift(
    'const events=[];class C{get #m(){events.push("get");return function(x){events.push(this instanceof C);return x;};}action(){return o=>{"use server";return o.#m((events.push("arg"),4));};}}',
  );
  expect(new Function(`${code};const o=new C;return [o.action()(o),events];`)()).toEqual([
    4,
    ['get', 'arg', true],
  ]);
});

test('super arrows retain the original home object and computed-key coercion follows reference reads and writes', () => {
  const code = lift(
    'const events=[];class B{get n(){events.push("get");return this.value;}set n(v){events.push("set");this.value=v;}read(){return this.value;}}class C extends B{value=2;action(){return key=>{"use server";super[key]++;return super.read();};}}',
  );
  expect(
    new Function(
      `${code};const o=new C;const key={toString(){events.push("key");return "n";}};return [o.action()(key),events];`,
    )(),
  ).toEqual([3, ['key', 'get', 'key', 'set']]);
});

test('private calls use a protected apply intrinsic despite authored Reflect bindings', () => {
  const code = lift(
    'const Reflect={apply(){throw new Error("authored Reflect");}};class C{#m(){return this;}action(){return o=>{"use server";return o.#m()===o;};}}',
  );
  expect(
    new Function(`${code};const o=new C;return [o.action()(o),Reflect.apply.name];`)(),
  ).toEqual([true, 'apply']);
});

test('private optional chains retain distinct short-circuit and missing-intermediate behavior', () => {
  const code = lift('class C{#n=3;action(){return o=>{"use server";return o?.a.#n;};}}');
  const { action, instance } = new Function(
    `${code};return {action:new C().action(),instance:new C()};`,
  )();
  expect(action(null)).toBeUndefined();
  expect(() => action({ a: undefined })).toThrow(TypeError);
  expect(action({ a: instance })).toBe(3);
});
