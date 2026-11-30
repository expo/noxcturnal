import type { Code, CodeFactory } from '../contracts/visitor';

/** Native ownership facts, retained with the extraction plan, never inferred from source spans. */
export interface ExtractionMethodOwner {
  kind: 'object' | 'class';
  name?: string;
  methodKind: 'method' | 'get' | 'set';
  static: boolean;
  private: boolean;
  dynamic: boolean;
  decorated: boolean;
  /** Whether this definition supplies the final descriptor slot for its known key. */
  activeSlot: boolean;
  classInsertion?: number;
  /** Semantic reference to the immutable class-internal name. */
  classReference?: Code;
  classId?: number;
  classNameInsertion?: number;
  inferredClassName?: string;
  inferredClassNameDynamic?: boolean;
  /** Final inferred class name, including deferred spelling of a renamed binding. */
  inferredClassNameReference?: Code;
}

export interface ClassMethodInstallation {
  replacement: Code;
  initialization: Code;
  insertion: number;
  headerInsertion?: { start: number; code: Code };
}

export interface AnonymousExtractionClass {
  reference: Code;
  generatedName?: string;
  /** Present once for the owning Class identity, even with multiple extractions. */
  headerInsertion?: { start: number; code: Code };
}

interface MethodRecipeContext {
  code: CodeFactory;
  generateUid(name: string): string;
  /** Allocated against the owning class's private-name identities. */
  generatePrivateUid?(name: string): string;
  /** Resolve once per native Class identity, never by its source coordinates. */
  anonymousClass?(owner: ExtractionMethodOwner): AnonymousExtractionClass;
  fail(message: string): never;
  instantiate(factory: Code, homeObject?: Code): Code;
}

function validateOwner(
  owner: ExtractionMethodOwner,
  context: Pick<MethodRecipeContext, 'fail'>,
): string {
  if (owner.dynamic || owner.name == null)
    context.fail('computed method extraction requires a retained, evaluated property key');
  if (owner.decorated) context.fail('extract decorated methods after native decorator lowering');
  return owner.name!;
}
/** Validate the direct class recipe before callers prepare any home-site edits. */
export function validateClassMethodInstallation(
  owner: ExtractionMethodOwner,
  fail: (message: string) => never,
): string {
  const name = validateOwner(owner, { fail });
  if (owner.kind !== 'class' || owner.classInsertion == null)
    fail('method installation requires its retained owning class');
  if (owner.private && !name.startsWith('#'))
    fail('private method ownership requires its native private identifier');
  return name;
}

/** Replace a method with the actual extracted callable, without an invocation wrapper. */
export function objectMethodReplacement(
  owner: ExtractionMethodOwner,
  factory: Code,
  context: MethodRecipeContext,
): Code {
  const name = validateOwner(owner, context);
  if (owner.private) context.fail('private methods require owner-level class installation');
  if (owner.kind !== 'object') context.fail('class methods require owner-level installation');
  if (owner.methodKind !== 'method')
    context.fail('object accessors require owner-level descriptor installation');
  // Computed spelling also preserves an ordinary method named __proto__.
  return context.code
    .template`[${context.code.stringLiteral(name)}]:${context.instantiate(factory)}`;
}

/** Install before authored static initialization can observe a placeholder method. */
export function classMethodInstallation(
  owner: ExtractionMethodOwner,
  factory: Code,
  reflect: Code,
  context: MethodRecipeContext,
): ClassMethodInstallation {
  const name = validateClassMethodInstallation(owner, context.fail);
  if (owner.private) return privateMethodInstallation(owner, factory, reflect, context, name);
  const key = context.code.stringLiteral(name);
  const modifier = owner.static ? 'static ' : '';
  const accessor = owner.methodKind === 'method' ? '' : `${owner.methodKind} `;
  const parameters = owner.methodKind === 'set' ? context.generateUid('unused') : '';
  const replacement = context.code.template`${modifier}${accessor}[${key}](${parameters}){}`;
  if (!owner.activeSlot)
    return { replacement, initialization: '', insertion: owner.classInsertion! };
  const target = context.generateUid('methodHome');
  const descriptor = context.generateUid('methodDescriptor');
  const home = owner.static ? 'this' : 'this.prototype';
  const callable = context.instantiate(factory, target);
  const slot = owner.methodKind === 'method' ? 'value' : owner.methodKind;
  const initialization = context.code
    .template`static {const ${target}=${home};const ${descriptor}=${reflect}.getOwnPropertyDescriptor(${target},${key});${reflect}.defineProperty(${target},${key},{__proto__:null,...${descriptor},${slot}:${callable}});}`;
  return { replacement, initialization, insertion: owner.classInsertion! };
}

function privateMethodInstallation(
  owner: ExtractionMethodOwner,
  factory: Code,
  reflect: Code,
  context: MethodRecipeContext,
  name: string,
): ClassMethodInstallation {
  if (
    !owner.classReference &&
    owner.inferredClassNameDynamic &&
    owner.inferredClassNameReference == null
  )
    context.fail(
      'anonymous class extraction requires its already evaluated inferred property name',
    );
  const anonymous =
    !owner.classReference && owner.classNameInsertion != null
      ? context.anonymousClass?.(owner)
      : undefined;
  const classReference = owner.classReference ?? anonymous?.reference;
  if (!classReference)
    context.fail('private method installation requires a retained class-internal binding');
  if (!context.generatePrivateUid)
    context.fail('private method installation requires native private-name allocation');
  const slot = context.generatePrivateUid!('extractedMethod');
  const privateSlot = slot.startsWith('#') ? slot : `#${slot}`;
  const modifier = owner.static ? 'static ' : '';
  const home = owner.static ? 'this' : 'this.prototype';
  const callable = context.instantiate(factory, home);
  const reference = context.code.template`${classReference!}.${privateSlot}`;
  let replacement: Code;
  if (owner.methodKind === 'method') {
    // A getter-only private accessor has the same brand/read-only behavior as a
    // private method, and returns the actual callable rather than a wrapper.
    replacement = context.code.template`${modifier}get ${name}(){return ${reference}}`;
  } else {
    const parameter = owner.methodKind === 'set' ? context.generateUid('unused') : '';
    // The forwarding accessor has simple parameters: defaults and destructuring
    // occur exactly once in the extracted original-signature callable.
    replacement = context.code
      .template`${modifier}${owner.methodKind} ${name}(${parameter}){return ${reflect}.apply(${reference},this,arguments)}`;
  }
  const finalName =
    owner.inferredClassNameReference ?? context.code.stringLiteral(owner.inferredClassName ?? '');
  let restoreName: Code = '';
  if (anonymous?.headerInsertion) {
    const generatedName =
      anonymous.generatedName ??
      (typeof anonymous.reference === 'string' ? anonymous.reference : undefined);
    if (generatedName == null)
      context.fail('anonymous class binding requires its generated name metadata');
    const descriptor = context.generateUid('classNameDescriptor');
    const valueDescriptor = context.generateUid('classNameValue');
    const expected = context.code.stringLiteral(generatedName!);
    restoreName = context.code
      .template`const ${descriptor}=${reflect}.getOwnPropertyDescriptor(this,"name");const ${valueDescriptor}=${descriptor}&&${reflect}.getOwnPropertyDescriptor(${descriptor},"value");if(${valueDescriptor}&&${valueDescriptor}.value===${expected}&&${descriptor}.writable===false&&${descriptor}.enumerable===false&&${descriptor}.configurable===true)${reflect}.defineProperty(this,"name",{__proto__:null,value:${finalName},configurable:true});`;
  }
  const initialization = context.code
    .template`static ${privateSlot};static {${restoreName}this.${privateSlot}=${callable};}`;
  return {
    replacement,
    initialization,
    insertion: owner.classInsertion!,
    headerInsertion: anonymous?.headerInsertion,
  };
}
