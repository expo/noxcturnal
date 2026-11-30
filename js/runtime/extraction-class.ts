import type { Code, CodeFactory } from '../contracts/visitor';

export interface ClassMethodKeyDefinition {
  id: number;
  kind: 'method' | 'get' | 'set' | 'constructor';
  computed: boolean;
  private: boolean;
  static: boolean;
  name?: string;
}

interface ClassKeyContext {
  code: CodeFactory;
  generateUid(name: string): string;
  fail(message: string): never;
}

/** Uses the descriptor's actual inferred function name, including symbols/accessors. */
export function loggedClassMethodInstallation(
  method: ClassMethodKeyDefinition,
  selection: Code,
  factory: Code,
  reflect: Code,
  context: ClassKeyContext & {
    instantiate(factory: Code, homeObject: Code, finalName: Code): Code;
  },
): Code {
  if (method.kind === 'constructor')
    context.fail('constructors cannot be installed as ordinary method descriptors');
  if (!['method', 'get', 'set'].includes(method.kind))
    context.fail('unknown native class method kind');
  if (method.private) context.fail('private methods use their native private-slot installation');
  const selected = context.generateUid('methodSelection');
  const home = context.generateUid('methodHome');
  const descriptor = context.generateUid('methodDescriptor');
  const slot = method.kind === 'method' ? 'value' : method.kind;
  const code = context.code;
  const target = method.static ? 'this' : 'this.prototype';
  const name = code.template`${descriptor}.${slot}.name`;
  const callable = context.instantiate(factory, home, name);
  return code.template`static {const ${selected}=${selection};if(${selected}.active){const ${home}=${target};const ${descriptor}=${reflect}.getOwnPropertyDescriptor(${home},${selected}.key);${reflect}.defineProperty(${home},${selected}.key,{__proto__:null,...${descriptor},${slot}:${callable}});}}`;
}

/** Bulk-plan projection; callers place declaration in the native selected activation. */
export function createClassMethodKeyLog(
  methods: readonly ClassMethodKeyDefinition[],
  reflect: Code,
  context: ClassKeyContext,
): {
  declaration: Code;
  key(method: ClassMethodKeyDefinition, originalKey: Code): Code;
  owner(definitionId: number): Code;
} {
  for (const method of methods)
    if (!['method', 'get', 'set', 'constructor'].includes(method.kind))
      context.fail('unknown native class method kind');
  const publicMethods = methods.filter(method => !method.private && method.kind !== 'constructor');
  const first = publicMethods[0]?.id;
  const log = context.generateUid('methodKeys');
  const lookup = context.generateUid('methodOwner');
  const identity = context.generateUid('methodIdentity');
  const record = context.generateUid('methodRecord');
  const primitive = context.generateUid('methodKey');
  const state = context.generateUid('methodState');
  const definitions = new Map(publicMethods.map(method => [method.id, method]));
  const code = context.code;
  return {
    declaration: code.template`var ${log},${lookup}=${identity}=>{const ${record}=${log}[0][${identity}];return {key:${record}[0],active:${record}[1][${record}[2]]===${identity}}};`,
    key(method, originalKey) {
      if (definitions.get(method.id) !== method)
        context.fail('class key instrumentation requires its native method definition');
      const kind = method.kind === 'method' ? '0' : method.kind === 'get' ? '1' : '2';
      if (!method.computed && method.name == null)
        context.fail('noncomputed class method requires its native static name');
      // The temporary object performs ToPropertyKey once, including symbol and
      // user conversion effects. The real definition receives that primitive.
      const value = method.computed
        ? code.template`${reflect}.ownKeys({[${originalKey}]:0})[0]`
        : code.stringLiteral(method.name!);
      const reset =
        method.id === first ? `${log}=[{__proto__:null},{__proto__:null},{__proto__:null}];` : '';
      const namespace = method.static ? '2' : '1';
      const update =
        kind === '0'
          ? `${state}[0]=${method.id};${state}[1]=${state}[2]=void 0;`
          : `${state}[0]=void 0;${state}[${kind}]=${method.id};`;
      // Shared slot state is updated once per definition. Every definition record
      // points at it, so later duplicate keys invalidate prior owners in O(1).
      const result = code.template`((${primitive})=>{${reset}const ${state}=${log}[${namespace}][${primitive}]||(${log}[${namespace}][${primitive}]=[void 0,void 0,void 0]);${update}${log}[0][${String(method.id)}]=[${primitive},${state},${kind}];return ${primitive}})(${value})`;
      return method.computed ? result : code.template`[${result}]`;
    },
    owner(definitionId) {
      if (!definitions.has(definitionId))
        context.fail('class slot lookup requires a retained public method identity');
      return code.template`${lookup}(${String(definitionId)})`;
    },
  };
}
