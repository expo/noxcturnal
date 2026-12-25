import { expect, test } from 'vitest';
import { compile, execute, executeModule, importCode } from './runtime';

test('TypeScript erasure preserves enums, namespaces, parameter properties, and optional chaining', () => {
  const result = execute<{ result: unknown[] }>(
    `
      enum Direction { Up = 1, Down }
      namespace Values { export const answer: number = 42; }
      class Point {
        constructor(public x: number, readonly y: number) {}
      }
      const point = new Point(2, 3);
      globalThis.result = [Direction.Down, Direction[1], Values.answer, point.x, point?.y];
    `,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(result.result).toEqual([2, 'Up', 42, 2, 3]);
});

test('Flow erasure preserves runtime declarations and values', () => {
  const result = execute<{ result: unknown[] }>(
    `
      // @flow
      type Pair<T> = [T, T];
      function pair<T>(value: T): Pair<T> { return [value, value]; }
      enum Status { Ready, Done }
      globalThis.result = [pair(3), Status.Ready, Status.Done];
    `,
    {},
    {
      require(specifier: string) {
        if (specifier !== 'flow-enums-runtime') throw new Error(`Unexpected module: ${specifier}`);
        return {
          Mirrored(values: string[]) {
            return Object.fromEntries(values.map(value => [value, value]));
          },
        };
      },
    },
  );
  expect(result.result).toEqual([[3, 3], 'Ready', 'Done']);
});

test('TypeScript erasure keeps the directed classic factory and fragment with comments disabled', () => {
  const fragment = Symbol('fragment');
  const result = execute(
    `/** @jsxRuntime classic */
     /** @jsx h */
     /** @jsxFrag F */
     type Item = string;
     globalThis.result = <><a /></>;`,
    { jsx: 'automatic', comments: false, transforms: { blockScoping: true } },
    { F: fragment, h: (...args: unknown[]) => args },
    'input.tsx',
    code => expect(code).not.toContain('@jsx'),
  );
  expect(result.result).toEqual([fragment, null, ['a', null]]);
});

test('decorator lowering keeps the directed automatic JSX runtime with comments disabled', () => {
  const result = execute(
    `/** @jsxRuntime automatic */
     /** @jsxImportSource other */
     @identity class Example {}
     globalThis.result = <a />;`,
    { jsx: 'classic', comments: false, transforms: { legacyDecorators: true } },
    {
      identity: (value: unknown) => value,
      require: (specifier: string) => ({ jsx: (tag: string) => [specifier, tag] }),
    },
    'input.jsx',
    code => expect(code).not.toContain('@jsx'),
  );
  expect(result.result).toEqual(['other/jsx-runtime', 'a']);
});

test('classic JSX preserves prop, spread, child, and fragment semantics', () => {
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type: unknown, props: unknown, ...children: unknown[]) {
      return { type, props, children };
    },
  };
  const result = execute<{ result: Record<string, unknown> }>(
    `
      const props = { first: 1 };
      globalThis.result = <><View {...props} second={2}>text{3}</View></>;
    `,
    { jsx: 'classic' },
    { React, View: 'View' },
    'input.jsx',
  );
  expect(result.result).toEqual({
    type: React.Fragment,
    props: null,
    children: [
      {
        type: 'View',
        props: { first: 1, second: 2 },
        children: ['text', 3],
      },
    ],
  });
});

test('classic JSX spread uses assignment semantics for __proto__', () => {
  const React = {
    createElement(_type: unknown, props: object) {
      return {
        hasOwnProto: Object.hasOwn(props, '__proto__'),
        polluted: (Object.getPrototypeOf(props) as { polluted?: boolean }).polluted,
      };
    },
  };
  const result = execute<{ result: unknown }>(
    `const source = {};
Object.defineProperty(source, '__proto__', {
  value: { polluted: true },
  enumerable: true,
});
globalThis.result = <Widget marker {...source} />;`,
    { jsx: 'classic' },
    { React, Widget: 'Widget' },
    'input.jsx',
  );
  expect(result.result).toEqual({ hasOwnProto: false, polluted: true });
});

test('JSX namespaces become string tag and attribute names when explicitly allowed', () => {
  const React = {
    createElement(type: unknown, props: unknown) {
      return { type, props };
    },
  };
  const result = execute<{ result: unknown }>(
    `globalThis.result = <f:image n:attr="value" />;`,
    { jsx: 'classic', jsxThrowIfNamespace: false },
    { React },
    'input.jsx',
  );
  expect(result.result).toEqual({
    type: 'f:image',
    props: { 'n:attr': 'value' },
  });
});

test('export-namespace-from preserves a live namespace object', async () => {
  const dependency = `data:text/javascript,export%20let%20value=1;export%20const%20set=next=>value=next`;
  const module = await executeModule(`export * as dependency from ${JSON.stringify(dependency)};`, {
    transforms: { exportNamespaceFrom: true },
  });
  const namespace = module.dependency as {
    value: number;
    set(value: number): void;
  };
  expect(namespace.value).toBe(1);
  namespace.set(2);
  expect(namespace.value).toBe(2);
});

test('TypeScript numeric and string enums preserve mappings and computed members', () => {
  const result = execute<{ result: unknown[] }>(
    `
      enum Numeric { First, Computed = First + 4 }
      enum Text { First = 'first', Second = 'second' }
      globalThis.result = [Numeric.First, Numeric.Computed, Numeric[4], Text.First, Text.Second];
    `,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(result.result).toEqual([0, 4, 'Computed', 'first', 'second']);
});

test('TypeScript namespace declarations merge at runtime', () => {
  const result = execute<{ result: unknown[] }>(
    `
      namespace Values { export const first = 1; }
      namespace Values { export const second = Values.first + 1; }
      globalThis.result = [Values.first, Values.second];
    `,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(result.result).toEqual([1, 2]);
});

test('TypeScript-only class and function syntax erases without changing behavior', () => {
  const result = execute<{ result: unknown[] }>(
    `
      interface Reader<T> { read(value: T): T }
      abstract class Base<T> { abstract read(value: T): T; }
      class ReaderImpl extends Base<number> implements Reader<number> {
        override read(value: number): number { return value; }
      }
      const identity = <T,>(value: T): T => value;
      globalThis.result = [new ReaderImpl().read(3), identity('value')];
    `,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(result.result).toEqual([3, 'value']);
});

test('custom classic JSX pragmas preserve fragment and child behavior', () => {
  const h = (type: unknown, props: unknown, ...children: unknown[]) => ({
    type,
    props,
    children,
  });
  const Fragment = Symbol('Fragment');
  const result = execute<{ result: unknown }>(
    `globalThis.result = <><Item value={1} />text</>;`,
    { jsx: 'classic', jsxPragma: 'h', jsxPragmaFrag: 'Fragment' },
    { h, Fragment, Item: 'Item' },
    'input.jsx',
  );
  expect(result.result).toEqual({
    type: Fragment,
    props: null,
    children: [{ type: 'Item', props: { value: 1 }, children: [] }, 'text'],
  });
});

test('classic development JSX provides source and self metadata without changing children', () => {
  const React = {
    createElement(type: unknown, props: Record<string, unknown>, ...children: unknown[]) {
      return { type, props, children };
    },
  };
  const result = execute<{
    result: { props: Record<string, unknown>; children: unknown[] };
  }>(
    `globalThis.result = <Item>value</Item>;`,
    { jsx: 'classic-development' },
    { React, Item: 'Item' },
    'fixture.jsx',
  );
  expect(result.result.children).toEqual(['value']);
  expect(result.result.props.__source).toMatchObject({
    fileName: 'fixture.jsx',
    lineNumber: 1,
  });
  expect(result.result.props).toHaveProperty('__self');
});

test('automatic JSX preserves key, props, and child semantics', async () => {
  const runtimeUrl =
    'data:text/javascript,export%20const%20Fragment=Symbol.for(%22fragment%22);export%20function%20jsx(type,props,key)%7Breturn%20%7Btype,props,key%7D%7D;export%20const%20jsxs=jsx';
  const code = compile(
    `const Item = 'Item'; export const result = <><Item key="item" value={1}>text</Item><Item value={2} /></>;`,
    { jsx: 'automatic', jsxImportSource: 'react' },
    'input.jsx',
  ).replace(/(['"])react\/jsx-runtime\1/, JSON.stringify(runtimeUrl));
  const module = await importCode(code);
  expect(module.result).toMatchObject({
    props: {
      children: [
        { type: 'Item', key: 'item', props: { value: 1, children: 'text' } },
        { type: 'Item', props: { value: 2 } },
      ],
    },
  });
});

test('automatic JSX preserves key/spread evaluation and createElement fallback', async () => {
  const jsxRuntimeUrl =
    'data:text/javascript,export%20function%20jsx(type,props,key)%7Breturn%20%7Btype,props,key%7D%7D';
  const reactUrl =
    'data:text/javascript,export%20function%20createElement(type,props)%7Bconst%20%7Bkey,...rest%7D=props;return%20%7Btype,props:rest,key%7D%7D';
  const code = compile(
    `
      const calls = [];
      const Item = 'Item';
      const readKey = name => (calls.push('key:' + name), name);
      const readProps = name => (calls.push('spread:' + name), { value: name });
      export const before = <Item key={readKey('before')} {...readProps('before')} />;
      export const after = <Item {...readProps('after')} key={readKey('after')} />;
      export { calls };
    `,
    { jsx: 'automatic', jsxImportSource: 'react' },
    'input.jsx',
  )
    .replace(/(['"])react\/jsx-runtime\1/, JSON.stringify(jsxRuntimeUrl))
    .replace(/(['"])react\1/, JSON.stringify(reactUrl));
  const module = await importCode(code);
  expect(module).toMatchObject({
    before: { type: 'Item', props: { value: 'before' }, key: 'before' },
    after: { type: 'Item', props: { value: 'after' }, key: 'after' },
    calls: ['spread:before', 'key:before', 'spread:after', 'key:after'],
  });
});

test('automatic development JSX preserves source metadata and children', async () => {
  const runtimeUrl =
    'data:text/javascript,export%20const%20Fragment=Symbol.for(%22fragment%22);export%20function%20jsxDEV(type,props,key,isStaticChildren,source,self)%7Breturn%20%7Btype,props,key,isStaticChildren,source,self%7D%7D';
  const code = compile(
    `const Item = 'Item'; export const result = <Item value={1}>text</Item>;`,
    { jsx: 'automatic-development', jsxImportSource: 'react' },
    'fixture.jsx',
  ).replace(/(['"])react\/jsx-dev-runtime\1/, JSON.stringify(runtimeUrl));
  const module = await importCode(code);
  expect(module.result).toMatchObject({
    type: 'Item',
    props: { value: 1, children: 'text' },
    source: { fileName: 'fixture.jsx', lineNumber: 1 },
  });
});

test.each([
  { moduleKind: 'ESM-oriented .mts', filename: 'input.mts' },
  { moduleKind: 'CommonJS-oriented .cts', filename: 'input.cts' },
] as const)('TypeScript erasure executes $moduleKind input', ({ filename }) => {
  const result = execute<{ result: number }>(
    `const value: number = 3; globalThis.result = value;`,
    { typescript: 'strip' },
    {},
    filename,
  );
  expect(result.result).toBe(3);
});

test('top-level await remains executable module syntax', async () => {
  const module = await executeModule(`export const value = await Promise.resolve(42);`, {});
  expect(module.value).toBe(42);
});

test('automatic-if-present transforms JSX and leaves JSX-free programs runnable', async () => {
  const runtimeUrl =
    'data:text/javascript,export%20function%20jsx(type,props,key)%7Breturn%20%7Btype,props,key%7D%7D;export%20const%20jsxs=jsx';
  const withJsx = compile(
    `const Item = 'Item'; export const result = <Item value={1} />;`,
    { jsx: 'automatic-if-present', jsxImportSource: 'react' },
    'input.jsx',
  ).replace(/(['"])react\/jsx-runtime\1/, JSON.stringify(runtimeUrl));
  expect((await importCode(withJsx)).result).toMatchObject({
    type: 'Item',
    props: { value: 1 },
  });

  const withoutJsx = execute<{ result: number }>(`globalThis.result = 42;`, {
    jsx: 'automatic-if-present',
    jsxImportSource: 'react',
  });
  expect(withoutJsx.result).toBe(42);
});

test('string enum expressions do not reverse-map over existing members', () => {
  const output = execute<{ result: unknown[] }>(
    `const foo = 'x'; enum E { 'xa' = 1, A = foo + 'a' }
     globalThis.result = [E.xa, E.A, E[1]];`,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(output.result).toEqual([1, 'xa', 'xa']);
});

test('unary string enum initializers retain JavaScript numeric coercion', () => {
  const output = execute<{ result: unknown[] }>(
    `enum E { A = +'\\u00a0', B = -'2', C = ~'1' }
     globalThis.result = [E.A, E.B, E.C];`,
    { typescript: 'strip' },
    {},
    'input.ts',
  );
  expect(output.result).toEqual([0, -2, -2]);
});

test.each([false, true])('JSX tags keep the iterable TDZ (preserve JSX first: %s)', split => {
  const source = `
    const X = {UI: {Item: 'outer'}}, log = [];
    let direct, member, shadow, body;
    for (let X of (
      direct = () => <X prop={log.push('prop')}>text</X>,
      member = () => <div><X.UI.Item /></div>,
      shadow = X => <X/>,
      ['body']
    )) body = <X/>;
    for (const read of [direct, member]) {
      try { read(); } catch (error) { log.push(error.name); }
    }
    globalThis.result = [body, shadow('local'), ...log];
  `;
  const transforms = { forOf: true, blockScoping: true };
  const input = split ? compile(source, { jsx: 'preserve', transforms }, 'input.jsx') : source;
  const { result } = execute(
    input,
    { jsx: 'classic', transforms: split ? {} : transforms },
    { React: { createElement: (type: unknown) => type } },
    'input.jsx',
  );
  expect(result).toEqual(['body', 'local', 'ReferenceError', 'ReferenceError']);
});

test('automatic JSX guards component roots while keeping intrinsic tags and user bindings', () => {
  const { result } = execute(
    `
    const _loopTag = 'user', ui = {Item: 'outer'}, Button = 'outer';
    let read;
    for (const [ui, Button] of (read = flag => flag ? <ui.Item/> : <Button/>, [[]])) {}
    const log = [_loopTag, <ui/>];
    for (const flag of [true, false]) {
      try { log.push(read(flag)); } catch (error) { log.push(error.name); }
    }
    globalThis.result = log;
  `,
    { jsx: 'automatic', transforms: { blockScoping: true } },
    { require: () => ({ jsx: (tag: unknown) => tag }) },
    'input.jsx',
  );
  expect(result).toEqual(['user', 'ui', 'ReferenceError', 'ReferenceError']);
});

test.each(['parameters', 'combined', 'split'])(
  'JSX parameter defaults check the binding when the tag is evaluated (%s)',
  mode => {
    const source = `
      const log = [];
      function direct(a = <X prop={log.push('prop')}>text</X>, X = 42) { return a; }
      const member = (a = <X.UI.Item/>, X = 42) => a;
      function early(read = () => <X/>, X = read()) {}
      for (const f of [direct, member, early]) {
        try { log.push(f()); } catch (e) { log.push(e.name); }
      }
      function late(read = () => <X/>, X = String('first'), shadow = X => <X/>) {
        log.push(read(), shadow('local'));
        X = 'second';
        log.push(read());
      }
      late();
      globalThis.result = log;
    `;
    const input =
      mode === 'split'
        ? compile(source, { jsx: 'preserve', transforms: { parameters: true } }, 'input.jsx')
        : source;
    const { result } = execute(
      input,
      {
        jsx: 'classic',
        transforms: { parameters: mode !== 'split', blockScoping: mode !== 'parameters' },
      },
      { React: { createElement: (type: unknown) => type } },
      'input.jsx',
    );
    expect(result).toEqual([
      'ReferenceError',
      'ReferenceError',
      'ReferenceError',
      'first',
      'local',
      'second',
    ]);
  },
);

test('automatic JSX guards a later destructured parameter without capturing intrinsic tags', () => {
  const { result } = execute(
    `
    const _uninitialized = 'user';
    function read(a = <ui.Item/>, {ui} = {}) {}
    try { read(); } catch (error) { globalThis.result = [error.name, <ui/>, _uninitialized]; }
  `,
    { jsx: 'automatic', transforms: { parameters: true, destructuring: true, blockScoping: true } },
    { require: () => ({ jsx: (tag: unknown) => tag }) },
    'input.jsx',
  );
  expect(result).toEqual(['ReferenceError', 'ui', 'user']);
});
