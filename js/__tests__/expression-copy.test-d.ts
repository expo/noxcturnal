import {
  defineVisitor,
  type Code,
  type CopiedExpression,
  type ExpressionCopyTarget,
} from '../index';
// @ts-expect-error Recipe handles cannot be constructed by plugin object literals.
const fakeCopy: CopiedExpression = { kind: 'expression-copy' };
// @ts-expect-error Target handles cannot be constructed by plugin object literals.
const fakeTarget: ExpressionCopyTarget = { kind: 'expression-copy-target' };
void fakeCopy;
void fakeTarget;
defineVisitor('ObjectExpression', { copy: true, scope: true }, path => {
  const target = path.context.copyTarget(path.id);
  const copy = path.copyExpression({
    substitutions: [
      { target, replacement: '2' },
      { binding: path.scope.getBinding('x')!, replacement: '3' },
    ],
  });
  copy satisfies Code;
});
defineVisitor('ObjectExpression', {}, path => {
  // @ts-expect-error Copying requires the declared capability.
  path.copyExpression();
});
defineVisitor(
  'VariableDeclaration',
  {
    copy: true,
    children: {
      declarations: { route: 'VariableDeclarator', children: { init: { route: 'Expression' } } },
    },
  },
  path => {
    path
      .getChildList('declarations', { filter: true })[0]
      ?.getChild('init', { filter: true })
      ?.copyExpression();
  },
);
