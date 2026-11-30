import assert from 'node:assert/strict';
import { bench, describe } from 'vitest';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../index';

for (const size of [10, 100, 500]) {
  const source = `const keys=[];const key=i=>({toString(){keys.push(i);return 'm'+(i%${size / 2})}});class C{${Array.from({ length: size }, (_, i) => `[key(${i})](){return ${i}}`).join('\n')}}`;
  let selected = 0;
  const pipeline = defineNativePipeline({
    phases: [
      {
        name: 'class-install',
        plugins: [
          defineNativePlugin({
            name: 'class-install',
            visitors: [
              defineVisitor(
                'Class',
                {
                  extraction: true,
                  scope: true,
                  children: {
                    body: {
                      route: 'ClassBody',
                      children: {
                        body: {
                          route: 'MethodDefinition',
                          children: { value: { route: 'Function' } },
                        },
                      },
                    },
                  },
                },
                path => {
                  const methods = path
                    .getChild('body', { filter: true })!
                    .getChildList('body', { filter: true })
                    .map(method => {
                      const fn = method.getChild('value', { filter: true })!;
                      const extracted = fn.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      const factory = path.scope.generateUid('factory');
                      selected++;
                      return {
                        extracted,
                        factory,
                        declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                      };
                    });
                  path.installMethods({ methods });
                },
              ),
            ],
          }),
        ],
      },
    ],
  });
  const run = () => {
    selected = 0;
    const result = transform(source, 'owners.js', pipeline);
    assert.equal(result.status, 'complete');
    if (result.status !== 'complete') throw new Error(result.reason);
    return result;
  };
  describe(`class owner installation: ${size} duplicate computed definitions`, () => {
    const control = run();
    assert.equal(selected, size);
    assert.deepEqual(
      new Function(
        `${control.code};return [keys.length,new C().m0(),new C()['m${size / 2 - 1}'](),C.prototype.m0.name];`,
      )(),
      [size, size / 2, size - 1, 'm0'],
    );
    bench('bulk installation and evaluated-key ownership', run);
  });
}
