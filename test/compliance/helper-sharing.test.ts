import { expect, test } from 'vitest';
import { compile } from './runtime';

const runtime = { mode: 'runtime', moduleName: '@babel/runtime', version: '7.29.7' } as const;

test.each(['input.js', 'input.mjs'])(
  'for-of follows explicit dependency policy in %s',
  filename => {
    for (const injectedDependencies of ['require', 'import'] as const) {
      const code = compile(
        'import x from "x";for(const v of x)use(v)',
        { transforms: { forOf: true }, helpers: runtime, injectedDependencies },
        filename,
      );
      expect(code).toContain('import x');
      expect(code.includes('require("@babel/runtime/helpers/createForOfIteratorHelper")')).toBe(
        injectedDependencies === 'require',
      );
      expect(code).toContain('runtime/helpers/createForOfIteratorHelper');
    }
  },
);
