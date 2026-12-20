import type { Code, CodeFactory, CompositeFragment } from '../contracts/visitor';

export interface ObjectOwnerRange {
  start: number;
  end: number;
}
export interface ObjectOwnerProperty {
  id: number;
  kind: 'data' | 'prototype' | 'method' | 'get' | 'set' | 'spread';
  computed: boolean;
  key?: string;
  keyRange?: ObjectOwnerRange;
  value: ObjectOwnerRange;
  functionId?: number;
}
export interface ObjectOwnerHost {
  id: number;
  body: ObjectOwnerRange;
  insertion: number;
  expression: boolean;
}
export interface ObjectOwnerPlan {
  id: number;
  start: number;
  end: number;
  properties: readonly ObjectOwnerProperty[];
  suspension: boolean;
  host?: ObjectOwnerHost;
  unsupported?: string;
}
export interface ObjectOwnerRecipeContext {
  code: CodeFactory;
  source(range: ObjectOwnerRange): Code;
  generateUid(hint: string): string;
  fail(message: string): never;
  methodCode(functionId: number, homeObject: Code, name: Code): Code;
  intrinsics: {
    defineProperty: Code;
    getOwnPropertyDescriptor: Code;
    ownKeys: Code;
    toObject: Code;
    setPrototypeOf: Code;
  };
}
export interface ObjectOwnerReplacement {
  replacement: Code;
  /** Only suspension-bearing owners need declarations in their native host. */
  temporaries?: readonly string[];
  host?: ObjectOwnerHost;
}

/** Install properties in native AST order onto the actual method HomeObject. */
export function objectOwnerReplacement(
  plan: ObjectOwnerPlan,
  context: ObjectOwnerRecipeContext,
): ObjectOwnerReplacement {
  if (plan.unsupported) context.fail(plan.unsupported);
  if (plan.suspension && !plan.host)
    context.fail('suspending object owner requires its native execution host');
  const code = context.code;
  const home = context.generateUid('objectHome');
  const key = context.generateUid('propertyKey');
  const value = context.generateUid('propertyValue');
  const names = [home, key, value];
  const operations = {} as Record<keyof ObjectOwnerRecipeContext['intrinsics'], string>;
  const steps: Code[] = [];
  for (const operation of Object.keys(
    context.intrinsics,
  ) as (keyof ObjectOwnerRecipeContext['intrinsics'])[]) {
    const name = context.generateUid(operation);
    names.push(name);
    operations[operation] = name;
    steps.push(code.template`${name}=${context.intrinsics[operation]}`);
  }
  steps.push(`${home}={}`);
  const spreadFactory = (): Code => {
    const input = context.generateUid('spreadInput');
    const object = context.generateUid('spreadObject');
    const keys = context.generateUid('spreadKeys');
    const index = context.generateUid('spreadIndex');
    const item = context.generateUid('spreadKey');
    const descriptor = context.generateUid('spreadDescriptor');
    return code.template`((${input})=>{if(${input}!==null&&${input}!==void 0){const ${object}=${operations.toObject}(${input}),${keys}=${operations.ownKeys}(${object});for(let ${index}=0;${index}<${keys}.length;${index}++){const ${item}=${keys}[${index}],${descriptor}=${operations.getOwnPropertyDescriptor}(${object},${item});if(${descriptor}&&${descriptor}.enumerable)${operations.defineProperty}(${home},${item},{__proto__:null,value:${object}[${item}],writable:true,enumerable:true,configurable:true});}}})`;
  };
  // Source expressions (including await/yield) stay in their native host.
  const repeated = (kind: ObjectOwnerProperty['kind']) =>
    plan.properties.filter(property => property.kind === kind).length;
  const copy = repeated('spread') > 1 ? context.generateUid('copyProperties') : undefined;
  if (copy) {
    names.push(copy);
    steps.push(code.template`${copy}=${spreadFactory()}`);
  }
  const define =
    repeated('data') + repeated('method') >= 4 ? context.generateUid('defineData') : undefined;
  if (define) {
    names.push(define);
    const item = context.generateUid('item');
    steps.push(
      `${define}=${item}=>${operations.defineProperty}(${home},${key},{__proto__:null,value:${item},writable:true,enumerable:true,configurable:true})`,
    );
  }
  const data = (item: Code): Code =>
    define
      ? code.template`${define}(${item})`
      : code.template`${operations.defineProperty}(${home},${key},{__proto__:null,value:${item},writable:true,enumerable:true,configurable:true})`;
  for (const property of plan.properties) {
    if (property.kind === 'spread') {
      steps.push(code.template`${copy ?? spreadFactory()}(${context.source(property.value)})`);
      continue;
    }
    if (property.kind === 'prototype') {
      // A prototype setter does not perform NamedEvaluation on its operand.
      steps.push(code.template`${value}=(0,(${context.source(property.value)}))`);
      steps.push(
        `${value}===null||typeof ${value}==='object'||typeof ${value}==='function'?${operations.setPrototypeOf}(${home},${value}):void 0`,
      );
      continue;
    }
    if (property.computed || property.keyRange) {
      if (!property.keyRange)
        context.fail('computed owner property requires its native key operand');
      // A computed singleton invokes ToPropertyKey exactly once, before value
      // evaluation, including Symbol-valued @@toPrimitive results.
      steps.push(
        code.template`${key}=${operations.ownKeys}({[(${context.source(property.keyRange!)})]:0})[0]`,
      );
    } else {
      if (property.key == null) context.fail('owner property requires its native static key');
      steps.push(code.template`${key}=${code.stringLiteral(property.key!)}`);
    }
    if (property.kind === 'data') {
      // Native property syntax supplies exact anonymous function/class names.
      steps.push(data(code.template`({[${key}]:(${context.source(property.value)})})[${key}]`));
      continue;
    }
    if (property.functionId == null)
      context.fail('owner method requires its retained function identity');
    const slot = property.kind === 'method' ? 'value' : property.kind;
    const dummy =
      property.kind === 'get'
        ? `({get [${key}](){}})`
        : property.kind === 'set'
          ? `({set [${key}](${context.generateUid('unused')}){}})`
          : `({[${key}](){}})`;
    const name = code.template`${operations.getOwnPropertyDescriptor}(${dummy},${key}).${slot}.name`;
    const callable = context.methodCode(property.functionId!, home, name);
    if (property.kind === 'method') {
      steps.push(data(callable));
    } else {
      // Omitting the opposite accessor preserves it; converting a prior data
      // descriptor resets it, just as sequential object-literal definitions do.
      steps.push(
        code.template`${operations.defineProperty}(${home},${key},{__proto__:null,${slot}:${callable},enumerable:true,configurable:true})`,
      );
    }
  }
  steps.push(home);
  const parts: CompositeFragment['parts'][number][] = [];
  for (const [index, step] of steps.entries()) {
    parts.push(index ? ',(' : '(');
    if (typeof step !== 'string' && 'kind' in step && step.kind === 'composite') {
      for (const part of step.parts) parts.push(part);
    } else parts.push(step);
    parts.push(')');
  }
  const expression: CompositeFragment = Object.freeze({
    kind: 'composite',
    parts: Object.freeze(parts),
  });
  if (plan.suspension)
    return {
      replacement: code.template`(0,${expression})`,
      temporaries: Object.freeze(names),
      host: plan.host,
    };
  return {
    replacement: code.template`(0,(()=>{let ${names.join(',')};return (${expression});})())`,
  };
}
