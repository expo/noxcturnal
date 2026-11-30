import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor as defineVisitorTop,
  isExpression,
  isNodeType,
  isStatement,
  isStatementType,
  type EditEffect,
  type NativeNodePath,
  type NodeOfType,
  type QueryRequest,
} from '../index';

const captureQueries: QueryRequest = {
  captures: [
    { functionId: 1 },
    { functionId: 2, programBindings: true },
    { functionId: 3, programBindings: false },
    // @ts-expect-error Capture filters accept booleans only.
    { functionId: 4, programBindings: 'program' },
  ],
};
void captureQueries;

const typedVisitor = defineNativePlugin({
  name: 'typed-visitor',
  visitors: [
    defineVisitorTop('Identifier', { fields: ['name'] }, path => {
      path.node.name.toUpperCase();
      path.context.prependToProgram(path.getSource());
      path.context.appendToProgram(path.context.code.template`consume(${path.getSource()});`);
      // @ts-expect-error Program insertions require provenance-aware Code.
      path.context.prependToProgram(1);
      // @ts-expect-error Identifier contracts do not expose literal values.
      path.node.value;
    }),
    defineVisitorTop(
      'StringLiteral',
      { fields: ['value'] },
      {
        exit(path) {
          path.node.value.toUpperCase();
          // @ts-expect-error String literal values are not numbers.
          path.node.value.toFixed();
        },
      },
    ),
    defineVisitorTop('FunctionDeclaration', { fields: ['bodyStart'] }, path => {
      // Declarations without bodies (overload signatures) carry no bodyStart.
      path.node.bodyStart?.toFixed();
      // @ts-expect-error bodyStart is number | undefined, never a string.
      path.node.bodyStart?.toUpperCase();
    }),
    defineVisitorTop('ArrowFunctionExpression', { fields: ['bodyStart'] }, path => {
      // Arrow functions always carry a body, so bodyStart is required.
      path.node.bodyStart.toFixed();
    }),
    defineVisitorTop('Identifier|StringLiteral', {}, path => {
      path.node.type.toUpperCase();
    }),
  ],
});

defineVisitorTop(
  'VariableDeclaration',
  {
    where: {
      // @ts-expect-error Scalar predicates must use a supported declarative operation.
      kind: { matches: /const/ },
    },
  },
  () => {},
);
defineVisitorTop(
  'Identifier',
  {
    // @ts-expect-error Unknown control-flow capabilities should be rejected.
    controlFlow: ['pause'],
  },
  () => {},
);

const analyzed = defineNativePlugin<undefined, undefined, { count: number }>({
  name: 'analyzed',
  analyze() {
    return { status: 'supported', analysis: { count: 1 } };
  },
  apply(_context, analysis) {
    analysis.count.toFixed();
    // @ts-expect-error The analysis type is preserved into apply.
    analysis.missing;
  },
});

const inferredAnalysis = defineNativePlugin({
  name: 'inferred-analysis',
  analyze() {
    return { status: 'supported', analysis: { enabled: true } } as const;
  },
  apply(_context, analysis) {
    analysis.enabled;
  },
});
void inferredAnalysis;

const configured = defineNativePlugin<undefined, { mode: 'development' | 'production' }>({
  name: 'configured',
});
configured.withOptions({ mode: 'production' });
// @ts-expect-error Invalid plugin options should be rejected.
configured.withOptions({ mode: 'preview' });

const pipeline = defineNativePipeline({
  phases: [
    {
      name: 'transform',
      plugins: [typedVisitor, analyzed, configured.withOptions({ mode: 'development' })],
    },
  ],
});
pipeline.phases[0].plugins;

declare const path: NativeNodePath;
if (path.is('Identifier')) {
  const identifier: NodeOfType<'Identifier'> = path.node;
  identifier.name;
}
const effect: EditEffect = 'text-only';
void effect;
path.id.toFixed();
path.start.toFixed();
path.snapshot({ fields: ['name'], ancestry: 'parent' });
// @ts-expect-error Snapshot ancestry must be bounded.
path.snapshot({ ancestry: 'all' });
// @ts-expect-error Unknown concrete node types should be rejected by path.is.
path.is('Identifer');

declare const nodeLike: { readonly type: string; readonly retained: boolean };
if (isStatement(nodeLike)) {
  const statementType: import('../generated/event-schema').NativeRouteTypes['Statement'] =
    nodeLike.type;
  nodeLike.retained;
  void statementType;
}
if (isExpression(nodeLike)) nodeLike.retained;
isStatementType(nodeLike.type);
if (isNodeType(nodeLike, 'Statement')) {
  const statementType: import('../generated/event-schema').NativeRouteTypes['Statement'] =
    nodeLike.type;
  void statementType;
}
isNodeType(nodeLike, 'Identifier');
// @ts-expect-error Predicate-specialized routes cannot be decided from node.type alone.
isNodeType(nodeLike, 'ReferencedIdentifier');

// ---------------------------------------------------------------------------
// Typed per-visitor contracts
// ---------------------------------------------------------------------------
import { defineVisitor, parameter, type DefinedVisitor } from '../index';

interface BlockState {
  renamed: number;
}

// Declared fields are visible and typed; undeclared fields are TypeScript errors.
defineVisitor('Identifier', { fields: ['name'] }, path => {
  path.node.name.toUpperCase();
  path.node.start.toFixed();
  // @ts-expect-error `binding` was not declared in the contract.
  path.node.binding;
  // @ts-expect-error capability methods require declarations.
  path.skip();
  // @ts-expect-error scope requires `scope: true`.
  path.scope;
  // @ts-expect-error ancestry requires a declaration.
  path.parentPath;
  // @ts-expect-error children require a declaration.
  path.getChildList('declarations', { filter: true });
  // @ts-expect-error comment reads require an exact relation declaration.
  path.getComments('inner');
  path.replaceWith('renamed');
  path.getSource();
});

defineVisitor('ImportExpression', { comments: 'inner' }, path => {
  const comment = path.getComments('inner')[0];
  comment.kind satisfies 'line' | 'block';
  comment.value.toUpperCase();
  comment.start.toFixed();
  comment.end.toFixed();
});
defineVisitor('ImportExpression', { fields: ['staticArgument'] }, path => {
  path.node.staticArgument?.toUpperCase();
});
defineVisitor('ImportExpression', {}, path => {
  // @ts-expect-error static import spelling is pay-for-play.
  path.node.staticArgument;
});

defineVisitor(
  'ImportExpression',
  {
    // @ts-expect-error only range-based inner association is supported.
    comments: 'leading',
  },
  () => {},
);

// Match-only predicate fields are not callback-visible.
defineVisitor('VariableDeclaration', { where: { kind: { equals: 'const' } } }, path => {
  // @ts-expect-error `kind` was used for native matching but not transferred.
  path.node.kind;
});

// Wrong fields for a known route are rejected.
defineVisitor(
  'Identifier',
  {
    // @ts-expect-error `value` is not an Identifier field.
    fields: ['value'],
  },
  () => {},
);

// Capabilities unlock their exact methods.
defineVisitor(
  'VariableDeclaration',
  {
    fields: ['kind'],
    scope: true,
    ancestry: { mode: 'findParent' },
    children: { declarations: { route: 'VariableDeclarator', fields: ['kind'] } },
    controlFlow: ['skip', 'nested-traverse'],
  },
  (path, state: BlockState) => {
    path.node.kind;
    path.scope.getBinding('value');
    path.parentPath;
    path.findParent(() => true);
    // @ts-expect-error `functionParent` mode was not declared.
    path.getFunctionParent();
    path.skip();
    // @ts-expect-error `stop` was not declared.
    path.stop();
    path.traverse([defineVisitor('Function', {}, () => {})]);
    const declarator = path.getChildList('declarations', { filter: true })[0];
    declarator?.node;
    // @ts-expect-error undeclared child role.
    path.getChildList('id', { filter: true });
    state.renamed++;
  },
);

// State flows from the annotated handler parameter into the plugin definition.
const stateful: DefinedVisitor<BlockState> = defineVisitor(
  'Identifier',
  { fields: ['name'] },
  (_path, state: BlockState) => {
    state.renamed++;
  },
);
defineNativePlugin({
  name: 'stateful',
  visitors: [stateful],
  createState: (): BlockState => ({ renamed: 0 }),
});
// Stateless visitors compose into stateful plugins.
defineNativePlugin({
  name: 'compose',
  visitors: [stateful, defineVisitor('StringLiteral', {}, () => {})],
  createState: (): BlockState => ({ renamed: 0 }),
});
defineNativePlugin({
  name: 'state-mismatch',
  visitors: [stateful],
  // @ts-expect-error visitor state must match the plugin state.
  createState: () => ({ other: true }),
});

// Predicate values may be declared as bound parameters.
defineVisitor(
  'Identifier',
  { fields: ['name'], where: { name: { oneOf: parameter('names') } } },
  () => {},
);
defineVisitor(
  'Identifier',
  { fields: ['name'], where: { name: { equals: parameter('name') } } },
  () => {},
);
// A parameter stands for the value, never for the operator or the matched field.
defineVisitor(
  'Identifier',
  {
    // @ts-expect-error a predicate parameter is not itself a predicate.
    where: { name: parameter('name') },
  },
  () => {},
);
const parameterised = defineNativePlugin({
  name: 'parameterised',
  visitors: [
    defineVisitor(
      'Identifier',
      { fields: ['name'], where: { name: { oneOf: parameter('names') } } },
      () => {},
    ),
  ],
});
parameterised.withParameters({ names: ['__DEV__'] });
// @ts-expect-error parameter values are scalars or lists of scalars.
parameterised.withParameters({ names: { nested: true } });

// Unknown routes are rejected.
defineVisitor(
  // @ts-expect-error unknown route name.
  'Identifer',
  {},
  () => {},
);

// Plugin contracts narrow metadata keys for lifecycle hooks.
defineNativePlugin({
  name: 'contracted',
  contract: {
    metadata: { writes: ['dependencies'], reads: ['module-kind'] },
  },
  post(context) {
    context.metadata.set('dependencies', []);
    context.metadata.get('module-kind');
    context.metadata.get('dependencies');
    // @ts-expect-error undeclared metadata write key.
    context.metadata.set('other', 1);
    // @ts-expect-error undeclared metadata read key.
    context.metadata.get('other');
  },
});
// Without a contract, metadata keys stay open.
defineNativePlugin({
  name: 'uncontracted',
  post(context) {
    context.metadata.set('anything', 1);
  },
});

// ---------------------------------------------------------------------------
// Tightened contract typings (PLAN_TYPED_CONTRACT_TIGHTENING.md)
// ---------------------------------------------------------------------------

// P1 — predicate keys are route-narrowed.
defineVisitor(
  'VariableDeclaration',
  {
    where: {
      // @ts-expect-error `name` is not a VariableDeclaration predicate field.
      name: { equals: 'x' },
    },
  },
  () => {},
);
// Alias predicates keep runtime intersection semantics: the `Function` alias
// admits only fields ArrowFunctionExpression also supports.
defineVisitor('Function', { where: { async: { equals: true } } }, () => {});
defineVisitor(
  'Function',
  {
    where: {
      // @ts-expect-error `name` is not valid across the Function alias expansion.
      name: { present: true },
    },
  },
  () => {},
);

// P2 — predicate values are typed by the field's wire value.
defineVisitor(
  'VariableDeclaration',
  {
    where: {
      // @ts-expect-error `kind` is a VariableDeclarationKind, not a number.
      kind: { equals: 42 },
    },
  },
  () => {},
);
defineVisitor(
  'VariableDeclaration',
  {
    where: {
      // @ts-expect-error `kind` only carries declaration kinds.
      kind: { equals: 'nonsense' },
    },
  },
  () => {},
);
defineVisitor('VariableDeclaration', { where: { kind: { oneOf: ['let', 'const'] } } }, () => {});
defineVisitor(
  'VariableDeclaration',
  {
    where: {
      // @ts-expect-error oneOf values are typed like equals values.
      kind: { oneOf: ['let', 'sideways'] },
    },
  },
  () => {},
);

// P3 — declared payload fields carry generated value types.
defineVisitor('VariableDeclaration', { fields: ['kind', 'declarationCount'] }, path => {
  const kind: 'var' | 'let' | 'const' | 'using' | 'await using' = path.node.kind;
  void kind;
  path.node.declarationCount.toFixed();
  // @ts-expect-error `kind` is not a number.
  path.node.kind.toFixed();
});
defineVisitor('ImportDeclaration', { fields: ['source', 'importKind'] }, path => {
  path.node.source.toUpperCase();
  const importKind: 'value' | 'type' = path.node.importKind;
  void importKind;
});
// ReferencedIdentifier narrows: the implicit global predicate makes it required.
defineVisitor('ReferencedIdentifier', { fields: ['global', 'name'] }, path => {
  const global: boolean = path.node.global;
  void global;
  // @ts-expect-error `binding` never appears on referenced identifiers.
  path.node.binding;
});
defineVisitor('ReferencedIdentifier', { fields: ['memberWrite'] }, path => {
  const memberWrite: boolean = path.node.memberWrite;
  void memberWrite;
});
// Collapsed function keys narrow nodeKind to their own literal.
defineVisitor('FunctionDeclaration', { fields: ['nodeKind'] }, path => {
  const nodeKind: 'FunctionDeclaration' = path.node.nodeKind;
  void nodeKind;
});

// P4 — children are validated: role names, role↔route agreement, child fields.
defineVisitor(
  'VariableDeclaration',
  {
    children: {
      // @ts-expect-error `nonsenseRole` is not a VariableDeclaration child role.
      nonsenseRole: { route: 'VariableDeclarator' },
    },
  },
  () => {},
);
defineVisitor(
  'VariableDeclaration',
  {
    children: {
      // @ts-expect-error `declarations` delivers VariableDeclarator, not Identifier.
      declarations: { route: 'Identifier' },
    },
  },
  () => {},
);
defineVisitor(
  'VariableDeclaration',
  {
    children: {
      declarations: {
        route: 'VariableDeclarator',
        // @ts-expect-error `calleeName` is not a VariableDeclarator field.
        fields: ['calleeName'],
      },
    },
  },
  () => {},
);
// Child cardinality steers getChild/getChildList.
defineVisitor(
  'VariableDeclaration',
  { children: { declarations: { route: 'VariableDeclarator', fields: ['kind'] } } },
  path => {
    path.getChildList('declarations', { filter: true })[0]?.node.kind;
    // @ts-expect-error `declarations` is a list role.
    path.getChild('declarations', { filter: true });
  },
);
defineVisitor('VariableDeclarator', { children: { init: { route: 'Expression' } } }, path => {
  path.getChild('init', { filter: true });
  // @ts-expect-error a named child does not authorize its sibling role.
  path.getChild('id', { filter: true });
  // @ts-expect-error `init` is a single-node role.
  path.getChildList('init', { filter: true });
});

// Wildcard enumeration retains the wildcard entry's fields and child contract,
// including recursively nested wildcards.
defineVisitor(
  'VariableDeclaration',
  {
    scope: true,
    comments: 'inner',
    children: {
      '*': {
        route: 'VariableDeclarator',
        fields: ['kind'],
        children: {
          id: { route: 'Identifier|ObjectPattern|ArrayPattern', fields: ['name'] },
          '*': {
            route: 'Identifier|ObjectPattern|ArrayPattern|Expression',
            children: { '*': { route: '*', fields: ['name'] } },
          },
        },
      },
    },
  },
  path => {
    path.getComments('inner');
    const declarator = path.getChildren({ filter: true })[0]!;
    declarator.node.kind;
    declarator.scope;
    declarator.getChild('id', { filter: true });
    declarator.getChildren({ filter: true })[0]?.getChildren({ filter: true })[0]?.node.name;
    // @ts-expect-error the wildcard child did not declare this sibling role.
    declarator.getChild('init', { filter: true });
    // @ts-expect-error child paths never inherit visitor-route comment access.
    declarator.getComments('inner');
  },
);
defineVisitor('VariableDeclaration', {}, path => {
  // @ts-expect-error enumeration requires an explicit wildcard entry.
  path.getChildren({ filter: true });
});
defineVisitor('Program', { children: { '*': { route: 'Statement' } } }, path => {
  const child = path.getChildren({ filter: true })[0]!;
  // @ts-expect-error child scope requires scope capability on the owner.
  child.scope;
  // @ts-expect-error child ancestry requires ancestry capability on the owner.
  child.parentPath;
  // @ts-expect-error child control flow requires capability on the owner.
  child.skip();
});
defineVisitor(
  'Program',
  {
    children: {
      '*': {
        route: 'VariableDeclaration|Function',
        children: { body: { route: 'FunctionBody' } },
      },
    },
  },
  path => {
    const child = path.getChildren({ filter: true })[0];
    if (child?.node.type === 'Function') child.getChild('body', { filter: true });
    if (child?.is('VariableDeclaration')) child.node.type satisfies 'VariableDeclaration';
    // @ts-expect-error narrowing never grants an undeclared sibling role.
    child?.getChildList('params', { filter: true });
  },
);

// P5 — every composite segment is validated.
defineVisitor(
  // @ts-expect-error `Garbage` is not a route.
  'Identifier|Garbage',
  {},
  () => {},
);
defineVisitor(
  'VariableDeclarator',
  {
    children: {
      // @ts-expect-error every segment of a child route is validated recursively.
      init: { route: 'Identifier|Garbage' },
    },
  },
  () => {},
);
defineVisitor(
  'VariableDeclarator',
  {
    children: {
      // @ts-expect-error wildcard child contracts still validate every route segment.
      '*': { route: 'Identifier|Garbage' },
    },
  },
  () => {},
);
// Composite nodes discriminate on their `type` literal.
defineVisitor('Identifier|StringLiteral', { fields: ['name', 'value'] }, path => {
  if (path.node.type === 'Identifier') path.node.name.toUpperCase();
  if (path.is('StringLiteral')) path.node.value.toUpperCase();
  // @ts-expect-error `is` only accepts types in the composite expansion.
  path.is('NumericLiteral');
});

// P6 — alias routes only accept fields their expansion can deliver.
defineVisitor(
  'Expression',
  {
    // @ts-expect-error `declarationCount` never occurs on expression nodes.
    fields: ['declarationCount'],
  },
  () => {},
);
defineVisitor('Expression', { fields: ['calleeName'] }, path => {
  // Union semantics: only CallExpression/NewExpression events carry it.
  path.node.calleeName?.toUpperCase();
});

// P7 — derived paths keep the owner's declared capabilities.
defineVisitor('VariableDeclaration', { ancestry: { mode: 'findParent' } }, path => {
  const parent = path.parentPath;
  parent?.getSource();
  // @ts-expect-error scope was not declared, so ancestors cannot expose it.
  parent?.scope;
  // @ts-expect-error children were not declared on the owner.
  parent?.getChildList('body', { filter: true });
  path.findParent(ancestor => {
    // @ts-expect-error ancestors carry the owner's capabilities, not more.
    ancestor.scope;
    return ancestor.type === 'Program';
  });
});
defineVisitor('VariableDeclaration', { scope: true, ancestry: { mode: 'programParent' } }, path => {
  // Declared capabilities propagate to derived paths.
  path.parentPath?.scope.getBinding('x');
  path.getProgramParent()?.scope.getBinding('x');
});
defineVisitor(
  'CallExpression',
  {
    fields: ['argumentCount'],
    ancestry: {
      mode: 'findParent',
      routes: {
        VariableDeclarator: { fields: ['bindingName'] },
        AssignmentExpression: { fields: ['targetName'] },
        TryStatement: {
          children: { block: { route: 'BlockStatement' } },
        },
      },
    },
  },
  path => {
    path.findParent(ancestor => {
      if (ancestor.node.type === 'VariableDeclarator') ancestor.node.bindingName?.toUpperCase();
      if (ancestor.node.type === 'AssignmentExpression') ancestor.node.targetName?.toUpperCase();
      // @ts-expect-error Originating visitor fields do not leak onto ancestors.
      ancestor.node.argumentCount;
      if (ancestor.node.type === 'TryStatement')
        ancestor.getChild('block', { filter: true })?.getSource().text();
      return false;
    });
  },
);
defineVisitor(
  'Identifier',
  {
    // @ts-expect-error Ancestry routes cannot contain event-delivery predicates.
    ancestry: { mode: 'findParent', routes: { VariableDeclarator: { where: {} } } },
  },
  () => {},
);

// P8 — traverse requires the state its visitors require.
interface CounterState {
  count: number;
}
const statefulNested = defineVisitor('Identifier', {}, (_path, state: CounterState) => {
  state.count++;
});
const statelessNested = defineVisitor('Identifier', {}, () => {});
defineVisitor('Function', { controlFlow: ['nested-traverse'] }, path => {
  path.traverse([statelessNested]);
  path.traverse([statefulNested], { count: 0 });
  // @ts-expect-error stateful visitors require their state argument.
  path.traverse([statefulNested]);
  // @ts-expect-error the provided state must match the visitors' state.
  path.traverse([statefulNested], { other: true });
});

// Syntax selection is an explicit, typed plugin requirement.
defineNativePlugin({
  name: 'syntax-gated',
  contract: { syntax: { anyOf: ['AsyncFunction', 'GeneratorFunction', 'Super', 'Class'] } },
});
defineNativePlugin({
  name: 'invalid-syntax-feature',
  // @ts-expect-error Syntax features are concrete AST kinds or named function modifiers.
  contract: { syntax: { anyOf: ['async'] } },
});

// Structural matching does not grant hydration capabilities.
defineVisitor({ route: 'VariableDeclaration', parent: { route: 'Program' } }, {}, path => {
  // @ts-expect-error Matching does not authorize ancestor-path access.
  path.parentPath;
});
defineVisitor(
  {
    route: 'AssignmentExpression',
    children: {
      left: {
        route: 'Identifier',
        where: { name: { equals: 'exports' }, global: { equals: true } },
      },
    },
  },
  { fields: ['operator'] },
  path => {
    path.node.operator.toUpperCase();
    // @ts-expect-error Match predicates are not payload fields.
    path.node.name;
    // @ts-expect-error Matching a child does not authorize fetching it.
    path.getChild('left', { filter: true });
  },
);
defineVisitor(
  {
    route: 'CallExpression',
    children: {
      arguments: {
        route: 'Identifier',
        index: 0,
        where: { name: { equals: 'target' } },
      },
    },
  },
  {},
  () => {},
);
defineVisitor(
  // @ts-expect-error Unknown selector roles are rejected.
  { route: 'CallExpression', children: { unknown: { route: 'Identifier' } } },
  {},
  () => {},
);
defineVisitor(
  // @ts-expect-error Single child roles cannot be indexed.
  { route: 'CallExpression', children: { callee: { route: 'Identifier', index: 0 } } },
  {},
  () => {},
);
// @ts-expect-error A literal cannot deliver an identifier field predicate.
defineVisitor({ route: 'StringLiteral', where: { name: { equals: 'x' } } }, {}, () => {});
defineVisitor(
  // @ts-expect-error A child selector must stay within the role's types.
  { route: 'ImportDeclaration', children: { source: { route: 'Identifier' } } },
  {},
  () => {},
);

const targetKind: boolean = Math.random() > 0.5;
defineVisitor(
  {
    route: 'CallExpression',
    children: {
      arguments: targetKind
        ? {
            route: 'Identifier',
            index: 0,
            where: { name: { equals: 'exports' }, global: { equals: true } },
          }
        : {
            route: 'StaticMemberExpression|ComputedMemberExpression',
            index: 0,
            where: { memberPath: { equals: 'module.exports' } },
          },
    },
  },
  { fields: ['argumentCount'] },
  path => {
    path.node.argumentCount?.toFixed();
  },
);

// @ts-expect-error Misspelled relationship keys must not broaden delivery silently.
defineVisitor({ route: 'Identifier', paretn: { route: 'Program' } }, {}, () => {});
// @ts-expect-error Data belongs in the callback contract, not the selector.
defineVisitor({ route: 'Identifier', fields: ['name'] }, {}, () => {});
// @ts-expect-error Nested selectors reject misspelled predicates too.
defineVisitor({ route: 'Identifier', parent: { route: 'Program', wher: {} } }, {}, () => {});
// @ts-expect-error Index applies to a child role, not a root selector.
defineVisitor({ route: 'Identifier', index: 0 }, {}, () => {});

// Existing utility-type consumers and explicit generic arguments remain valid.
const legacyVisitorRoute: Parameters<typeof defineVisitorTop>[0] = 'Identifier';
void legacyVisitorRoute;
defineVisitorTop<'Identifier', { fields: ['name'] }, { seen: string[] }>(
  'Identifier',
  { fields: ['name'] },
  (path, state) => state.seen.push(path.node.name),
);
defineVisitorTop({ route: 'Identifier' }, { fields: ['name'] }, path => {
  const type: 'Identifier' = path.node.type;
  void type;
  path.node.name.toUpperCase();
  // @ts-expect-error Selector routes keep callback types precise.
  path.node.value;
});

// Shared helpers accept capability-narrowed paths without widening their contracts.
defineVisitorTop(
  'ExportNamedDeclaration',
  {
    scope: true,
    children: { declaration: { route: 'Declaration', fields: ['nodeKind'] } },
  },
  path => {
    const shared: import('../index').ScopedNodePath = path;
    shared.scope.getBinding('x');
    const declaration = path.getChild('declaration');
    if (declaration) {
      const view: import('../index').NodePathView = declaration;
      view.sourceText();
    }
  },
);

// Specialized routes retain concrete roles even when their public node type is an alias.
defineVisitorTop(
  'FunctionDeclaration',
  {
    children: { id: { route: 'Identifier', fields: ['name'] } },
  },
  path => {
    path.getChild('id')?.node.name.toUpperCase();
  },
);
defineVisitorTop(
  'Expression',
  {
    children: { arguments: { route: 'Expression|SpreadElement' } },
  },
  path => {
    path.getChildList('arguments');
  },
);

defineVisitorTop(
  'CallExpression',
  {
    children: {
      arguments: { route: 'Identifier', fields: ['name'] },
      callee: { route: 'Identifier', fields: ['name'] },
      '*': { route: 'Identifier', fields: ['name'] },
    },
  },
  path => {
    path.getChildList('arguments', { filter: true })[0].node.name.toUpperCase();
    path.getChild('callee', { filter: true })?.node.name.toUpperCase();
    path.getChildren({ filter: true })[0].node.name.toUpperCase();
    // @ts-expect-error The explicit filtering overload accepts true only.
    path.getChildList('arguments', { filter: false });
    // @ts-expect-error Filtering must be explicitly enabled, not a dynamic boolean.
    path.getChildList('arguments', { filter: Math.random() > 0.5 });
    // Deprecated overloads retain the original source-compatible path types.
    path.getChildList('arguments')[0].node.name.toUpperCase();
    path.getChild('callee')?.node.name.toUpperCase();
    path.get('arguments');
    path.getChildren()[0].node.name.toUpperCase();
    const helper: { getChild(role: 'callee'): { getSource(): unknown } | null } = path;
    helper.getChild('callee');
    ['arguments'] satisfies Parameters<typeof path.getChildList>;
    [] satisfies Parameters<typeof path.getChildren>;
    // @ts-expect-error Filtering accepts a boolean.
    path.getChildList('arguments', { filter: 'yes' });
  },
);

defineVisitorTop(
  'Function',
  {
    children: {
      body: {
        route: 'FunctionBody',
        children: { directives: { route: 'Directive', fields: ['value'] } },
      },
    },
  },
  path => {
    const helper: {
      getChild(role: 'body'): {
        getChildList(
          role: 'directives',
        ): readonly { node: { value?: string; start: number; end: number } }[];
        getSource(): import('../index').SourceFragment;
        sourceText(): string;
      } | null;
    } = path;
    helper.getChild('body')?.getChildList('directives');
    path
      .getChild('body', { filter: true })
      ?.getChildList('directives', { filter: true })[0]
      .node.value.toUpperCase();
  },
);

defineNativePlugin({
  name: 'typed-inspection',
  contract: { inspection: { ImportDeclaration: ['importKind'] } },
});
defineNativePlugin({
  name: 'invalid-inspection',
  // @ts-expect-error ImportDeclaration cannot emit async.
  contract: { inspection: { ImportDeclaration: ['async'] } },
});

defineVisitorTop(
  'ExportDefaultDeclaration',
  {
    children: {
      declaration: {
        route: 'CallExpression',
        unwrap: ['ParenthesizedExpression'],
        children: { callee: { route: 'Identifier', fields: ['name'] } },
      },
    },
  },
  path => {
    path
      .getChild('declaration', { filter: true })
      ?.getChild('callee', { filter: true })
      ?.node.name.toUpperCase();
  },
);
defineVisitorTop(
  'ExportDefaultDeclaration',
  {
    children: {
      declaration: {
        route: 'Identifier',
        fields: ['name'],
        // @ts-expect-error Unwrapping initially supports only the declared parentheses edge.
        unwrap: ['TSAsExpression'],
      },
    },
  },
  () => {},
);

defineVisitorTop(
  'VariableDeclaration',
  {
    declaratorEditing: true,
    children: { declarations: { route: 'VariableDeclarator' } },
  },
  path => path.removeDeclarators(path.getChildList('declarations', { filter: true })),
);
defineVisitorTop('VariableDeclaration', {}, path => {
  // @ts-expect-error Declarator editing is a separately declared capability.
  path.removeDeclarators([]);
});
defineVisitorTop(
  'Program',
  {
    declaratorEditing: true,
    children: {
      body: {
        route: 'VariableDeclaration',
        children: { declarations: { route: 'VariableDeclarator' } },
      },
    },
  },
  path => {
    const declaration = path.getChildList('body', { filter: true })[0];
    declaration.removeDeclarators(declaration.getChildList('declarations', { filter: true }));
  },
);
defineVisitorTop(
  'VariableDeclarator',
  {
    declaratorEditing: true,
    ancestry: { mode: 'findParent', routes: { VariableDeclaration: {} } },
  },
  path => {
    path.findParent(parent => {
      parent.removeDeclarators([]);
      return parent.node.type === 'VariableDeclaration';
    });
  },
);
defineVisitorTop('Program', { children: { body: { route: 'VariableDeclaration' } } }, path => {
  // @ts-expect-error A child inherits only the capabilities its visitor declares.
  path.getChildList('body', { filter: true })[0].removeDeclarators([]);
});
// Compound ownership is runtime metadata, not a published edit option.
type PublishedEditCommand = import('../index').EditCommand;
type PublicOwnershipKeys = Extract<
  keyof PublishedEditCommand,
  'groupParent' | 'groupRange' | 'selfCopy' | 'copyAtStart'
>;
const publicOwnershipKeysRemainAbsent: PublicOwnershipKeys extends never ? true : false = true;
void publicOwnershipKeysRemainAbsent;

defineVisitorTop('FunctionExpression', {}, path => {
  // @ts-expect-error Extraction requires an explicit capability.
  path.planFunctionExtraction();
});
defineVisitorTop('FunctionExpression', { extraction: true }, path => {
  const plan = path.planFunctionExtraction();
  plan.emit({ closure: { parameter: 'captures' } });
  plan.emit({ mode: 'environment', environment: { parameter: 'env' } });
  plan.captures[0].cell;
  // @ts-expect-error Owner installation is not part of snapshot extraction.
  path.installMethods({ methods: [] });
});

defineVisitorTop('FunctionExpression', { extraction: true }, path => {
  const extracted = path
    .planFunctionExtraction()
    .emit({ mode: 'environment', environment: { parameter: 'env' } });
  extracted.instantiate('factory', { captures: [] });
  extracted.instantiate('factory', { homeObject: 'home' });
  // @ts-expect-error Scalar owner installation is not part of live capture transport.
  extracted.installMethod({ factory: 'factory', declaration: 'var factory;' });
});

defineVisitorTop('FunctionExpression', { extraction: true }, path => {
  const plan = path.planFunctionExtraction();
  plan.environmentRequirements.homeObject satisfies boolean;
  plan.environmentRequirements.evaluatedName satisfies boolean;
  const extracted = plan.emit({ mode: 'environment', environment: { parameter: 'env' } });
  extracted.instantiate('factory', { homeObject: 'home', name: 'name' });
  // @ts-expect-error Bulk owner installation belongs to a later prefix.
  path.installMethods({ methods: [] });
  // @ts-expect-error Object normalization belongs to a later prefix.
  path.installMethods({ methods: [], normalize: true });
});
