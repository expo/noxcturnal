import assert from 'node:assert/strict';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { test } from 'vitest';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type CopiedExpression,
  type NativeBinding,
} from '../../index';

interface InlineState {
  firstBinding: NativeBinding | null;
  firstCopy: CopiedExpression | null;
  secondBinding: NativeBinding | null;
  secondCopy: CopiedExpression | null;
}

function position(source: string, offset: number): { line: number; column: number } {
  const lines = source.slice(0, offset).split('\n');
  return { line: lines.length, column: lines.at(-1)!.length };
}

test('composes isolated same-declaration aliases before atomic cleanup in a separate phase', () => {
  const source = `var first = /*#__PURE__*/ require("m"),
    second = /* alias initializer */ first.value,
    retained = sideEffect(1);
const outside = first.value;
function shadow(first, second) { return first.value + second; }
const observed = [second, outside, retained, shadow({ value: 90 }, 9)];`;
  let recipes = 0;
  let substitutions = 0;
  let cleanups = 0;
  const inline = defineNativePlugin<InlineState>({
    name: 'inline-alias-recipes',
    editEffect: 'bindings',
    contract: { metadata: { writes: ['inlineRequires.removals'] } },
    createState: () => ({
      firstBinding: null,
      firstCopy: null,
      secondBinding: null,
      secondCopy: null,
    }),
    visitors: [
      defineVisitor(
        { route: 'VariableDeclaration', parent: { route: 'Program' } },
        {
          scope: true,
          copy: true,
          children: {
            declarations: {
              route: 'VariableDeclarator',
              fields: ['bindingName'],
              children: {
                init: {
                  route: 'Expression',
                  fields: ['calleeName', 'calleeGlobal', 'staticArgument'],
                },
              },
            },
          },
        },
        (declaration, state) => {
          for (const declarator of declaration.getChildList('declarations', { filter: true })) {
            const name = declarator.node.bindingName;
            if (name !== 'first' && name !== 'second') continue;
            const initializer = declarator.getChild('init', { filter: true });
            assert.ok(initializer);
            const binding = declaration.scope.getBinding(name);
            assert.ok(binding);
            if (name === 'first') {
              assert.equal(initializer.node.type, 'CallExpression');
              if (initializer.node.type !== 'CallExpression')
                throw new Error('expected require initializer');
              assert.equal(initializer.node.calleeName, 'require');
              assert.equal(initializer.node.calleeGlobal, true);
              assert.equal(initializer.node.staticArgument, 'm');
              state.firstBinding = binding;
              state.firstCopy = initializer.copyExpression();
            } else {
              assert.ok(state.firstBinding);
              assert.ok(state.firstCopy);
              // Select only this binding's occurrences inside the initializer.
              // Its unrelated external references and shadowed names are ignored
              // natively; no reference-span containment filtering is necessary.
              state.secondCopy = initializer.copyExpression({
                substitutions: [
                  {
                    binding: state.firstBinding,
                    replacement: state.firstCopy,
                  },
                ],
              });
              state.secondBinding = binding;
              recipes++;
            }
          }
        },
      ),
      defineVisitor('ReferencedIdentifier', { fields: ['name'], scope: true }, (path, state) => {
        if (path.node.name !== 'second' || !state.secondCopy || !state.secondBinding) return;
        const binding = path.scope.getBinding(path.node.name);
        if (
          !binding ||
          binding.scopeId !== state.secondBinding.scopeId ||
          binding.declaration?.id !== state.secondBinding.declaration?.id
        )
          return;
        path.replaceWith(state.secondCopy);
        substitutions++;
      }),
    ],
    post(context, state) {
      assert.ok(state.secondBinding);
      context.metadata.set('inlineRequires.removals', [state.secondBinding.name]);
    },
  });
  const survivorEdit = defineNativePlugin({
    name: 'edit-surviving-initializer',
    visitors: [
      defineVisitor('NumericLiteral', { fields: ['value'] }, path => {
        if (path.node.value === 1) path.replaceWith({ code: '2', mapping: 'anchor-start' });
      }),
    ],
  });
  const cleanup = defineNativePlugin<Set<string>>({
    name: 'cleanup-inlined-declarators',
    editEffect: 'bindings',
    contract: { metadata: { reads: ['inlineRequires.removals'] } },
    createState: () => new Set<string>(),
    pre(context, names) {
      const removed = context.metadata.get('inlineRequires.removals');
      assert.ok(
        Array.isArray(removed) && removed.every((name): name is string => typeof name === 'string'),
      );
      for (const name of removed) names.add(name);
    },
    visitors: [
      defineVisitor(
        { route: 'VariableDeclaration', parent: { route: 'Program' } },
        {
          declaratorEditing: true,
          children: { declarations: { route: 'VariableDeclarator', fields: ['bindingName'] } },
        },
        (declaration, names) => {
          const removed = declaration
            .getChildList('declarations', { filter: true })
            .filter(child => names.has(child.node.bindingName ?? ''));
          if (removed.length) {
            declaration.removeDeclarators(removed);
            cleanups++;
          }
        },
      ),
    ],
  });
  const result = transform(
    source,
    'inline.js',
    defineNativePipeline({
      phases: [
        { name: 'copy-and-substitute', plugins: [inline, survivorEdit] },
        { name: 'cleanup', plugins: [cleanup] },
      ],
    }),
    { sourceMapMode: 'character' },
  );
  assert.equal(result.status, 'complete');
  if (result.status !== 'complete') throw new Error('unexpected bailout');
  assert.equal(recipes, 1);
  assert.equal(substitutions, 1);
  assert.equal(cleanups, 1);
  // The copied initializer owns its annotation. Removing its declaration must
  // neither lose it nor transfer it to the retained sideEffect initializer.
  assert.equal(result.code.match(/#__PURE__/g)?.length, 2);
  assert.equal(result.code.match(/alias initializer/g)?.length, 1);
  assert.ok(result.code.includes('const outside = first.value;'));
  assert.ok(
    result.code.includes('function shadow(first, second) { return first.value + second; }'),
  );
  assert.ok(!result.code.includes('second ='));
  let requires = 0;
  const calls: number[] = [];
  const observed = new Function('require', 'sideEffect', `${result.code};return observed;`)(
    (name: string) => {
      requires++;
      assert.equal(name, 'm');
      return { value: 42 };
    },
    (value: number) => {
      calls.push(value);
      return value + 10;
    },
  );
  assert.deepEqual(observed, [42, 42, 12, 99]);
  assert.equal(requires, 2);
  assert.deepEqual(calls, [2]);
  const map = new TraceMap({ version: 3, sources: ['inline.js'], ...result.map });
  const copiedRequire = result.code.lastIndexOf('require(');
  assert.ok(copiedRequire > result.code.indexOf('const observed'));
  const original = originalPositionFor(map, position(result.code, copiedRequire));
  assert.deepEqual(
    { line: original.line, column: original.column },
    position(source, source.indexOf('require(')),
  );
});
