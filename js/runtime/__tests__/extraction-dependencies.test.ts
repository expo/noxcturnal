import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type Code,
} from '../../index';

for (const source of [
  'class B{get n(){return 42}}class C extends B{make(){return ()=>{return super.n}}}',
  'class B{get n(){return 42}}class C extends B{make(Reflect){return ()=>{return super.n}}}',
  'class B{get n(){return 42}}const C=class extends B{make(){return ()=>{return super.n}}};',
  'class B{get n(){return 42}}const obj={ ["C"]:class extends B{make(){return ()=>{return super.n}}}};',
]) {
  test(`discarded environment products leave source unchanged: ${source}`, () => {
    let visits = 0;
    const result = transform(
      source,
      'discarded.js',
      defineNativePipeline({
        phases: [
          {
            name: 'discard',
            plugins: [
              defineNativePlugin({
                name: 'discard',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      visits++;
                      const extracted = path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      // Constructing wrappers and accessing the public environment also stay inert.
                      path.context.code.template`(${extracted.code})`;
                      path.context.code.template`(${extracted.environment})`;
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
    expect(result.code).toBe(source);
  });
}

for (const kind of ['separate', 'wrapped', 'isolated', 'anonymous', 'contextual'] as const) {
  test(`queued ${kind} code activates its own helper dependencies`, () => {
    let environment: Code | undefined;
    let visits = 0;
    const source =
      kind === 'isolated'
        ? 'class B{get n(){return 42}}class C extends B{make(){const unused=()=>{return super.n};const value=0;return {value}}}'
        : kind === 'anonymous'
          ? 'let saved;class B{get n(){return 42}}const C=class extends B{make(){return ()=>{return super.n}}};'
          : kind === 'contextual'
            ? 'let saved;class B{get n(){return 42}}const holder={["C"]:class extends B{make(){return ()=>{return super.n}}}};const C=holder.C;'
            : 'let saved;class B{get n(){return 42}}class C extends B{make(){return ()=>{return super.n}}}';
    const result = transform(
      source,
      'dependencies.js',
      defineNativePipeline({
        phases: [
          {
            name: 'dependencies',
            plugins: [
              defineNativePlugin({
                name: 'dependencies',
                visitors: [
                  defineVisitor(
                    'ArrowFunctionExpression',
                    { extraction: true, scope: true },
                    path => {
                      visits++;
                      const extracted = path.planFunctionExtraction().emit({
                        mode: 'environment',
                        environment: { parameter: path.scope.generateUid('env') },
                      });
                      environment = extracted.environment;
                      if (kind === 'isolated') return;
                      const code = path.context.code;
                      const factory =
                        kind === 'wrapped' ? code.template`(${extracted.code})` : extracted.code;
                      path.context.prependToProgram(code.template`const factory=${factory};`);
                      const value =
                        kind === 'wrapped' ? code.template`(${environment})` : environment;
                      path.scope.parent!.push(code.template`saved=${value};`);
                    },
                  ),
                  defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
                    if (kind !== 'isolated') return;
                    expect(environment).toBeDefined();
                    const copied = path.copyExpression({
                      substitutions: [
                        {
                          binding: path.scope.getBinding('value')!,
                          replacement: path.context.code.template`(${environment!}).length`,
                        },
                      ],
                    });
                    path.replaceWith(copied);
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
    const expression =
      kind === 'isolated' ? 'new C().make().value' : '(new C().make(),factory(saved)())';
    const value = new Function(`${result.code};return ${expression};`)();
    if (kind === 'isolated') expect(value).toBeGreaterThan(0);
    else {
      expect(value).toBe(42);
      expect(new Function(`${result.code};return C.name;`)()).toBe('C');
    }
  });
}
