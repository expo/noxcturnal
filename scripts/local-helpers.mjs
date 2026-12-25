// Helpers without an equivalent Babel ABI. Keep the executable source in one
// place and derive both output formats, bindings and free globals from it.
export const localHelpers = {
  DefineMethod: {
    owner: 'class lowering',
    rationale:
      'Babel createClass batches descriptors and locks the prototype before subsequent definitions',
    test: 'shared class helpers preserve class semantics',
    source: `function _defineMethod(target, key, method, name) {
  Object.defineProperty(target, key, {
    value: Object.defineProperty(method, "name", { value: name === void 0 ? key : name, configurable: true }),
    writable: true,
    configurable: true
  });
}`,
  },
  InheritClass: {
    owner: 'class lowering',
    rationale: 'Defer prototype locking and retain Function.prototype for extends null',
    test: 'shared class helpers preserve class semantics',
    source: `function _inheritClass(child, parent) {
  "use strict";
  if (parent !== null && typeof parent !== "function") throw new TypeError("Super expression must either be null or a function");
  child.prototype = Object.create(parent && parent.prototype, {
    constructor: { value: child, writable: true, configurable: true }
  });
  if (parent !== null) {
    if (Object.setPrototypeOf) Object.setPrototypeOf(child, parent);
    else child.__proto__ = parent;
  }
}`,
  },
  ClassCallError: {
    owner: 'class lowering',
    rationale: 'Babel instanceof checks do not implement new.target semantics',
    test: 'shared class helpers preserve class semantics',
    source: `function _classCallError() {
  throw new TypeError("Cannot call a class as a function");
}`,
  },
  MethodConstructError: {
    owner: 'class lowering',
    rationale: 'Babel instanceof checks do not implement new.target semantics',
    test: 'shared class helpers preserve class semantics',
    source: `function _methodConstructError() {
  throw new TypeError("Class methods cannot be invoked with 'new'");
}`,
  },
  IteratorResult: {
    owner: 'async iterator result validation',
    rationale:
      'Oxc async-iterator lowering requires object-shape validation; Babel runtime has no equivalent helper',
    test: 'generated_async_iterator_results_are_validated',
    source: `function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}`,
  },
  LegacyDecorate: {
    owner: 'legacy TypeScript decorators',
    rationale: 'Babel runtime decorate implements a different decorators ABI',
    test: 'legacy_decorators',
    source: `function _decorate(decorators, target, key, descriptor) {
  var argumentCount = arguments.length;
  var result = argumentCount < 3 ? target : descriptor === null ? descriptor = Object.getOwnPropertyDescriptor(target, key) : descriptor;
  var decorator;
  for (var index = decorators.length - 1; index >= 0; index--) {
    if (decorator = decorators[index]) result = (argumentCount < 3 ? decorator(result) : argumentCount > 3 ? decorator(target, key, result) : decorator(target, key)) || result;
  }
  if (argumentCount > 3 && result) Object.defineProperty(target, key, result);
  return result;
}`,
  },
  LegacyDecorateParam: {
    owner: 'legacy TypeScript parameter decorators',
    rationale: 'Babel runtime has no helper for the legacy parameter-decorator adapter ABI',
    test: 'legacy_parameter_decorators',
    source: `function _decorateParam(index, decorator) {
  return function (target, key) {
    decorator(target, key, index);
  };
}`,
  },
  LoopHead: {
    owner: 'loop lowering',
    rationale: 'The iterable captures a permanently uninitialized lexical binding',
    test: 'loop-head TDZ persists in iterable closures and respects shadowing',
    source: `function _loopHead(name) {
  function fail() { throw new ReferenceError("Cannot access '" + name + "' before initialization"); }
  return { get value() { fail(); }, set value(v) { fail(); }, type: fail, del: function () { return false; } };
}`,
  },
  ParameterValue: {
    owner: 'parameter lowering',
    rationale: 'Check a fresh per-binding marker until the parameter initializes',
    test: 'parameter defaults respect initialization order after block scoping',
    source: `function _parameterValue(value, name, marker, target) {
  if (value === marker || target === marker) throw new ReferenceError("Cannot access '" + name + "' before initialization");
  return value;
}`,
  },
  RestArgs: {
    owner: 'parameter lowering',
    rationale: 'Copy arguments into a literal array without consulting Array or its iterator',
    test: 'rest-heavy functions',
    source: `function _restArgs(args, start) {
  var result = [];
  for (var i = start, n = args.length; i < n; i++) result[i - start] = args[i];
  return result;
}`,
  },
  FinishConstructor: {
    owner: 'class lowering',
    rationale:
      'Validate the result with native typeof and check the receiver after continuation evaluation',
    test: 'frequent derived returns and field definitions',
    source: `function _finishConstructor(receiver, result) {
  if (result !== void 0) {
    if ((typeof result === 'object' && result !== null) || typeof result === 'function')
      return result;
    throw new TypeError('Derived constructors may only return object or undefined');
  }
  if (receiver === void 0)
    throw new ReferenceError("this hasn't been initialised - super() hasn't been called");
  return receiver;
}`,
  },
  LockPrototype: {
    owner: 'class lowering',
    rationale: 'Lock after definitions and before static initialization',
    test: 'frequent derived returns and field definitions',
    source: `function _lockPrototype(cls) {
  Object.defineProperty(cls, 'prototype', { writable: false });
}`,
  },
  DefineField: {
    owner: 'class lowering',
    rationale: 'Babel defineProperty can invoke a proxy has trap or an inherited setter',
    test: 'frequent derived returns and field definitions',
    source: `function _defineField(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}`,
  },
  DefinePrivate: {
    owner: 'class lowering',
    rationale: 'Loose private keys require non-enumerable definitions',
    test: 'frequent derived returns and field definitions',
    source: `function _definePrivate(target, key, value, writable) {
  Object.defineProperty(target, key, writable ? { value, writable: true } : { value });
}`,
  },
  DefineAccessor: {
    owner: 'class lowering',
    rationale: 'Omitting the complementary accessor preserves its descriptor',
    test: 'shared %s resolves defineProperty before naming the accessor',
    // Resolve the outer callee first, even if naming fn replaces Object.defineProperty.
    source: `function _defineAccessor(target, key, fn, name, set) {
  Object.defineProperty(
    target,
    key,
    (fn = Object.defineProperty(fn, 'name', { value: name, configurable: true }),
     set ? { set: fn, configurable: true } : { get: fn, configurable: true }),
  );
}`,
  },
  ComputedName: {
    owner: 'class lowering',
    rationale: 'Native computed names preserve symbol internal descriptions',
    test: 'frequent derived returns and field definitions',
    source: `function _computedName(key) {
  return typeof key === 'symbol' ? { [key]: function () {} }[key].name : String(key);
}`,
  },
  GetHasOwn: {
    owner: 'class lowering',
    rationale: 'Resolve hasOwnProperty and its call method before evaluating the brand operand',
    test: 'frequent derived returns and field definitions',
    source: `function _getHasOwn() {
  return Object.prototype.hasOwnProperty;
}`,
  },
};
