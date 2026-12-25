import { createRequire } from 'node:module';
import { bench, describe } from 'vitest';
import { native } from '../native/binding';
import { packRouteManifest } from '../protocol/manifest';

const require = createRequire(import.meta.url);
const bindings: [string, typeof native][] = [['current', native]];
if (process.env.NOXCTURNAL_BENCH_BASELINE) {
  bindings.unshift(['baseline', require(process.env.NOXCTURNAL_BENCH_BASELINE)]);
}

function functions(body: string, n = 100) {
  return Array.from({ length: n }, (_, i) => `function f${i}${body}`).join('\n');
}

const plain = functions('(a,b){let x=a+b;return x+1}', 400);
const block = { blockScoping: true };
const mixed = {
  ...block,
  parameters: true,
  forOf: true,
  destructuring: true,
  asyncFunctions: true,
};
const optimize = { constantFolding: true, deadCodeElimination: true };
const cases = [
  ['no guard', plain, block],
  [
    'typed functions',
    functions('(a:number,b:number){return a+b}'),
    { typescript: 'strip', parameters: true, destructuring: true },
    'input.ts',
  ],
  [
    'flat parameters',
    functions('({x},[y]){return x?.v+y}'),
    { parameters: true, destructuring: true, optionalChaining: true },
  ],
  [
    'lexical loop head',
    functions('(items){for(let {x} of items){use(x?.v)}}'),
    { destructuring: true, optionalChaining: true },
  ],
  [
    'escaping completion',
    functions('(xs){outer:for(let i of xs){for(let j of xs){save(()=>[i,j]);break outer}}}'),
    block,
  ],
  ['one direct guard', plain + ';for(const x of x){}', block],
  ['dense direct guards', functions('(){let x=[1];for(const x of x)return x}'), block],
  ['deferred guards', functions('(){for(const x of (save(()=>x),xs))use(x)}'), block],
  ['moved labelled loops', functions('({x},...args){outer:for(let v of args) sink(v,x)}'), mixed],
  [
    'name collisions',
    functions('(_iterator,_step,{x},...args){for(let v of args)for(let w of v)sink(w,x)}'),
    mixed,
  ],
  [
    'classic nested captures',
    functions('(){for(let i=0;i<3;i++)for(let j=0;j<4;j++)save(()=>[i,j])}'),
    block,
  ],
  [
    'mixed sibling captures',
    functions(
      '(xs){for(let i=0;i<3;i++){log(i);for(let k in xs)save(()=>[i,k]);for(const v of xs)save(()=>[i,v])}}',
    ),
    block,
  ],
  [
    'nested local breaks',
    functions('(xs){for(let i=0;i<3;i++){for(let k in xs){save(()=>[i,k]);break}}}'),
    block,
  ],
  ...[40, 240].map(
    depth =>
      [
        `capture batch with unrelated returns at depth ${depth}`,
        'function unrelated(){' +
          'if(flag){'.repeat(depth) +
          'return;'.repeat(3000) +
          '}'.repeat(depth) +
          '} for(let i of xs)for(let j of ys)save(()=>[i,j]);',
        block,
      ] as const,
  ),
  ['nested captures', functions('(xs){for(let x of xs)for(let y of x)save(()=>[x,y])}'), mixed],
  [
    'renamed bindings',
    functions('(){{let x=a;sink(x)}{let x=b;sink(x)}}') + ';globalThis.f=async()=>42',
    mixed,
  ],
  ['flat declarations', functions('(o){const {a,b}=o;return a+b}'), { destructuring: true }],
  ['array rest', functions('(o){const [a,,...b]=o;return a+b.length}'), { destructuring: true }],
  ['braced loop heads', functions('(xs){for(var {x} of xs){use(x)}}'), { destructuring: true }],
  ['default fallback', functions('(o){const {a=1,b}=o;return a+b}'), { destructuring: true }],
  ['native block DCE', plain, { ...block, ...optimize }],
  [
    'native pattern DCE',
    functions('(o){const [a,b]=o;return a+b}'),
    { destructuring: true, ...optimize },
  ],
  ['compiler fallback', functions('(o){return o?.x}'), { optionalChaining: true, ...optimize }],
  ...[1, 2, 4, 8].map(
    depth =>
      [
        `capture depth ${depth}`,
        functions(
          '(xs){' +
            Array.from({ length: depth }, (_, i) => `for(let x${i} of xs){`).join('') +
            'save(()=>[' +
            Array.from({ length: depth }, (_, i) => `x${i}`).join(',') +
            ']);' +
            '}'.repeat(depth) +
            '}',
          10,
        ),
        mixed,
      ] as const,
  ),
  ['no fold', functions('(a){return a+2}'), optimize],
  ['active fold', functions('(){return 1+2}'), optimize],
  ...['1!', '1 as number', '1 as typeof dead'].map(
    operand =>
      [
        `assertion fold / ${operand}`,
        functions(`(){const dead=7;return +(${operand})+2}`),
        optimize,
        'input.ts',
      ] as const,
  ),
] as const;

for (const [name, input, options, filename = 'input.js'] of cases) {
  describe(`semantic reuse / ${name}`, () => {
    let expected: string | undefined;
    for (const [label, binding] of bindings) {
      const compile = () => binding.nativePreflightTransform(input, filename, options);
      const result = compile();
      if (
        result.status !== 'complete' ||
        !result.code ||
        (expected !== undefined && result.code !== expected)
      )
        throw new Error(`Unexpected output for ${label} / ${name}`);
      expected = result.code;
      bench(label, () => {
        compile();
      });
    }
  });
}

describe('semantic reuse / selected inactive planners', () => {
  const input = functions('(x){var result=x+1;return result}', 400);
  for (const [label, binding] of bindings) {
    const compile = () => {
      const parsed = new binding.NativeParsedSource(input, 'input.cjs');
      parsed.syntaxFacts();
      const session = new binding.NativePipelineSession('input.cjs', input);
      const [result] = session.runNativePhasesFromParsed(
        [{ blockScoping: true, parameters: true, destructuring: true, forOf: true }],
        parsed,
      );
      if (result?.status !== 'complete') throw new Error('Unexpected selected phase failure');
      return session.sourceText();
    };
    if (compile() !== input) throw new Error('Inactive selected phase changed source');
    bench(label, () => {
      compile();
    });
  }
});

for (const selected of [false, true]) {
  describe(`semantic reuse / retained syntax (selection: ${selected})`, () => {
    const bytes = packRouteManifest(
      [
        {
          id: 0,
          pluginId: 0,
          order: 0,
          nodeType: 'Identifier',
          side: 'enter',
          predicates: {},
          payloadFields: ['name'],
        },
      ],
      false,
      false,
    );
    let expected: Uint8Array | undefined;
    for (const [label, binding] of bindings) {
      const route = new binding.NativeCompiledManifest(bytes);
      const collect = () => {
        const parsed = new binding.NativeParsedSource(plain, 'input.cjs');
        if (selected) parsed.syntaxFacts();
        const session = parsed.materialize(route, route);
        try {
          return session.nextRoutedPacked(route);
        } finally {
          session.close();
        }
      };
      const result = collect();
      if (expected && Buffer.compare(expected, result) !== 0)
        throw new Error('Retained syntax changed');
      expected = result;
      bench(label, () => {
        collect();
      });
    }
  });
}

for (const [label, input] of [
  ['sparse', 'use(a,b,c);'.repeat(500)],
  ['mixed', 'use(a+1,b-2,"s",true,0);'.repeat(250)],
  ['numeric', '[' + Array.from({ length: 3000 }, (_, i) => i / 7).join(',') + ']'],
] as const) {
  describe(`semantic reuse / retained constants / ${label}`, () => {
    const manifest = packRouteManifest([], false, false, 1 << 1);
    const ids = Array.from({ length: 10000 }, (_, i) => i);
    let expected: string | undefined;
    for (const [version, binding] of bindings) {
      const open = () => new binding.NativeIndexedSession(input, 'input.js', manifest);
      const session = open();
      try {
        const facts = JSON.stringify(session.queryConstants(ids));
        if (
          (expected !== undefined && expected !== facts) ||
          facts !== JSON.stringify(session.queryConstants(ids))
        )
          throw new Error('Retained constant queries differ');
        expected = facts;
      } finally {
        session.close();
      }
      bench(version, () => {
        open().close();
      });
    }
  });
}
