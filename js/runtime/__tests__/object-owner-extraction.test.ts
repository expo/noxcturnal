import { expect, test } from 'vitest';
import { runInNewContext } from 'node:vm';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { defineNativePipeline, defineNativePlugin, defineVisitor, transform } from '../../index';

function compile(source: string, compose = false) {
  let installed = 0;
  const result = transform(
    source,
    'object-owner.js',
    defineNativePipeline({
      phases: [
        {
          name: 'owners',
          plugins: [
            defineNativePlugin({
              name: 'owners',
              visitors: [
                defineVisitor(
                  'ObjectExpression',
                  {
                    extraction: true,
                    scope: true,
                    children: {
                      properties: {
                        route: 'ObjectProperty',
                        fields: ['method', 'kind'],
                        children: { value: { route: 'Function' } },
                      },
                    },
                  },
                  path => {
                    const methods = [];
                    for (const property of path.getChildList('properties', { filter: true })) {
                      if (!property.node.method && property.node.kind === 'init') continue;
                      const method = property.getChild('value', { filter: true });
                      if (!method || !method.sourceText().includes('"use server"')) continue;
                      const extracted = method
                        .planFunctionExtraction({ removeDirectives: ['use server'] })
                        .emit({
                          mode: 'environment',
                          environment: { parameter: method.scope.generateUid('environment') },
                        });
                      const factory = method.scope.generateUid('factory');
                      methods.push({
                        extracted,
                        factory,
                        declaration: method.context.code
                          .template`var ${factory}=${extracted.code};`,
                      });
                    }
                    if (methods.length) {
                      installed++;
                      path.installMethods({ methods });
                    }
                  },
                ),
              ],
            }),
            defineNativePlugin({
              name: 'nested-edits',
              visitors: [
                defineVisitor('NumericLiteral', { fields: ['value'] }, path => {
                  if (compose && path.node.value >= 1 && path.node.value <= 3)
                    path.replaceWith(String(path.node.value + 41));
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  expect(installed).toBeGreaterThan(0);
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('owner bailout');
  return result;
}
function lift(source: string) {
  return compile(source).code;
}
function run(source: string, expression: string) {
  return new Function(`${lift(source)};return (${expression});`)();
}

test('object accessor owner descriptors ignore inherited value fields', () => {
  const code = lift(`
    const events=[];
    Object.defineProperty(Object.prototype,'value',{
      configurable:true,get(){events.push('inherited value');return 1}
    });
    const obj={
      get value(){"use server";return this.stored},
      set value(v){"use server";this.stored=v}
    };
    obj.value=42;
  `);
  expect(runInNewContext(`${code};[events,obj.value];`)).toEqual([[], 42]);
});

test.each(['get', 'set'])(
  'object method/data/spread descriptors ignore inherited %s fields',
  field => {
    const code = lift(`
    Object.defineProperty(Object.prototype,${JSON.stringify(field)},{configurable:true,value(){}});
    const spread={third:3};
    const obj={value:39,...spread,run(){"use server";return this.value+this.third}};
  `);
    expect(runInNewContext(`${code};obj.run();`)).toBe(42);
  },
);

test('object owner keeps selected and unselected super methods on the actual home', () => {
  expect(
    run(
      'const proto={read(){return this.value}};const obj={__proto__:proto,value:40,action(n){"use server";return super.read()+n},other(){return super.read()}};',
      '(()=>{const first=obj.action(2);Object.setPrototypeOf(obj,{read(){return this.value+1}});return [first,obj.action(1),obj.other(),obj.action.length,obj.action.name,Object.hasOwn(obj.action,"prototype")]})()',
    ),
  ).toEqual([42, 42, 41, 1, 'action', false]);
});

test('computed keys coerce before values once and preserve duplicate overwrite order', () => {
  expect(
    run(
      'const events=[];const key={ [Symbol.toPrimitive](){events.push("key");return "action"}};const obj={[(events.push("first"),key)](){"use server";return 1},[(events.push("second"),key)]: (events.push("value"),42),tail(){"use server";return 3}};',
      '[obj.action,obj.tail(),events]',
    ),
  ).toEqual([42, 3, ['first', 'key', 'second', 'key', 'value']]);
});

test('object getters/setters merge and data definitions reset opposite accessor slots', () => {
  expect(
    run(
      'let defaults=0;const obj={get value(){"use server";return this.stored},set value(n=(defaults++,42)){"use server";this.stored=n},get reset(){return 1},reset:0,set reset(n){"use server";this.saved=n}};',
      '(()=>{obj.value=undefined;obj.reset=7;const a=Object.getOwnPropertyDescriptor(obj,"value"),b=Object.getOwnPropertyDescriptor(obj,"reset");return [obj.value,defaults,a.get.name,a.set.name,a.enumerable,a.configurable,b.get,b.set.name,obj.saved]})()',
    ),
  ).toEqual([42, 1, 'get value', 'set value', true, true, undefined, 'set reset', 7]);
});

test('spread keeps proxy trap order, enumerability, symbols, and primitive strings', () => {
  expect(
    run(
      'const events=[];const sym=Symbol("s");const source=new Proxy({a:1,[sym]:2},{ownKeys(t){events.push("keys");return ["a","missing",sym]},getOwnPropertyDescriptor(t,k){events.push("descriptor:"+String(k));return Reflect.getOwnPropertyDescriptor(t,k)},get(t,k,r){events.push("get:"+String(k));return Reflect.get(t,k,r)}});const obj={action(){"use server";return this.a},...null,...undefined,..."xy",...source};',
      '[obj.action(),obj[0],obj[1],obj[sym],events]',
    ),
  ).toEqual([
    1,
    'x',
    'y',
    2,
    [
      'keys',
      'descriptor:a',
      'get:a',
      'descriptor:missing',
      'descriptor:Symbol(s)',
      'get:Symbol(s)',
    ],
  ]);
});

test('prototype setters differ from data/method properties named __proto__', () => {
  expect(
    run(
      'const proto={inherited:42};const obj={__proto__:proto,action(){"use server";return this.inherited},["__proto__"](){return 7}};const other={__proto__:function(){},action(){"use server";return 1}};',
      '[Object.getPrototypeOf(obj)===proto,obj.action(),obj.__proto__(),Object.getOwnPropertyDescriptor(obj,"__proto__").enumerable,Object.getPrototypeOf(other).name]',
    ),
  ).toEqual([true, 42, 7, true, '']);
});

test('symbol and numeric method names follow actual SetFunctionName semantics', () => {
  expect(
    run(
      'const empty=Symbol(),blank=Symbol(""),named=Symbol("x");const obj={ [empty](){"use server";return 1},[blank](){"use server";return 2},get [named](){"use server";return 3},1e21(){"use server";return 4}};',
      '[obj[empty].name,obj[blank].name,Object.getOwnPropertyDescriptor(obj,named).get.name,obj["1e+21"].name,obj["1e+21"]()]',
    ),
  ).toEqual(['', '[]', 'get [x]', '1e+21', 4]);
});

test('anonymous data functions/classes preserve names and constructibility', () => {
  expect(
    run(
      'const obj={action(){"use server";return 1},f:function(){},a:()=>{},C:class{}};',
      '[obj.f.name,obj.a.name,obj.C.name,Object.hasOwn(obj.f,"prototype"),Object.hasOwn(obj.a,"prototype"),new obj.C instanceof obj.C]',
    ),
  ).toEqual(['f', 'a', 'C', true, false, true]);
});

test('object owner leaves await operands interleaved with property evaluation', async () => {
  await expect(
    run(
      'const events=[];async function make(){return {[(events.push("key"),"before")]:await(events.push("await"),Promise.resolve(40)),action(n){"use server";return this.before+n},after:(events.push("after"),2)}};',
      '(async()=>{const obj=await make();return [obj.action(obj.after),events]})()',
    ),
  ).resolves.toEqual([42, ['key', 'await', 'after']]);
});

test('object owner leaves yield in the original generator and preserves step order', () => {
  expect(
    run(
      'const events=[];function* make(){return {before:(events.push("before"),yield "value"),action(n){"use server";return this.before+n},after:(events.push("after"),2)}};',
      '(()=>{const iterator=make(),first=iterator.next(),second=iterator.next(40);return [first,second.value.action(2),events]})()',
    ),
  ).toEqual([{ value: 'value', done: false }, 42, ['before', 'after']]);
});

test('direct eval owner scopes fail explicitly', () => {
  expect(() =>
    lift('function make(){return {value:eval("1"),action(){"use server";return 42}}}'),
  ).toThrow('direct eval');
});

test('object reconstruction composes another plugin edits into selected, unselected, and data copies with maps', () => {
  const source = 'const obj={action(){"use server";return 1},other(){return 2},value:3};';
  const result = compile(source, true);
  expect(new Function(`${result.code};return [obj.action(),obj.other(),obj.value];`)()).toEqual([
    42, 43, 44,
  ]);
  const generated = result.code.indexOf('return 42');
  expect(generated).toBeGreaterThanOrEqual(0);
  const prefix = result.code.slice(0, generated).split('\n');
  const original = originalPositionFor(
    new TraceMap({ version: 3, sources: ['object-owner.js'], ...result.map }),
    { line: prefix.length, column: prefix.at(-1)!.length },
  );
  expect(original.line).toBe(1);
  expect(original.column).toBe(source.indexOf('return 1'));
});

test('owner operands retain their attached PURE annotations', () => {
  const source =
    'const obj={value:/*#__PURE__*/ factory(),action(){"use server";return this.value}};';
  const result = lift(source);
  expect(result).toMatch(/\/\*#__PURE__\*\/\s*factory\(\)/);
  expect(new Function('factory', `${result};return obj.action();`)(() => 42)).toBe(42);
});

test('suspending expression-arrow owner gets locals in its original arrow execution scope', async () => {
  await expect(
    run(
      'const make=async()=>({value:await Promise.resolve(40),action(n){"use server";return this.value+n}});',
      '(async()=>{const obj=await make();return obj.action(2)})()',
    ),
  ).resolves.toBe(42);
});

test('owner arrow construction preserves lexical this, arguments and new.target', () => {
  expect(
    run(
      'function make(n){return {value:this.value,count:arguments.length,target:new.target,action(){"use server";return this.value}}}',
      '(()=>{const obj=make.call({value:42},1,2),constructed=new make(1);return [obj.action(),obj.count,obj.target,constructed.target===make]})()',
    ),
  ).toEqual([42, 2, undefined, true]);
});

test('generated owner intrinsics do not capture authored Object and Reflect bindings', () => {
  expect(
    run(
      'const Object={value:20},Reflect={value:22};const obj={action(){"use server";return Object.value+Reflect.value}};',
      'obj.action()',
    ),
  ).toBe(42);
});

test('a non-applicable PURE prefix does not become purity on owner construction', () => {
  const source =
    'let count=0;/*#__PURE__*/({action(){"use server";return 1},value:++count});globalThis.result=count;';
  const lifted = lift(source);
  const result = transform(
    lifted,
    'pure-owner.js',
    defineNativePipeline({
      phases: [{ name: 'optimize', native: { optimize: { deadCodeElimination: true } } }],
    }),
  );
  expect(result.status).toBe('complete');
  if (result.status !== 'complete') throw new Error('optimization bailout');
  const target: { result?: unknown } = {};
  new Function('globalThis', result.code)(target);
  expect(target.result).toBe(1);
});

test('string literal method keys preserve lone-surrogate names', () => {
  expect(
    run(
      'const obj={"\\ud800"(){"use server";return 42}};',
      '[obj["\\ud800"](),obj["\\ud800"].name.charCodeAt(0),Object.keys(obj)[0].charCodeAt(0)]',
    ),
  ).toEqual([42, 0xd800, 0xd800]);
});

test('a repeated spread uses one owner-local copier and reads each source in order', () => {
  const code = lift(`
    let count=0;const source={get x(){return ++count}};
    const obj={...source, ...source, ...source, m(){"use server";return this.x}};
  `);
  expect(code.match(/for\s*\(/g)).toHaveLength(1);
  expect(runInNewContext(code + ';[count,obj.m()]')).toEqual([3, 3]);
});

test('shared data definitions keep computed names, flags and the method home', () => {
  const code = lift(`
    const key=Symbol('x');
    const obj={__proto__:{n:40},a:1,b:1,[key]:()=>0,m(){"use server";return super.n+this.a+this.b}};
  `);
  expect(code.match(/writable:\s*true/g)).toHaveLength(1);
  expect(runInNewContext(code + ';[obj.m(),obj[key].name,Object.keys(obj)]')).toEqual([
    42,
    '[x]',
    ['a', 'b', 'm'],
  ]);
});
