// Helpers without an equivalent Babel ABI. Keep the executable source in one
// place and derive both output formats, bindings and free globals from it.
export const localHelpers = {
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
};
