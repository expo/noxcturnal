import { localHelpers } from './local-helpers.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const babelHelpers = require('@babel/helpers');
const runtimePackagePath = require.resolve('@babel/runtime/package.json');
const runtimeRoot = dirname(runtimePackagePath);
const runtimePackage = JSON.parse(await readFile(runtimePackagePath, 'utf8'));
const check = process.argv.includes('--check');

// Only the contiguous import prologue is eager. Matching individual lines
// could hoist an unindented require from inside a function.
function linkDependencies(name, source) {
  const dependencies = [];
  const linked = source.replace(
    /var (\w+) = require\("\.\/(\w+)\.js"\)(\["default"\])?;\s*/gy,
    (_, binding, dependency, access = '') => {
      dependencies.push(dependency);
      return `var ${binding}=__cache.${dependency}${access};\n`;
    },
  );
  assert.doesNotMatch(linked, /\brequire\b/, `${name} has a lazy or unsupported dependency`);
  return { dependencies, source: linked };
}

assert.throws(
  () => linkDependencies('lazy', 'function read() {\nvar dep = require("./dep.js");\n}'),
  /lazy or unsupported dependency/,
);

// Insertion after dependencies gives each factory a stable slot and puts the
// map in initialization order. Memoize the full mask with the linked source.
const modules = new Map();
async function loadFactory(name, visiting = new Set()) {
  if (modules.has(name)) return modules.get(name);
  assert(!visiting.has(name), `cyclic Babel runtime helper dependency at ${name}`);
  visiting.add(name);
  const source = await readFile(join(runtimeRoot, 'helpers', `${name}.js`), 'utf8');
  require.resolve(`@babel/runtime/helpers/${name}`);
  assert.doesNotMatch(source, /\b(?:import|export)\s/, `${name} uses an unsupported ESM form`);
  assert.doesNotMatch(source, /\b(?:__moduleKey|__cache)\b/);
  const linked = linkDependencies(name, source);
  let mask = 0n;
  for (const dependency of linked.dependencies) {
    mask |= (await loadFactory(dependency, visiting)).mask;
  }
  visiting.delete(name);
  assert(modules.size < 64, 'inline factory mask exhausted');
  const factory = { ...linked, name, mask: mask | (1n << BigInt(modules.size)) };
  modules.set(name, factory);
  return factory;
}

const compatibilityRoots = new Set([
  'awaitAsyncGenerator',
  'asyncGeneratorDelegate',
  'asyncIterator',
  'wrapAsyncGenerator',
  'asyncToGenerator',
  'defineProperty',
  'extends',
  'objectDestructuringEmpty',
  'objectSpread2',
  'objectWithoutProperties',
  'objectWithoutPropertiesLoose',
  'toPropertyKey',
  'classPrivateFieldInitSpec',
  'classPrivateMethodInitSpec',
  'classPrivateFieldGet2',
  'classPrivateFieldSet2',
  'assertClassBrand',
  'toSetter',
  'classPrivateFieldLooseKey',
  'classPrivateFieldLooseBase',
  'superPropGet',
  'superPropSet',
  'readOnlyError',
  'writeOnlyError',
  'checkInRHS',
  'taggedTemplateLiteral',
  'toArray',
  'setFunctionName',
  'usingCtx',
]);

// A single Babel export needs neither a holder object nor a forwarding function.
function callable(root, binding) {
  return {
    roots: [root],
    binding,
    directRuntime: `var ${binding}=require("@babel/runtime/helpers/${root}");`,
  };
}

const adapterBundles = {
  INLINE_FOR_OF_HELPER: {
    roots: ['createForOfIteratorHelper'],
    binding: '_createForOfIteratorHelper',
    directInline() {
      // Use callable runtime functions directly instead of a module-loader adapter.
      const dependencies = ['arrayLikeToArray', 'unsupportedIterableToArray'];
      assert.deepEqual(modules.get('createForOfIteratorHelper').dependencies, [
        'unsupportedIterableToArray',
      ]);
      assert.deepEqual(modules.get('unsupportedIterableToArray').dependencies, [
        'arrayLikeToArray',
      ]);
      assert.deepEqual(modules.get('arrayLikeToArray').dependencies, []);
      const declarations = dependencies
        .map(name => `var ${name}=${require(`@babel/runtime/helpers/${name}`).toString()};`)
        .join('');
      return generatedDirectFragment(
        `var _createForOfIteratorHelper=(function(){${declarations}return ${require('@babel/runtime/helpers/createForOfIteratorHelper').toString()};})();`,
      );
    },
    directRuntime:
      'var _createForOfIteratorHelper=require("@babel/runtime/helpers/createForOfIteratorHelper");',
  },
  INLINE_EXTENDS_HELPER: {
    roots: ['extends'],
    binding: '_extends',
    directInline() {
      // Remove CommonJS self-export bookkeeping from the callable declaration.
      const source = require('@babel/runtime/helpers/extends')
        .toString()
        .replace('return module.exports = _extends =', 'return _extends =')
        .replace(
          ', module.exports.__esModule = true, module.exports["default"] = module.exports, _extends.apply',
          ', _extends.apply',
        );
      return generatedDirectFragment(source);
    },
    directRuntime: 'var _extends=require("@babel/runtime/helpers/extends");',
  },
  INLINE_READ_ONLY_ERROR_HELPER: {
    roots: ['readOnlyError'],
    binding: '_readOnlyError',
    directInline: () =>
      generatedDirectFragment(require('@babel/runtime/helpers/readOnlyError').toString()),
    directRuntime: 'var _readOnlyError=require("@babel/runtime/helpers/readOnlyError");',
  },
  INLINE_TO_PROPERTY_KEY_HELPER: callable('toPropertyKey', '_toPropertyKey'),
  INLINE_DESTRUCTURING_ITER_HELPER: callable('slicedToArray', '_slicedToArray'),
  INLINE_DESTRUCTURING_OBJECT_HELPER: {
    roots: ['objectDestructuringEmpty'],
    binding: '_objectDestructuringEmpty2',
    adapter:
      'function _objectDestructuringEmpty(value){_objectDestructuringEmpty2.objectDestructuringEmpty(value);return value}',
  },
  INLINE_DESTRUCTURING_REST_HELPER: callable('objectWithoutProperties', '_objectWithoutProperties'),
  INLINE_DESTRUCTURING_LOOSE_REST_HELPER: callable(
    'objectWithoutPropertiesLoose',
    '_objectWithoutProperties',
  ),
  INLINE_CLASS_CONSTRUCT_HELPER: callable('construct', '_construct'),
  INLINE_CLASS_CONSTRUCT_ASSERT_HELPER: {
    roots: ['construct', 'assertThisInitialized'],
    binding: '_construct2',
    adapter:
      'function _construct(S,args,D){return _construct2.construct(S,args,D)}_construct.assert=_construct2.assertThisInitialized;',
  },
  INLINE_CLASS_SUPER_GET_HELPER: callable('get', '_get'),
  // Preserve a super reference across assignment patterns and suspension. Babel
  // owns get/set semantics; the accessor adapter exposes an assignable target.
  INLINE_CLASS_SUPER_REFERENCE_HELPER: {
    roots: ['get', 'set'],
    binding: '_superReference2',
    adapter:
      'function _get(base,key,receiver){return _superReference2.get(base,key,receiver)}function _superReference(base,key,receiver){return {get value(){return _superReference2.get(base,key,receiver)},set value(value){_superReference2.set(base,key,value,receiver,true)}}}_superReference.set=function(base,key,receiver,value){return _superReference2.set(base,key,value,receiver,true)};',
  },
  INLINE_CLASS_SUPER_GET_SET_HELPER: {
    roots: ['get', 'set'],
    binding: '_superReference2',
    adapter:
      'function _get(base,key,receiver){return _superReference2.get(base,key,receiver)}var _superReference={set:function(base,key,receiver,value){return _superReference2.set(base,key,value,receiver,true)}};',
  },
  INLINE_CLASS_SUPER_SET_HELPER: {
    roots: ['set'],
    binding: '_superReference2',
    adapter:
      'var _superReference={set:function(base,key,receiver,value){return _superReference2.set(base,key,value,receiver,true)}};',
  },
  INLINE_CLASS_PRIVATE_KEY_HELPER: callable(
    'classPrivateFieldLooseKey',
    '_classPrivateFieldLooseKey',
  ),
  INLINE_DESTRUCTURING_ALL_HELPER: callable('toConsumableArray', '_toConsumableArray'),
  INLINE_CLASS_PRIVATE_HELPERS: {
    roots: ['classPrivateFieldLooseBase', 'classPrivateFieldLooseKey'],
    binding: '_classPrivateFieldLooseBase2',
    adapter:
      'function _classPrivateFieldLooseBase(receiver,key,optional){if(optional&&(receiver===null||receiver===void 0))return receiver;return _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(receiver,key)}',
  },
  INLINE_CLASS_PRIVATE_IN_HELPER: callable('checkInRHS', '_checkInRHS'),
  INLINE_REGEXP_NAMED_CAPTURE_HELPER: callable('wrapRegExp', '_wrapRegExp'),
};
for (const { roots } of Object.values(adapterBundles)) {
  for (const root of roots) compatibilityRoots.add(root);
}

const compatibility = [...compatibilityRoots].sort().map(name => {
  assert(babelHelpers.list.includes(name), `${name} is not a public Babel helper`);
  assert(!babelHelpers.isInternal(name), `${name} is an internal Babel helper`);
  const minVersion = babelHelpers.minVersion(name);
  assert.match(minVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  require.resolve(`@babel/runtime/helpers/${name}`);
  return { name, minVersion };
});
// Keep public roots and transitive factories in separate ordinal spaces.
// Every request contributes two precomputed masks, including its full closure.
assert(compatibility.length <= 64, 'inline helper mask exhausted');
const rootBits = new Map();
for (const [ordinal, root] of compatibility.entries()) {
  root.mask = (await loadFactory(root.name)).mask;
  rootBits.set(root.name, 1n << BigInt(ordinal));
}
const rootMask = roots => roots.reduce((bits, name) => bits | rootBits.get(name), 0n);

const generated = {};
for (const [name, { roots, binding, adapter, directInline, directRuntime }] of Object.entries(
  adapterBundles,
)) {
  // The registry is a generated free reference, resolved after all passes have
  // reserved their bindings. Only the adapter's own identifiers are renamed.
  if (!adapter) assert.equal(roots.length, 1);
  const reference = adapter ? '__registry' : `__registry.${roots[0]}`;
  generated[name] = generatedDirectFragment(`var ${binding}=${reference};${adapter ?? ''}`, true);
  if (directInline) generated[name + '_DIRECT'] = directInline();
  if (directRuntime) {
    generated[`${name}_RUNTIME`] = generatedDirectFragment(directRuntime);
  } else {
    const runtimeObject = roots
      .map(
        helper =>
          `${JSON.stringify(helper)}:require(${JSON.stringify(`@babel/runtime/helpers/${helper}`)})`,
      )
      .join(',');
    generated[`${name}_RUNTIME`] = generatedDirectFragment(
      `var ${binding}={${runtimeObject}};${adapter}`,
      true,
    );
  }
}

const factories = Array.from(modules.values(), ({ name, source }) => {
  // Factories run once in dependency order. Self-replacing helpers write
  // directly to their slot, so no per-module object or runtime loader is needed.
  const epilogue = source.match(/^module\.exports = [^\n]+;\s*$/m);
  assert(epilogue, name);
  // Use a named property for updates inside hot helper calls. Hermes can
  // cache these accesses. Only the once-per-factory export uses a dynamic key.
  const body =
    source.slice(0, epilogue.index).replaceAll('module.exports', `__cache.${name}`) +
    epilogue[0].replaceAll('module.exports', '__cache[__moduleKey]');
  assert.equal(epilogue.index + epilogue[0].length, source.length, name);
  const code = transformSync(`var factory=function(__cache,__moduleKey){${body}}`, {
    minify: true,
    charset: 'ascii',
    target: 'es2018',
    supported: { 'template-literal': false },
    legalComments: 'inline',
  }).code.trim();
  assert.match(code, /^var factory=function\(.*;$/);
  assert.doesNotMatch(code, /\brequire\s*\(|\bexports\b/);
  const expression = code.slice('var factory='.length, -1);
  return { code, invocation: `(${expression})(c,"${name}");` };
});
// Exercise the exact cache semantics, including self-replacing exports.
const registryPrefix = '(()=>{var c={__proto__:null};';
const registryMiddle = 'return{';
const registrySuffix = '}})()';
function instantiate(roots) {
  const required = roots.reduce((bits, root) => bits | root.mask, 0n);
  const source =
    registryPrefix +
    factories
      .filter((_, i) => required & (1n << BigInt(i)))
      .map(f => f.invocation)
      .join('') +
    registryMiddle +
    roots.map(r => r.name + ':c.' + r.name).join(',') +
    registrySuffix;
  return Function('"use strict";return ' + source)();
}
const registry = instantiate(compatibility);
for (const root of compatibility) {
  assert.equal(typeof instantiate([root])[root.name], 'function', root.name);
  assert.equal(typeof registry[root.name], 'function', root.name);
}

function generatedDirectFragment(source, minifyIdentifiers = false) {
  const code = transformSync(source, {
    charset: 'ascii',
    legalComments: 'inline',
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers,
    target: 'es2018',
  }).code.trim();
  return { code };
}

function materializeGeneratedFunction(name, binding) {
  return Function(
    '__registry',
    `"use strict";${(generated[name + '_DIRECT'] ?? generated[name]).code};return ${binding}`,
  )(registry);
}

{
  const inlineExtends = materializeGeneratedFunction('INLINE_EXTENDS_HELPER', '_extends');
  const runtimeExtends = require('@babel/runtime/helpers/extends');
  for (const implementation of [inlineExtends, runtimeExtends]) {
    const symbol = Symbol('key');
    const target = {};
    assert.equal(implementation(target, { value: 1, [symbol]: 2 }), target);
    assert.deepEqual(target, { value: 1, [symbol]: 2 });
  }

  const inlineReadOnly = materializeGeneratedFunction(
    'INLINE_READ_ONLY_ERROR_HELPER',
    '_readOnlyError',
  );
  const runtimeReadOnly = require('@babel/runtime/helpers/readOnlyError');
  for (const implementation of [inlineReadOnly, runtimeReadOnly]) {
    assert.throws(() => implementation('value'), {
      name: 'TypeError',
      message: '"value" is read-only',
    });
  }

  const inlinePropertyKey = materializeGeneratedFunction(
    'INLINE_TO_PROPERTY_KEY_HELPER',
    '_toPropertyKey',
  );
  const runtimePropertyKey = require('@babel/runtime/helpers/toPropertyKey');
  const symbol = Symbol('property');
  for (const implementation of [inlinePropertyKey, runtimePropertyKey]) {
    assert.equal(implementation({ [Symbol.toPrimitive]: () => symbol }), symbol);
    assert.equal(implementation({ [Symbol.toPrimitive]: () => 7 }), '7');
    assert.match(
      implementation({ [Symbol.toPrimitive]: () => function callable() {} }),
      /function callable/,
    );
    assert.throws(
      () => implementation({ [Symbol.toPrimitive]: () => ({}) }),
      /@@toPrimitive must return a primitive value/,
    );
  }
}

// Parse each fragment once and return all metadata in one Cargo invocation.
const locals = Object.entries(localHelpers).map(([kind, spec]) => ({
  kind,
  ...spec,
  code: transformSync(spec.source, {
    minify: true,
    target: 'es2018',
    charset: 'ascii',
  }).code.trim(),
}));
const compactLocals = locals.map(({ code }) => ({ code }));
const fragments = [...Object.values(generated), ...factories, ...locals, ...compactLocals];
const metadata = JSON.parse(
  execFileSync('cargo', ['run', '--quiet', '--bin', 'format_inline_helper'], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify(fragments.map(value => value.source ?? value.code)),
  }),
);
assert.equal(metadata.length, fragments.length, 'helper metadata must cover every fragment');
const adaptedFragments = new Set(Object.keys(adapterBundles).map(name => generated[name]));
for (const [index, value] of fragments.entries()) {
  const { prettyCode, bindings, globals } = metadata[index];
  if (adaptedFragments.has(value)) assert(globals.includes('__registry'));
  value.globals = adaptedFragments.has(value)
    ? globals.filter(name => name !== '__registry')
    : globals;
  if (!factories.includes(value)) {
    value.prettyCode = prettyCode;
    value.bindings = bindings;
  }
}
for (const [i, local] of locals.entries()) {
  const compact = metadata[fragments.indexOf(compactLocals[i])];
  assert.deepEqual(compact.bindings, local.bindings, local.kind);
  assert.deepEqual(compact.globals, local.globals, local.kind);
}
const rustNames = names => `&[${names.map(name => JSON.stringify(name)).join(',')}]`;

function rustSource({ code, prettyCode, bindings, globals }) {
  return `GeneratedSource { compact:r#"${code}"#, pretty:r#"${prettyCode}"#,
    bindings:${rustNames(bindings)}, globals:${rustNames(globals)} }`;
}

const rustUnformatted = [
  '// @generated by scripts/generate-inline-helpers.mjs from @babel/runtime.',
  '// Do not edit by hand.',
  'use crate::preflight::helpers::GeneratedHelperFragment;',
  'use crate::preflight::helpers::GeneratedHelperCompatibility;',
  'use crate::preflight::helpers::{GeneratedFactory,GeneratedSource};',
  'use crate::preflight::helpers::CustomHelperSpec;',
  `#[derive(Clone,Copy)] pub(crate) enum CustomHelper { ${locals.map(l => l.kind).join(',')} }`,
  `#[cfg(test)] pub(crate) const LOCAL_HELPERS: &[CustomHelper] = &[${locals.map(l => 'CustomHelper::' + l.kind).join(',')}];`,
  `pub(crate) const fn custom_helper_spec(helper:CustomHelper)->CustomHelperSpec {match helper {
    ${locals
      .map(({ kind, owner, rationale, test, code, prettyCode, bindings, globals }) => {
        assert.equal(bindings.length, 1, kind);
        return `CustomHelper::${kind}=>CustomHelperSpec{name:${JSON.stringify(bindings[0])},owner:${JSON.stringify(owner)},rationale:${JSON.stringify(rationale)}, behavioral_tests:&[${JSON.stringify(test)}],compact:r#"${code}"#,pretty:r#"${prettyCode}"#,globals:${rustNames(globals)}}`;
      })
      .join(',')}
  }}`,
  `pub static BABEL_HELPER_COMPATIBILITY: &[GeneratedHelperCompatibility] = &[${compatibility
    .map(
      ({ name, minVersion, mask }, ordinal) =>
        `GeneratedHelperCompatibility { ordinal: ${ordinal}, factories: ${mask}, name: ${JSON.stringify(name)}, runtime_path: ${JSON.stringify(name)}, min_version: ${JSON.stringify(minVersion)}, export_shape: "default" }`,
    )
    .join(',')}];`,
  `pub const REGISTRY_PREFIX:&str=${JSON.stringify(registryPrefix)};
    pub const REGISTRY_MIDDLE:&str=${JSON.stringify(registryMiddle)};
    pub const REGISTRY_SUFFIX:&str=${JSON.stringify(registrySuffix)};`,
  `pub static FACTORIES:&[GeneratedFactory]=&[${factories.map(({ invocation, globals }) => `GeneratedFactory{source:r#"${invocation}"#,globals:${rustNames(globals)}}`).join(',')}];`,
  ...Object.entries(adapterBundles).map(([name, { roots }]) => {
    const inline = generated[name],
      runtime = generated[name + '_RUNTIME'],
      direct = generated[name + '_DIRECT'];
    assert.deepEqual(inline.bindings, runtime.bindings, name);
    if (direct) assert.deepEqual(inline.bindings, direct.bindings, name);
    return `pub static ${name}_DESCRIPTOR: GeneratedHelperFragment = GeneratedHelperFragment {
      roots:${rootMask(roots)}, babel_dependencies:${rustNames(roots)},
      direct:${direct ? `Some(${rustSource(direct)})` : 'None'},
      inline:${rustSource(inline)}, runtime:${rustSource(runtime)}
    };`;
  }),
  '',
].join('\n');
const rust = execFileSync('rustfmt', ['--edition', '2024', '--emit', 'stdout'], {
  cwd: root,
  encoding: 'utf8',
  input: rustUnformatted,
});
const destination = join(root, 'src/generated/inline_helpers.rs');
if (check) {
  assert.equal(
    await readFile(destination, 'utf8'),
    rust,
    `${destination} is stale; run pnpm codegen`,
  );
} else {
  await writeFile(destination, rust);
}
