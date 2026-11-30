import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type NativeNodePath,
} from '../../index';

function lift(
  source: string,
  options: { lateRename?: boolean; declarations?: boolean; parent?: 'enter' | 'exit' } = {},
) {
  let visits = 0;
  const extract = (
    path: Pick<NativeNodePath, 'scope' | 'context' | 'planFunctionExtraction' | 'sourceText'>,
  ) => {
    visits++;
    const name = path.scope.generateUid('factory');
    const plan = path.planFunctionExtraction({ removeDirectives: ['use server'] });
    const emitted = plan.emit({
      mode: 'environment',
      environment: { parameter: path.scope.generateUid('environment') },
    });
    if (options.lateRename && path.sourceText().includes('super.value'))
      path.scope.parent!.rename('Home', 'userHome');
    const replacement = emitted.instantiate(name);
    emitted.hoist({
      declaration: path.context.code.template`var ${name}=${emitted.code};`,
      replacement:
        options.declarations && plan.binding
          ? path.context.code.template`var ${plan.binding}=${replacement};`
          : replacement,
    });
  };
  const result = transform(
    source,
    'hygiene.js',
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
                    if (path.sourceText().includes('"use server"')) extract(path);
                  },
                ),
                defineVisitor('FunctionDeclaration', { extraction: true, scope: true }, path => {
                  if (options.declarations && path.sourceText().startsWith('function Home('))
                    extract(path);
                }),
                defineVisitor(
                  'FunctionExpression',
                  { extraction: true, scope: true, fields: ['name'] },
                  options.parent === 'exit'
                    ? {
                        exit: path => {
                          if (path.node.name === 'Reflect') extract(path);
                        },
                      }
                    : path => {
                        if (options.parent && path.node.name === 'Reflect') extract(path);
                      },
                ),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(visits).toBeGreaterThan(0);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  return result.code;
}
const sourceWithShadow = (shadow: string) =>
  `const output=[];class Base{get value(){return 42}}class Home extends Base{method(){${shadow};output.push(Home.name);return ()=>{"use server";return super.value}}}const action=new Home().method();output.push(action());`;

test.each([
  'function Home(){}',
  'const Home=()=>{}',
  'const Home=function(){}',
  'const Home=class {}',
  'class Home {}',
  'const Home=function LocalName(){}',
])('automatic home hygiene preserves %s names', shadow => {
  const source = sourceWithShadow(shadow);
  expect(new Function(`${lift(source)};return output;`)()).toEqual(
    new Function(`${source};return output;`)(),
  );
});

test('later public renames replace compiler aliases and update logical names', () => {
  const code = lift(sourceWithShadow('const Home=()=>{}'), { lateRename: true });
  expect(new Function(`${code};return output;`)()).toEqual(['userHome', 42]);
});

test.each(['Home=function(){}', 'Home=class{static{output.push(this.name)}}'])(
  'name restoration protects Reflect at its own creation site: %s',
  initializer => {
    const source = sourceWithShadow(
      `let Home;{const Reflect={defineProperty(){throw new Error('captured lexical Reflect')}};${initializer}}`,
    );
    expect(new Function(`${lift(source)};return output;`)()).toEqual(
      new Function(`${source};return output;`)(),
    );
  },
);

test.each(['enter', 'exit'] as const)(
  'named parent emitted on %s keeps names after child intrinsic hygiene',
  parent => {
    const source =
      'const output=[];class Home{#callback(){return 42}method(){const saved=function Reflect(){return ()=>{"use server";return [this.#callback(),Reflect.name]}};output.push(saved.name);return saved.call(this)}}output.push(new Home().method()());';
    expect(new Function(`${lift(source, { parent })};return output;`)()).toEqual([
      'Reflect',
      [42, 'Reflect'],
    ]);
  },
);

test.each([0, 1])('switch names restore before authored case tests for discriminant %s', mode => {
  const source = `const output=[];class Base{get value(){return 42}}class Home extends Base{method(mode){switch(mode){case (output.push(Home.name),0):function Home(){};return ()=>{"use server";return super.value};default:output.push(Home.name);return ()=>{"use server";return super.value+1}}}}output.push(new Home().method(${mode})());`;
  expect(new Function(`${lift(source)};return output;`)()).toEqual(
    new Function(`${source};return output;`)(),
  );
});

test('declaration replacement bindings remain semantic across later hygiene', () => {
  const source = sourceWithShadow('function Home(){"use server";return 7}');
  expect(new Function(`${lift(source, { declarations: true })};return output;`)()).toEqual([
    'Home',
    42,
  ]);
});

test('an earlier public intrinsic alias stays hygienic and keeps its requested display name', () => {
  let visits = 0;
  const result = transform(
    'const output=[];const value=()=>0;void undefined;class C{#f(){return 42}method(){return ()=>{"use server";return this.#f()}}}output.push(value.name,new C().method()());',
    'staged-alias.js',
    defineNativePipeline({
      phases: [
        {
          name: 'alias',
          plugins: [
            defineNativePlugin({
              name: 'public-alias',
              visitors: [
                defineVisitor('Program', { scope: true }, path => {
                  const binding = path.scope.getBinding('value')!;
                  expect(binding.reference).not.toBeNull();
                  expect(path.scope.getBinding('undefined')?.reference).toBeNull();
                  path.scope.rename('value', 'Reflect');
                  path.context.appendToProgram(
                    path.context.code.template`output.push(${binding.reference!}.name);`,
                  );
                }),
              ],
            }),
            defineNativePlugin({
              name: 'extract',
              visitors: [
                defineVisitor(
                  'ArrowFunctionExpression',
                  { extraction: true, scope: true },
                  path => {
                    if (!path.sourceText().includes('"use server"')) return;
                    visits++;
                    const emitted = path
                      .planFunctionExtraction({ removeDirectives: ['use server'] })
                      .emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('environment') },
                      });
                    emitted.hoist({
                      declaration: path.context.code.template`var moved=${emitted.code};`,
                      replacement: emitted.instantiate('moved'),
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
  expect(new Function(`${result.code};return output;`)()).toEqual(['Reflect', 42, 'Reflect']);
});

for (const discardSide of ['enter', 'exit'] as const) {
  test(`discarded extraction preserves the source callable name (${discardSide})`, () => {
    let discarded = 0;
    let extracted = 0;
    const result = transform(
      'const out=[];class C{#f(){return 42}make(){const saved=function Reflect(){return ()=>{"use server";return this.#f()}};out.push(saved.name);return saved.call(this)}}out.push(new C().make()());',
      'discarded.js',
      defineNativePipeline({
        phases: [
          {
            name: 'extract',
            plugins: [
              defineNativePlugin({
                name: 'extract',
                visitors: [
                  defineVisitor(
                    'FunctionExpression',
                    { extraction: true, scope: true },
                    {
                      [discardSide]: (path: NativeNodePath) => {
                        if (!path.sourceText().startsWith('function Reflect(')) return;
                        discarded++;
                        path.planFunctionExtraction().emit({
                          mode: 'environment',
                          environment: { parameter: path.scope.generateUid('unusedEnvironment') },
                        });
                      },
                    },
                  ),
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      extracted++;
                      const lifted = path
                        .planFunctionExtraction({ removeDirectives: ['use server'] })
                        .emit({
                          mode: 'environment',
                          environment: { parameter: path.scope.generateUid('environment') },
                        });
                      const factory = path.scope.generateUid('factory');
                      lifted.hoist({
                        declaration: path.context.code.template`var ${factory}=${lifted.code};`,
                        replacement: lifted.instantiate(factory),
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
    expect(discarded).toBe(1);
    expect(extracted).toBe(1);
    expect(result.status).toBe('complete');
    if (result.status !== 'complete') throw new Error('unexpected bailout');
    expect(new Function(`${result.code};return out;`)()).toEqual(['Reflect', 42]);
  });
}

test('an anonymous owning class keeps its inferred name during intrinsic hygiene', () => {
  const source =
    'const output=[];class Base{get value(){return 42}}const Reflect=class extends Base{action(){return ()=>{"use server";return super.value}}};output.push(Reflect.name,new Reflect().action()());';
  expect(new Function(`${lift(source)};return output;`)()).toEqual(['Reflect', 42]);
});
