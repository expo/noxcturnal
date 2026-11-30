import type { Code, CodeFactory } from '../contracts/visitor';

/** Use an already captured primitive key when an enclosing owner logged it. */
export function classContextualName(key: Code, code: CodeFactory): Code {
  return code.template`({[${key}]:class{}})[${key}].name`;
}

/** Preserve the evaluated name context before injecting an anonymous class self binding. */
export function createClassContextualKey(
  originalKey: Code,
  reflect: Code,
  context: { code: CodeFactory; generateUid(name: string): string },
): { declaration: Code; key: Code; name: Code; capturedKey: Code } {
  const key = context.generateUid('classContextKey');
  const code = context.code;
  return {
    // The caller places this in the native-selected activation. Neither the key
    // nor its await/yield expressions move into a synthetic function scope.
    declaration: code.template`var ${key};`,
    key: code.template`(${key}=${reflect}.ownKeys({[${originalKey}]:0})[0])`,
    // Let the engine perform SetFunctionName, including symbol keys without a
    // description. Reading Symbol.description would implement a different API.
    name: classContextualName(key, code),
    capturedKey: key,
  };
}

/** Snapshot a class-field name before its initializer can be deferred to an instance. */
export function createClassFieldContextualKey(
  originalKey: Code,
  reflect: Code,
  context: {
    code: CodeFactory;
    generateUid(name: string): string;
    generatePrivateUid(name: string): string;
    classReference: Code;
  },
): { declaration: Code; key: Code; name: Code; initialization: Code } {
  const captured = createClassContextualKey(originalKey, reflect, context);
  const allocated = context.generatePrivateUid('classContextKey');
  const slot = allocated.startsWith('#') ? allocated : `#${allocated}`;
  const code = context.code;
  const stable = code.template`${context.classReference}.${slot}`;
  return {
    declaration: captured.declaration,
    key: captured.key,
    // Both declaration and snapshot precede authored static initialization. An
    // instance created after a later evaluation of the same class expression
    // therefore still receives this class's own original field name.
    initialization: code.template`static ${slot};static {this.${slot}=${captured.capturedKey};}`,
    name: classContextualName(stable, code),
  };
}
