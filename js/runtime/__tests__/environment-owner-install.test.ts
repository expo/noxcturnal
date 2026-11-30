import { expect, test } from 'vitest';
import { runInNewContext } from 'node:vm';
import {
  defineNativePipeline,
  defineNativePlugin,
  defineVisitor,
  transform,
  type MethodExtractionInstallation,
} from '../../index';
function liftClass(source: string, typescript = false) {
  let count = 0;
  const result = transform(
    source,
    typescript ? 'owners.ts' : 'owners.js',
    defineNativePipeline({
      phases: [
        {
          name: 'extract',
          plugins: [
            defineNativePlugin({
              name: 'owner',
              visitors: [
                defineVisitor(
                  'Class',
                  {
                    extraction: true,
                    scope: true,
                    children: {
                      body: {
                        route: 'ClassBody',
                        children: {
                          body: {
                            route: 'MethodDefinition',
                            children: { value: { route: 'Function' } },
                          },
                        },
                      },
                    },
                  },
                  owner => {
                    const methods: MethodExtractionInstallation['methods'][number][] = [];
                    for (const method of owner
                      .getChild('body', { filter: true })!
                      .getChildList('body', { filter: true })) {
                      const fn = method.getChild('value', { filter: true });
                      if (!fn || !fn.sourceText().includes('"use server"')) continue;
                      const extracted = fn
                        .planFunctionExtraction({ removeDirectives: ['use server'] })
                        .emit({
                          mode: 'environment',
                          environment: { parameter: fn.scope.generateUid('env') },
                        });
                      const factory = fn.scope.generateUid('factory');
                      methods.push({
                        extracted,
                        factory,
                        declaration: fn.context.code.template`var ${factory}=${extracted.code};`,
                      });
                      count++;
                    }
                    if (methods.length) owner.installMethods({ methods });
                  },
                ),
              ],
            }),
          ],
        },
        ...(typescript ? [{ name: 'strip-types', native: { typescript: 'strip' as const } }] : []),
      ],
    }),
  );
  expect(count).toBeGreaterThan(0);
  if (result.status !== 'complete') throw new Error('owner bailout');
  return result.code;
}

test('class owner keys are coerced once and overwritten methods remain overwritten', () => {
  const code = liftClass(
    'const events=[];const key={toString(){events.push("key");return "run"}};class C{constructor(){this.value=3}run(){"use server";return 1}[key](){return this.value}}',
  );
  expect(new Function(`${code};return [new C().run(),events];`)()).toEqual([3, ['key']]);
});

test('overload signatures never own the runtime class key-log initialization', () => {
  const code = liftClass(
    `
    class C {
      run(value:number):number;
      run(value:string):number;
      run(value:number|string){"use server";return Number(value)}
    }
  `,
    true,
  );
  expect(
    new Function(`${code};return [new C().run('42'),Object.getOwnPropertyNames(C.prototype)];`)(),
  ).toEqual([42, ['constructor', 'run']]);
});

test('abstract signatures do not participate in runtime ownership or computed-key evaluation', () => {
  const code = liftClass(
    `
    const erasedKey=Symbol('type-only');
    abstract class Base {
      abstract missing():void;
      run(value:number){"use server";return value}
      abstract [erasedKey]():void;
    }
    class C extends Base { missing(){} [erasedKey](){} }
  `,
    true,
  );
  expect(
    new Function(
      `${code};return [new C().run(42),Object.getOwnPropertyNames(Base.prototype),Object.getOwnPropertySymbols(Base.prototype).length];`,
    )(),
  ).toEqual([42, ['constructor', 'run'], 0]);
});

test('computed class methods retain symbols, metadata, super and accessor merges', () => {
  const code = liftClass(
    'const key=Symbol("run");class B{read(){return this.value}}class C extends B{value=3;[key](n=1){"use server";return super.read()+n}get value(){"use server";return this.stored}set value(v){"use server";this.stored=v}}',
  );
  const { C, key } = new Function(`${code};return {C,key};`)();
  const c = new C(); // The authored field intentionally shadows the accessor.
  expect(c[key](2)).toBe(5);
  expect(C.prototype[key].name).toBe('[run]');
  expect(C.prototype[key].length).toBe(0);
  const d = Object.getOwnPropertyDescriptor(C.prototype, 'value')!;
  expect(d.get!.name).toBe('get value');
  expect(d.set!.name).toBe('set value');
});

test('anonymous private owners share one generated class binding and retain inferred name', () => {
  const code = liftClass(
    'const C=class{#one(){"use server";return 1}#two(){"use server";return 2}static seen=this.name;run(){return [this.#one(),this.#two()]}}',
  );
  expect(new Function(`${code};return [C.name,C.seen,new C().run()];`)()).toEqual([
    'C',
    'C',
    [1, 2],
  ]);
});

test('anonymous name restoration never reads inherited descriptor values', () => {
  const code = liftClass(`
    const events=[];
    Object.defineProperty(Object.prototype,'value',{
      configurable:true,get(){events.push('inherited value');return 0}
    });
    const C=class {
      static get name(){return 42}
      #run(){"use server";return 3}
      run(){return this.#run()}
    };
  `);
  expect(runInNewContext(`${code};[events,C.name,new C().run()];`)).toEqual([[], 42, 3]);
});

test('class accessor installation ignores inherited descriptor fields in an isolated realm', () => {
  const code = liftClass(`
    const events=[];
    Object.defineProperty(Object.prototype,'value',{
      configurable:true,get(){events.push('inherited value');return 1}
    });
    class C {
      get value(){"use server";return this.stored}
      set value(v){"use server";this.stored=v}
    }
    const instance=new C();instance.value=42;
  `);
  expect(runInNewContext(`${code};[events,instance.value];`)).toEqual([[], 42]);
});

test.each(['get', 'set'])('class method descriptors ignore inherited %s fields', field => {
  const code = liftClass(`
    Object.defineProperty(Object.prototype,${JSON.stringify(field)},{configurable:true,value(){}});
    class C { run(){"use server";return 42} }
  `);
  expect(runInNewContext(`${code};new C().run();`)).toBe(42);
});

test('computed object context names anonymous private classes before static observation', () => {
  const code = liftClass(
    'const events=[];const symbol=Symbol("owner");const key={toString(){events.push("key");return "owner"}};const obj={[key]:class{#run(){"use server";return 3}static seen=this.name;run(){return this.#run()}},[symbol]:class{#run(){"use server";return 4}static seen=this.name;run(){return this.#run()}}};',
  );
  expect(
    new Function(
      `${code};return [obj.owner.name,obj.owner.seen,new obj.owner().run(),obj[symbol].name,obj[symbol].seen,events];`,
    )(),
  ).toEqual(['owner', 'owner', 3, '[owner]', '[owner]', ['key']]);
});

test('computed class-field names stay with each outer class across delayed instances', () => {
  const code = liftClass(
    'function make(key){return class Outer{[key]=class{#run(){"use server";return 1}static seen=this.name;run(){return this.#run()}}}}',
  );
  expect(
    new Function(
      `${code};const first=Symbol("first"),second=Symbol("second");const A=make(first),B=make(second);const a=new A,b=new B;return [a[first].name,a[first].seen,b[second].name,b[second].seen,new a[first]().run()];`,
    )(),
  ).toEqual(['[first]', '[first]', '[second]', '[second]', 1]);
});

test('anonymous outer classes and inner private classes preserve both contextual names', () => {
  const code = liftClass(
    'function make(key){return class{[key]=class{#run(){"use server";return 1}static seen=this.name;run(){return this.#run()}};static seen=this.name}}',
  );
  expect(
    new Function(
      `${code};const A=make("field");const Inner=new A().field;return [A.name,A.seen,Inner.name,Inner.seen,new Inner().run()];`,
    )(),
  ).toEqual(['', '', 'field', 'field', 1]);
});

test('anonymous private classes retain noncomputed lone-surrogate property names', () => {
  const code = liftClass(
    'const obj={"\\ud800":class{#run(){"use server";return 1}static seen=this.name;run(){return this.#run()}}};',
  );
  expect(
    new Function(`${code};const C=obj["\\ud800"];return [C.name,C.seen,new C().run()];`)(),
  ).toEqual(['\ud800', '\ud800', 1]);
});
