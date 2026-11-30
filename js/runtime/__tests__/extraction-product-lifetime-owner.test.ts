import { expect, test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type EnvironmentExtractedFunction,
} from '../../index';

test('stale method installation rejects before mutating a retained next-phase session', () => {
  let stale: EnvironmentExtractedFunction | undefined;
  let message = '';
  const result = transform(
    'const C=class {#action(){return 42}run(){return this.#action()}};',
    'stale-method.js',
    defineNativePipeline({
      phases: [
        {
          name: 'capture',
          plugins: [
            defineNativePlugin({
              name: 'capture',
              visitors: [
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  if (path.sourceText() !== '(){return 42}') return;
                  stale = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                }),
              ],
            }),
          ],
        },
        {
          name: 'later',
          plugins: [
            defineNativePlugin({
              name: 'later',
              visitors: [
                defineVisitor('Program', { extraction: true, scope: true }, () => {
                  expect(stale).toBeDefined();
                  if (!stale) throw new Error('missing stale method');
                  try {
                    stale.installMethod({ factory: 'unused', declaration: 'var unused=()=>{};' });
                  } catch (error) {
                    message = String(error);
                  }
                }),
                defineVisitor('FunctionExpression', { extraction: true, scope: true }, path => {
                  if (path.sourceText() !== '(){return 42}') return;
                  const extracted = path.planFunctionExtraction().emit({
                    mode: 'environment',
                    environment: { parameter: path.scope.generateUid('environment') },
                  });
                  const factory = path.scope.generateUid('factory');
                  extracted.installMethod({
                    factory,
                    declaration: path.context.code.template`var ${factory}=${extracted.code};`,
                  });
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(message).toContain('phase-ended');
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  expect(new Function(`${result.code};return new C().run();`)()).toBe(42);
});
