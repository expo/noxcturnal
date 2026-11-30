import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
} from '../../index';

function compile(source: string) {
  let count = 0;
  const result = transform(
    source,
    'server-actions.js',
    defineNativePipeline({
      phases: [
        {
          name: 'actions',
          plugins: [
            defineNativePlugin({
              name: 'actions',
              visitors: [
                defineVisitor(
                  'Function|ArrowFunctionExpression',
                  {
                    fields: ['nodeKind'],
                    scope: true,
                    extraction: true,
                    children: {
                      body: {
                        route: 'FunctionBody',
                        children: { directives: { route: 'Directive', fields: ['value'] } },
                      },
                    },
                  },
                  path => {
                    if (
                      !path
                        .getChild('body', { filter: true })
                        ?.getChildList('directives', { filter: true })
                        .some(directive => directive.node.value === 'use server')
                    )
                      return;
                    count++;
                    const plan = path.planFunctionExtraction({ removeDirectives: ['use server'] });
                    if (plan.environmentCaptures.some(capture => capture.write))
                      throw path.buildCodeFrameError('server capture transport is read-only');
                    const extracted = plan.emit({
                      mode: 'environment',
                      environment: { parameter: path.scope.generateUid('env') },
                    });
                    const factory = path.scope.getProgramParent().generateUid('factory');
                    const entry = path.scope.getProgramParent().generateUid('serverEntry');
                    let values: Code = '';
                    for (const [index, capture] of plan.environmentCaptures.entries())
                      values = path.context.code
                        .template`${values}${index ? ',' : ''}${capture.reference}`;
                    const replacement = path.context.code
                      .template`${entry}.bind(null,wrapBoundArgs(()=>[${values}]))`;
                    const declaration = path.context.code
                      .template`var ${factory}=${extracted.code};var ${entry}=register(makeEntry(${factory}),${path.context.code.stringLiteral(entry)});`;
                    if (
                      path.node.type === 'Function' &&
                      path.node.nodeKind === 'FunctionDeclaration'
                    ) {
                      if (!plan.binding) throw new Error('declaration lacks semantic binding');
                      extracted.hoist({ declaration, replacement: '' });
                      path.scope.parent!.push(
                        path.context.code.template`var ${plan.binding}=${replacement};`,
                      );
                    } else extracted.hoist({ declaration, replacement });
                  },
                ),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(count).toBeGreaterThan(0);
  if (result.status !== 'complete') throw new Error('unexpected action bailout');
  return result.code;
}
const runtime = `const registered=[];function register(fn,name){registered.push(name);return fn}function wrapBoundArgs(read){let value;return {get value(){return value??=(read())}}}function makeEntry(factory){return function(bound,...args){const cells=bound.value.map(value=>({value}));return Reflect.apply(factory(cells),this,args)}}`;

test('server transport uses original defaults/arguments and lazy capture timing', async () => {
  const code = compile(
    'function outer(x){const action=async function action(n=x){"use server";return [n,arguments.length,arguments[0],x]};x=7;return action}',
  );
  const { action, registered } = new Function(
    `${runtime};${code};return {action:outer(1),registered};`,
  )();
  expect(await action()).toEqual([7, 0, undefined, 7]);
  expect(await action(3)).toEqual([3, 1, 3, 7]);
  expect(registered).toHaveLength(1);
});

test('captured recursive declarations keep hoisting and their original calling convention', async () => {
  const code = compile(
    'function outer(x){const promise=action(2);async function action(n=x){"use server";return n?await action(n-1):[x,arguments.length]}return promise}',
  );
  expect(await new Function(`${runtime};${code};return outer(42);`)()).toEqual([42, 1]);
});

test('server capture mutation is an explicit framework policy over native access facts', () => {
  expect(() => compile('function outer(x){return async()=>{"use server";return ++x}}')).toThrow(
    'read-only',
  );
});
