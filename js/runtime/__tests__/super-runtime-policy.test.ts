import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Execute the native-owned templates themselves, without a separate JS implementation.
const nativeSource = readFileSync(
  new URL('../../../src/semantic/extraction_super_semantics.rs', import.meta.url),
  'utf8',
);
function template(name: string): string {
  const result = new RegExp(`const ${name}: &str = r#"([\\s\\S]*?)"#;`).exec(nativeSource)?.[1];
  if (result == null) throw new Error(`missing native template ${name}`);
  return result;
}
type Policy = {
  cacheKey: boolean;
  dynamicBase: boolean;
  baseBeforeExpression: boolean;
  baseBeforeCoercion: boolean;
  eagerKey: boolean;
};
const policy = new Function(
  `return (${template('PROBE')})(Reflect.getPrototypeOf,Reflect.setPrototypeOf)`,
)() as Policy;
function factory(configuration: Policy) {
  return new Function(
    'runtimePolicy',
    `return (${template('FACTORY')})(runtimePolicy,Reflect.getPrototypeOf,Reflect.get,Reflect.set,Reflect.ownKeys,Reflect.apply,TypeError)`,
  )(configuration) as (
    home: object,
    receiver: object,
    strict: boolean,
  ) => (key: unknown) => { value: number };
}
function reference(home: object, configuration: Policy) {
  const shared = factory(configuration);
  return (receiver: object) => shared(home, receiver, false);
}

const cases = [
  {
    name: 'getter prototype mutation',
    operation: 'super.x++',
    replacement: 'ref(this)("x").value++',
    key: '"x"',
    getter: 'Object.setPrototypeOf(home,later);',
  },
  {
    name: 'coercion prototype mutation',
    operation: 'super[key]++',
    replacement: 'ref(this)(key).value++',
    key: '({toString(){events.push("key");Object.setPrototypeOf(home,later);return "x"}})',
    getter: '',
  },
  {
    name: 'key expression prototype mutation',
    operation: 'super[(Object.setPrototypeOf(home,later),"x")]++',
    replacement: 'ref(this)((Object.setPrototypeOf(home,later),"x")).value++',
    key: '"x"',
    getter: '',
  },
  {
    name: 'RHS prototype mutation',
    operation: 'super[key]=(Object.setPrototypeOf(home,later),events.push("rhs"),2)',
    replacement: 'ref(this)(key).value=(Object.setPrototypeOf(home,later),events.push("rhs"),2)',
    key: '({toString(){events.push("key");return "x"}})',
    getter: '',
  },
];
test.each(cases)('engine-neutral bridge matches native source: $name', entry => {
  const run = (lowered: boolean) => {
    const build = new Function(
      'makeReference',
      `const events=[];let ref;const first={get x(){events.push('get:first');${entry.getter}return 1},set x(v){events.push('set:first')}};const later={get x(){events.push('get:later');return 2},set x(v){events.push('set:later')}};const home={__proto__:first,run(){const key=${entry.key};${lowered ? entry.replacement : entry.operation}}};ref=makeReference(home);home.run();return events`,
    );
    return build((home: object) => reference(home, policy));
  };
  const original = run(false);
  expect(original.length).toBeGreaterThan(0);
  expect(run(true)).toEqual(original);
});

test('Hermes-style captured base precedes key expression and raw keys convert per access', () => {
  const selected: Policy = {
    cacheKey: false,
    dynamicBase: false,
    baseBeforeExpression: true,
    baseBeforeCoercion: true,
    eagerKey: false,
  };
  const events: string[] = [];
  const first = {
    get x() {
      events.push('get:first');
      return 1;
    },
    set x(_value: number) {
      events.push('set:first');
    },
  };
  const later = {
    get x() {
      events.push('get:later');
      return 2;
    },
    set x(_value: number) {
      events.push('set:later');
    },
  };
  const home = Object.create(first) as object;
  const beforeKey = reference(home, selected)(home);
  Object.setPrototypeOf(home, later);
  const key = {
    toString() {
      events.push('key');
      return 'x';
    },
  };
  beforeKey(key).value++;
  expect(events).toEqual(['key', 'get:first', 'key', 'set:first']);
});

test('2025/2026 captured reference caches conversion across getter/setter prototype changes', () => {
  const selected: Policy = {
    cacheKey: true,
    dynamicBase: false,
    baseBeforeExpression: false,
    baseBeforeCoercion: true,
    eagerKey: false,
  };
  const events: string[] = [];
  const later = {
    get x() {
      events.push('get:later');
      return 2;
    },
    set x(_value: number) {
      events.push('set:later');
    },
  };
  const first = {
    get x() {
      events.push('get:first');
      Object.setPrototypeOf(home, later);
      return 1;
    },
    set x(_value: number) {
      events.push('set:first');
    },
  };
  const home = Object.create(first) as object;
  const key = {
    toString() {
      events.push('key');
      return 'x';
    },
  };
  reference(home, selected)(home)(key).value++;
  expect(events).toEqual(['key', 'get:first', 'set:first']);
});

test.each([true, false])('assignment key timing follows eager-key policy %s', eagerKey => {
  const selected: Policy = {
    cacheKey: true,
    dynamicBase: false,
    baseBeforeExpression: false,
    baseBeforeCoercion: eagerKey === false,
    eagerKey,
  };
  const events: string[] = [];
  const home = Object.create({
    set x(_value: number) {
      events.push('set');
    },
  }) as object;
  const key = {
    toString() {
      events.push('key');
      return 'x';
    },
  };
  reference(home, selected)(home)(key).value = (events.push('rhs'), 1);
  expect(events).toEqual(eagerKey ? ['key', 'rhs', 'set'] : ['rhs', 'key', 'set']);
});

test('fixed null super base throws before raw-key conversion', () => {
  const selected: Policy = {
    cacheKey: true,
    dynamicBase: false,
    baseBeforeExpression: false,
    baseBeforeCoercion: true,
    eagerKey: false,
  };
  let converted = 0;
  const home = Object.create(null) as object;
  expect(
    () =>
      reference(home, selected)(home)({
        toString() {
          converted++;
          return 'x';
        },
      }).value,
  ).toThrow(TypeError);
  expect(converted).toBe(0);
});

test('null-base checks and key-coercion prototype rescue follow the executing engine', () => {
  const run = (lowered: boolean) => {
    const events: string[] = [];
    const native = new Function('events', `return {__proto__:null,run(key){return super[key]}}`)(
      events,
    ) as { run(key: object): unknown };
    const key = {
      toString() {
        events.push('key');
        Object.setPrototypeOf(native, { x: 42 });
        return 'x';
      },
    };
    try {
      return {
        events,
        value: lowered ? reference(native, policy)(native)(key).value : native.run(key),
      };
    } catch (error) {
      return { events, error: (error as Error).name };
    }
  };
  expect(run(true)).toEqual(run(false));
});

test('shared factory keeps cached keys and selected bases private to each reference', () => {
  const selected: Policy = {
    cacheKey: true,
    dynamicBase: false,
    baseBeforeExpression: false,
    baseBeforeCoercion: true,
    eagerKey: false,
  };
  const shared = factory(selected);
  const run = (reuse: boolean) => {
    const events: string[] = [];
    const base = {
      get x() {
        return 20;
      },
      set x(v: number) {
        events.push(`x:${v}`);
      },
      get y() {
        return 21;
      },
      set y(v: number) {
        events.push(`y:${v}`);
      },
    };
    const home = Object.create(base) as object;
    for (const name of ['x', 'y']) {
      const key = {
        toString() {
          events.push(`key:${name}`);
          return name;
        },
      };
      const ref = reuse ? shared(home, home, true) : reference(home, selected)(home);
      ref(key).value++;
    }
    return events;
  };
  expect(run(true)).toEqual(['key:x', 'x:21', 'key:y', 'y:22']);
  expect(run(true)).toEqual(run(false));
});
