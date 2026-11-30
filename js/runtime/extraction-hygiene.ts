import type {
  BindingReferenceFragment,
  Code,
  CodeFactory,
  NativeScope,
} from '../contracts/visitor';
import type { NativeTransformSession } from './session';
import { EDIT_OWNER, type OwnedEdit } from './editor';
import {
  makeBindingNameCode,
  makeBindingNameReference,
  makeSourceFragment,
  realizeContent,
} from './fragments';

type Home = NonNullable<
  ReturnType<NativeTransformSession['functionExtractionPlan']>['environment']['home']
>;
type Binding = { scopeId: number; name: string };
export interface ExtractionNameWrapper {
  prefix: BindingReferenceFragment;
  suffix: BindingReferenceFragment;
}
interface NameEntry extends ExtractionNameWrapper {
  binding: Binding;
  emitted: boolean;
  prologue: boolean;
  pending?: { edits: OwnedEdit[]; commands: OwnedEdit[]; order: number };
}
interface PhaseNames {
  phase: object;
  functions: Map<number, NameEntry>;
}
const NAMES = new WeakMap<NativeTransformSession, PhaseNames>();

export interface ExtractionHygieneContext {
  session: NativeTransformSession;
  code: CodeFactory;
  edits: OwnedEdit[];
  owner: string;
  ownerIdentity?: object;
  nextOrder(): number;
  protectReflect(scopeId: number): void;
  prologue(
    scopeId: number,
    content: Code,
    entry?: ReturnType<NativeTransformSession['bindingRenameNamePlan']>['scopeEntry'],
  ): void;
  restoreClass(home: Home, expectedName: string, displayName: Code): void;
}
function state(session: NativeTransformSession): PhaseNames {
  let value = NAMES.get(session);
  if (!value || value.phase !== session.phaseToken) {
    value = { phase: session.phaseToken, functions: new Map() };
    NAMES.set(session, value);
  }
  return value;
}
function entry(session: NativeTransformSession, id: number, binding: Binding): NameEntry {
  const names = state(session).functions;
  const previous = names.get(id);
  if (previous) {
    if (previous.binding.scopeId !== binding.scopeId || previous.binding.name !== binding.name)
      throw new Error('function name binding identity mismatch');
    return previous;
  }
  const parameter = session.generateInternalUid('namedFunction');
  const preserved = () =>
    session.bindingDisplayName(binding.scopeId, binding.name) !==
    session.bindingSpelling(binding.scopeId, binding.name);
  const prefix = makeBindingNameCode(session, binding.scopeId, binding.name, () =>
    preserved()
      ? `((${parameter})=>(Reflect.defineProperty(${parameter},'name',{__proto__:null,value:${JSON.stringify(session.bindingDisplayName(binding.scopeId, binding.name))},configurable:true}),${parameter}))(`
      : '',
  );
  const suffix = makeBindingNameCode(session, binding.scopeId, binding.name, () =>
    preserved() ? ')' : '',
  );
  const result = { binding, prefix, suffix, emitted: false, prologue: false };
  names.set(id, result);
  return result;
}
/** Obtain deferred name fragments without claiming or changing the source callable. */
export function functionExtractionNameWrapper(
  session: NativeTransformSession,
  id: number,
  binding?: Binding,
): ExtractionNameWrapper | undefined {
  const current = binding ? entry(session, id, binding) : state(session).functions.get(id);
  return current;
}
/** Consume source name restoration once the generated callable is installed. */
export function markFunctionExtractionName(session: NativeTransformSession, id: number): void {
  const current = state(session).functions.get(id);
  if (!current) return;
  current.emitted = true;
  if (current.pending) {
    for (const edit of current.pending.commands) {
      const index = current.pending.edits.indexOf(edit);
      if (index >= 0) current.pending.edits.splice(index, 1);
    }
    session.unregisterExtractionGroup(current.pending.order);
    current.pending = undefined;
  }
}

/** Hygienic alpha conversion keeps reflective names attached to binding identity. */
export function renameExtractionBinding(
  context: ExtractionHygieneContext,
  scope: NativeScope,
  name: string,
): string {
  const { session, code } = context;
  const binding = scope.getBinding(name);
  if (!binding?.scope) return scope.rename(name);
  const scopeId = binding.scope.id,
    canonical = binding.name;
  const before = session.bindingDisplayName(scopeId, canonical);
  const facts = session.bindingRenameNamePlan(scopeId, canonical);
  const replacement = session.generateCompilerRenameUid(canonical);
  session.withCompilerRename(scopeId, canonical, () =>
    binding.scope!.rename(canonical, replacement),
  );
  session.preserveBindingName(scopeId, canonical, before);
  session.reserveCompilerRenameUid(scopeId, canonical, replacement);
  const identity = { scopeId, name: canonical };
  for (const fn of facts.functions) {
    const named = entry(session, fn.id, identity);
    if (named.emitted) continue;
    context.protectReflect(
      fn.kind === 'declaration'
        ? fn.declarationScopeId
        : (session.scopeParentId(fn.scopeId) ?? fn.declarationScopeId),
    );
    if (fn.kind === 'declaration') {
      if (named.prologue) continue;
      named.prologue = true;
      const restore = makeBindingNameCode(session, scopeId, canonical, () =>
        named.emitted ||
        session.bindingDisplayName(scopeId, canonical) ===
          session.bindingSpelling(scopeId, canonical)
          ? ''
          : `Reflect.defineProperty(${session.bindingSpelling(scopeId, canonical)},'name',{__proto__:null,value:${JSON.stringify(session.bindingDisplayName(scopeId, canonical))},configurable:true});`,
      );
      context.prologue(fn.declarationScopeId, restore, facts.scopeEntry);
    } else if (!named.pending) {
      const content = code.template`${named.prefix}${makeSourceFragment(session, fn.start, fn.end)}${named.suffix}`;
      const order = context.nextOrder();
      const edit: OwnedEdit = {
        kind: 'Replace',
        selfCopy: true,
        start: fn.start,
        end: fn.end,
        ...realizeContent(session, content),
        owner: context.owner,
        order,
        [EDIT_OWNER]: context.ownerIdentity,
      };
      const anchor: OwnedEdit = {
        kind: 'AppendLeft',
        start: fn.end,
        end: fn.end,
        content: '',
        owner: context.owner,
        order,
        [EDIT_OWNER]: context.ownerIdentity,
      };
      context.edits.push(edit, anchor);
      session.registerExtractionGroup(fn.id, order, [edit, anchor]);
      named.pending = { edits: context.edits, commands: [edit, anchor], order };
    }
  }
  const display = code.template`"${makeBindingNameReference(session, scopeId, canonical)}"`;
  for (const cls of facts.classes) {
    const scope = session.ownedScopeId(cls.id);
    if (scope == null) throw new Error('missing class name restoration scope');
    context.protectReflect(scope);
    context.restoreClass(cls.home, replacement, display);
  }
  return replacement;
}
