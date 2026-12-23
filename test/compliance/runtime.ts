import type { PreflightPlan, TransformOptions } from '../../js';
import { defineNativePipeline, transform } from '../../js';

type RuntimeBindings = Record<string, unknown>;

export function compile(
  source: string,
  plan: PreflightPlan,
  filename = 'input.js',
  options?: TransformOptions,
): string {
  const result = transform(
    source,
    filename,
    defineNativePipeline({
      phases: [
        {
          name: 'compliance',
          native: { helpers: { mode: 'inline' }, ...plan },
        },
      ],
    }),
    options,
  );
  if (result.status !== 'complete') throw new Error(JSON.stringify(result));
  return result.code;
}

export function execute<T extends RuntimeBindings = RuntimeBindings>(
  source: string,
  plan: PreflightPlan,
  bindings: RuntimeBindings = {},
  filename = 'input.js',
  assertOutput?: (code: string) => void,
): T {
  const code = compile(source, plan, filename);
  assertOutput?.(code);
  const context: RuntimeBindings = {};
  const names = Object.keys(bindings);
  const values = Object.values(bindings);
  new Function(...names, 'globalThis', code)(...values, context);
  return context as T;
}

export async function executeModule(
  source: string,
  plan: PreflightPlan,
  filename = 'input.mjs',
): Promise<Record<string, unknown>> {
  return importCode(compile(source, plan, filename));
}

export async function importCode(code: string): Promise<Record<string, unknown>> {
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${crypto.randomUUID()}`;
  return import(url) as Promise<Record<string, unknown>>;
}

// Generated factories receive the cache and a literal export slot name.
export function inlineFactoryCalls(code: string, name: string) {
  return code.match(new RegExp('\\(c,\\s*["\'`]' + name + '["\'`]\\)', 'g')) ?? [];
}
