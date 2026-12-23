import { runFixtures, type FixtureCase } from '../fixture';

export const fixtureCases = [
  {
    title: 'allowArrayLike — holes (exec)',
    source: `var o = { 0: "a", 2: "c", length: 3 };

var [...rest] = o;

expect(rest).toEqual(["a", undefined, "c"]);
expect(1 in rest).toBe(true); // Not holey
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var o = {
  0: 'a',
  2: 'c',
  length: 3,
};
var _arr = _toConsumableArray(o),
  rest = _arr;
expect(rest).toEqual(['a', undefined, 'c']);
expect(1 in rest).toBe(true);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'allowArrayLike — length cropped (exec)',
    source: `var o = { 0: "a", 1: "b", 2: "c", length: 2 };

var [first, ...rest] = o;

expect(first).toBe("a");
expect(rest).toEqual(["b"]);
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var o = {
  0: 'a',
  1: 'b',
  2: 'c',
  length: 2,
};
var _arr = _toConsumableArray(o),
  first = _arr[0],
  rest = _arr.slice(1);
expect(first).toBe('a');
expect(rest).toEqual(['b']);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'allowArrayLike — simple (exec)',
    source: `var o = { 0: "a", 1: "b", 2: "c", length: 3 };

var [first, ...rest] = o;

expect(first).toBe("a");
expect(rest).toEqual(["b", "c"]);
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var o = {
  0: 'a',
  1: 'b',
  2: 'c',
  length: 3,
};
var _arr = _toConsumableArray(o),
  first = _arr[0],
  rest = _arr.slice(1);
expect(first).toBe('a');
expect(rest).toEqual(['b', 'c']);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'allowArrayLike — simple (input)',
    source: `var [first, ...rest] = o;
`,
    filename: 'input.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var _arr = _toConsumableArray(o),
  first = _arr[0],
  rest = _arr.slice(1);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption iterableIsArray — basic (input)',
    source: `let [foo, bar] = baz;
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
let _arr = _toArray(baz, 2),
  foo = _arr[0],
  bar = _arr[1];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption iterableIsArray — for in (input)',
    source: `for (var [name, value] in obj) {
  print("Name: " + name + ", Value: " + value);
}

for ([name, value] in obj) {
  print("Name: " + name + ", Value: " + value);
}
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref11, _arr12;
for (var _ref in obj) {
  var _arr = _toArray(_ref, 2),
    name = _arr[0],
    value = _arr[1];
  {
    print('Name: ' + name + ', Value: ' + value);
  }
}
for (_ref11 in obj) {
  ((_arr12 = _toArray(_ref11, 2)), (name = _arr12[0]), (value = _arr12[1]));
  {
    print('Name: ' + name + ', Value: ' + value);
  }
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption objectRestNoSymbols — rest assignment expression (input)',
    source: `({ a, b, ...c } = obj);
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _ref, _obj;
((_ref = obj),
  (_obj = _objectDestructuringEmpty(_ref)),
  (a = _obj.a),
  (b = _obj.b),
  (c = _objectWithoutProperties(_obj, ['a', 'b'])),
  _ref);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption objectRestNoSymbols — rest computed (input)',
    source: `let { [a]: b, ...c } = obj;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
let _obj = _objectDestructuringEmpty(obj),
  _key = _toPropertyKey(a),
  b = _obj[_key],
  c = _objectWithoutProperties(_obj, [_key]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption objectRestNoSymbols — rest ignore symbols (exec)',
    source: `let sym = Symbol();

let { a, ...r } = { a: 1, b: 2, [sym]: 3 };

expect(a).toBe(1);
expect(r.b).toBe(2);
expect(sym in r).toBe(false);
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
let sym = Symbol();
let _obj = _objectDestructuringEmpty({
    a: 1,
    b: 2,
    [sym]: 3,
  }),
  a = _obj.a,
  r = _objectWithoutProperties(_obj, ['a']);
expect(a).toBe(1);
expect(r.b).toBe(2);
expect(sym in r).toBe(false);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption objectRestNoSymbols — rest nested (input)',
    source: `let { a, nested: { b, c, ...d }, e } = obj;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
let _obj = _objectDestructuringEmpty(obj),
  a = _obj.a,
  _obj13 = _objectDestructuringEmpty(_obj.nested),
  b = _obj13.b,
  c = _obj13.c,
  d = _objectWithoutProperties(_obj13, ['b', 'c']),
  e = _obj.e;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'assumption objectRestNoSymbols — rest var declaration (input)',
    source: `var { a, b, ...c } = obj;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _obj = _objectDestructuringEmpty(obj),
  a = _obj.a,
  b = _obj.b,
  c = _objectWithoutProperties(_obj, ['a', 'b']);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — array symbol unsupported (exec)',
    source: `var a = (() => [1, 2, 3])();

// Simulate old environment
global.Symbol = void 0;

var [first, ...rest] = a;

expect(first).toBe(1);
expect(rest).toEqual([2, 3]);
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var a = (() => [1, 2, 3])();
// Simulate old environment
global.Symbol = void 0;
var _arr = _toConsumableArray(a),
  first = _arr[0],
  rest = _arr.slice(1);
expect(first).toBe(1);
expect(rest).toEqual([2, 3]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — array symbol unsupported (input)',
    source: `var a = (() => [1, 2, 3])();

// !!! In order to run this test, this shouldn't be optimized using type inference
// If it's optimized and doesn't call toArray, please modify this test
// and exec.js
var [first, ...rest] = a;
`,
    filename: 'input.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var a = (() => [1, 2, 3])();
// !!! In order to run this test, this shouldn't be optimized using type inference
// If it's optimized and doesn't call toArray, please modify this test
// and exec.js
var _arr = _toConsumableArray(a),
  first = _arr[0],
  rest = _arr.slice(1);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — array unpack optimisation (input)',
    source: `var [a, b] = [1, 2];
var [[a, b]] = [[1, 2]];
var [a, b, ...c] = [1, 2, 3, 4];
var [[a, b, ...c]] = [[1, 2, 3, 4]];

var [a, b] = [1, 2, 3];
var [[a, b]] = [[1, 2, 3]];
var [a, b] = [a, b];
[a[0], a[1]] = [a[1], a[0]];
var [a, b] = [...foo, bar];
var [a, b] = [foo(), bar];
var [a, b] = [clazz.foo(), bar];
var [a, b] = [clazz.foo, bar];
var [a, b] = [, 2];
[a, b] = [1, 2];
[a, b] = [, 2];
; // Avoid completion record special case
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var _ref28, _arr29, _ref40, _arr41, _ref42, _arr43;
var _arr = _toArray([1, 2], 2),
  a = _arr[0],
  b = _arr[1];
var _arr14 = _toArray([[1, 2]], 1),
  _arr15 = _toArray(_arr14[0], 2),
  a = _arr15[0],
  b = _arr15[1];
var _arr17 = _toConsumableArray([1, 2, 3, 4]),
  a = _arr17[0],
  b = _arr17[1],
  c = _arr17.slice(2);
var _arr19 = _toArray([[1, 2, 3, 4]], 1),
  _arr20 = _toConsumableArray(_arr19[0]),
  a = _arr20[0],
  b = _arr20[1],
  c = _arr20.slice(2);
var _arr22 = _toArray([1, 2, 3], 2),
  a = _arr22[0],
  b = _arr22[1];
var _arr24 = _toArray([[1, 2, 3]], 1),
  _arr25 = _toArray(_arr24[0], 2),
  a = _arr25[0],
  b = _arr25[1];
var _arr27 = _toArray([a, b], 2),
  a = _arr27[0],
  b = _arr27[1];
((_ref28 = [a[1], a[0]]),
  (_arr29 = _toArray(_ref28, 2)),
  (a[0] = _arr29[0]),
  (a[1] = _arr29[1]),
  _ref28);
var _arr31 = _toArray([...foo, bar], 2),
  a = _arr31[0],
  b = _arr31[1];
var _arr33 = _toArray([foo(), bar], 2),
  a = _arr33[0],
  b = _arr33[1];
var _arr35 = _toArray([clazz.foo(), bar], 2),
  a = _arr35[0],
  b = _arr35[1];
var _arr37 = _toArray([clazz.foo, bar], 2),
  a = _arr37[0],
  b = _arr37[1];
var _arr39 = _toArray([, 2], 2),
  a = _arr39[0],
  b = _arr39[1];
((_ref40 = [1, 2]), (_arr41 = _toArray(_ref40, 2)), (a = _arr41[0]), (b = _arr41[1]), _ref40);
((_ref42 = [, 2]), (_arr43 = _toArray(_ref42, 2)), (a = _arr43[0]), (b = _arr43[1]), _ref42);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — array (input)',
    source: `var [a, [b], [c]] = ["hello", [", ", "junk"], ["world"]];
[a, [b], [c]] = ["hello", [", ", "junk"], ["world"]];
;
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref12, _arr13, _arr14, _arr15;
var _arr = _toArray(['hello', [', ', 'junk'], ['world']], 3),
  a = _arr[0],
  _arr10 = _toArray(_arr[1], 1),
  b = _arr10[0],
  _arr11 = _toArray(_arr[2], 1),
  c = _arr11[0];
((_ref12 = ['hello', [', ', 'junk'], ['world']]),
  (_arr13 = _toArray(_ref12, 3)),
  (a = _arr13[0]),
  (_arr14 = _toArray(_arr13[1], 1)),
  (b = _arr14[0]),
  (_arr15 = _toArray(_arr13[2], 1)),
  (c = _arr15[0]),
  _ref12);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment arrow function block (input)',
    source: `() => { [a, b] = [1, 2] }
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
() => {
  var _ref, _arr;
  ((_ref = [1, 2]), (_arr = _toArray(_ref, 2)), (a = _arr[0]), (b = _arr[1]), _ref);
};`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment arrow function no block (input)',
    source: `() => [a, b] = [1, 2]
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
() => {
  var _ref, _arr;
  return ((_ref = [1, 2]), (_arr = _toArray(_ref, 2)), (a = _arr[0]), (b = _arr[1]), _ref);
};`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment expression completion record (input)',
    source: `var x, y;
[x, y] = [1, 2];
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
var x, y;
((_ref = [1, 2]), (_arr = _toArray(_ref, 2)), (x = _arr[0]), (y = _arr[1]), _ref);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment expression pattern (input)',
    source: `var z = {};
var { x: { y } = {} } = z;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var z = {};
var _obj = _objectDestructuringEmpty(z),
  _value = _obj.x,
  _obj10 = _objectDestructuringEmpty(_value === void 0 ? {} : _value),
  y = _obj10.y;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment expression (input)',
    source: `console.log([x] = [123]);
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
console.log(((_ref = [123]), (_arr = _toArray(_ref, 1)), (x = _arr[0]), _ref));`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment sequence expression completion record (input)',
    source: `var x, y;
([x, y] = [1, 2], y);
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
var x, y;
((_ref = [1, 2]), (_arr = _toArray(_ref, 2)), (x = _arr[0]), (y = _arr[1]), _ref, y);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — assignment statement (input)',
    source: `[a, b] = f();
;
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
((_ref = f()), (_arr = _toArray(_ref, 2)), (a = _arr[0]), (b = _arr[1]), _ref);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — chained (exec)',
    source: `var a, b, c, d;
({ a, b } = ({ c, d } = { a: 1, b: 2, c: 3, d: 4}));
expect(a).toBe(1);
expect(b).toBe(2);
expect(c).toBe(3);
expect(d).toBe(4);
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref, _obj, _ref12, _obj13;
var a, b, c, d;
((_ref =
  ((_ref12 = {
    a: 1,
    b: 2,
    c: 3,
    d: 4,
  }),
  (_obj13 = _objectDestructuringEmpty(_ref12)),
  (c = _obj13.c),
  (d = _obj13.d),
  _ref12)),
  (_obj = _objectDestructuringEmpty(_ref)),
  (a = _obj.a),
  (b = _obj.b),
  _ref);
expect(a).toBe(1);
expect(b).toBe(2);
expect(c).toBe(3);
expect(d).toBe(4);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — check iterator return (exec)',
    source: `expect(() => {
  var [] = {
    [Symbol.iterator]: () => {
      return {
        return: () => {},
      };
    },
  };
}).toThrow(TypeError);

expect(() => {
  var [] = {
    [Symbol.iterator]: () => {
      return {
        return: () => ({}),
      };
    },
  };
}).not.toThrow();

expect(() => {
  var [x] = {
    [Symbol.iterator]: () => {
      return {
        next: () => ({ done: false, value: 1 }),
        return: () => {},
      };
    },
  };
}).toThrow(TypeError);

expect(() => {
  var [x] = {
    [Symbol.iterator]: () => {
      return {
        next: () => ({ done: false, value: 1 }),
        return: () => ({}),
      };
    },
  };
}).not.toThrow();
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
expect(() => {
  var _arr = _toArray(
    {
      [Symbol.iterator]: () => {
        return { return: () => {} };
      },
    },
    0,
  );
}).toThrow(TypeError);
expect(() => {
  var _arr12 = _toArray(
    {
      [Symbol.iterator]: () => {
        return { return: () => ({}) };
      },
    },
    0,
  );
}).not.toThrow();
expect(() => {
  var _arr14 = _toArray(
      {
        [Symbol.iterator]: () => {
          return {
            next: () => ({
              done: false,
              value: 1,
            }),
            return: () => {},
          };
        },
      },
      1,
    ),
    x = _arr14[0];
}).toThrow(TypeError);
expect(() => {
  var _arr16 = _toArray(
      {
        [Symbol.iterator]: () => {
          return {
            next: () => ({
              done: false,
              value: 1,
            }),
            return: () => ({}),
          };
        },
      },
      1,
    ),
    x = _arr16[0];
}).not.toThrow();`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — check iterator return (input)',
    source: `var [] = {
  [Symbol.iterator]: () => {
    return {
      return: () => {},
    };
  },
};

var [] = {
  [Symbol.iterator]: () => {
    return {
      return: () => ({}),
    };
  },
};

var [x] = {
  [Symbol.iterator]: () => {
    return {
      next: () => ({ done: false, value: 1 }),
      return: () => {},
    };
  },
};

var [x] = {
  [Symbol.iterator]: () => {
    return {
      next: () => ({ done: false, value: 1 }),
      return: () => ({}),
    };
  },
};
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _arr = _toArray(
  {
    [Symbol.iterator]: () => {
      return { return: () => {} };
    },
  },
  0,
);
var _arr10 = _toArray(
  {
    [Symbol.iterator]: () => {
      return { return: () => ({}) };
    },
  },
  0,
);
var _arr12 = _toArray(
    {
      [Symbol.iterator]: () => {
        return {
          next: () => ({
            done: false,
            value: 1,
          }),
          return: () => {},
        };
      },
    },
    1,
  ),
  x = _arr12[0];
var _arr14 = _toArray(
    {
      [Symbol.iterator]: () => {
        return {
          next: () => ({
            done: false,
            value: 1,
          }),
          return: () => ({}),
        };
      },
    },
    1,
  ),
  x = _arr14[0];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — check no hoisting when using template strings (input)',
    source: `const example = (obj) => {
  const foo = 'foo';
  const { [\`prefix_\${foo}\`]: _, ...rest } = obj;
};
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
const example = obj => {
  const foo = 'foo';
  const _obj = _objectDestructuringEmpty(obj),
    _key = _toPropertyKey(\`prefix_\${foo}\`),
    _ = _obj[_key],
    rest = _objectWithoutProperties(_obj, [_key]);
};`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — const (exec)',
    source: `const getState = () => ({});

const { data: { courses: oldCourses = [] } = {} } = getState();

expect(oldCourses).toEqual([]);
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
const getState = () => ({});
const _obj = _objectDestructuringEmpty(getState()),
  _value = _obj.data,
  _obj11 = _objectDestructuringEmpty(_value === void 0 ? {} : _value),
  _value12 = _obj11.courses,
  oldCourses = _value12 === void 0 ? [] : _value12;
expect(oldCourses).toEqual([]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — const (input)',
    source: `const { data: { courses: oldCourses = [] } = {} } = getState();
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
const _obj = _objectDestructuringEmpty(getState()),
  _value = _obj.data,
  _obj10 = _objectDestructuringEmpty(_value === void 0 ? {} : _value),
  _value11 = _obj10.courses,
  oldCourses = _value11 === void 0 ? [] : _value11;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — default precedence (exec)',
    source: `var f0 = function (a, b = a, c = b) {
  return [a, b, c];
};

expect(f0(1)).toEqual([1, 1, 1]);

var f1 = function ({a}, b = a, c = b) {
  return [a, b, c];
};

expect(f1({a: 1})).toEqual([1, 1, 1]);

var f2 = function ({a}, b = a, c = a) {
  return [a, b, c];
};

expect(f2({a: 1})).toEqual([1, 1, 1]);
`,
    filename: 'exec.js',
    output: `var f0 = function (a, b = a, c = b) {
  return [a, b, c];
};

expect(f0(1)).toEqual([1, 1, 1]);

var f1 = function ({ a }, b = a, c = b) {
  return [a, b, c];
};

expect(f1({ a: 1 })).toEqual([1, 1, 1]);

var f2 = function ({ a }, b = a, c = a) {
  return [a, b, c];
};

expect(f2({ a: 1 })).toEqual([1, 1, 1]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — default precedence (input)',
    source: `var f0 = function (a, b = a, c = b) {
  return [a, b, c];
};

expect(f0(1)).toEqual([1, 1, 1]);

var f1 = function ({a}, b = a, c = b) {
  return [a, b, c];
};

expect(f1({a: 1})).toEqual([1, 1, 1]);

var f2 = function ({a}, b = a, c = a) {
  return [a, b, c];
};

expect(f2({a: 1})).toEqual([1, 1, 1]);
`,
    filename: 'input.js',
    output: `var f0 = function (a, b = a, c = b) {
  return [a, b, c];
};

expect(f0(1)).toEqual([1, 1, 1]);

var f1 = function ({ a }, b = a, c = b) {
  return [a, b, c];
};

expect(f1({ a: 1 })).toEqual([1, 1, 1]);

var f2 = function ({ a }, b = a, c = a) {
  return [a, b, c];
};

expect(f2({ a: 1 })).toEqual([1, 1, 1]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — destructuring empty in for (input)',
    source: `for ( let x in y ) for ( ; ; ) var { } = x ;

for ( let x in y ) for ( var { } = x ; ; ) ;

for ( let x in y ) for ( ; { } = x ; {} = x ) var { } = x ;

for ( let { } = 0 ; 0 ; ) ;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref11, _obj12, _ref13, _obj14;
for (let x in y) for (;;) var _obj = _objectDestructuringEmpty(x);
for (let x in y) for (var _obj10 = _objectDestructuringEmpty(x); ;);
for (let x in y)
  for (
    ;
    (_ref11 = x), (_obj12 = _objectDestructuringEmpty(_ref11)), _ref11;
    _ref13 = x, _obj14 = _objectDestructuringEmpty(_ref13), _ref13
  )
    var _obj16 = _objectDestructuringEmpty(x);
for (let _obj18 = _objectDestructuringEmpty(0); 0;);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty array pattern (exec)',
    source: `expect(() => {
  var [] = null;
}).toThrow(TypeError);

expect(() => {
  var [] = 42;
}).toThrow(TypeError);

expect(() => {
  var [] = {};
}).toThrow(TypeError);

expect(() => {
  var [] = { [Symbol.iterator]: () => {} };
}).toThrow(TypeError);

expect(() => {
  var [] = [];
  var [] = [0, 1, 2];
  var [] = "foo";
  var [] = (function*() { throw new Error("Should not throw"); })();
  var [] = { [Symbol.iterator]: () => ({}) };
  var [] = { [Symbol.iterator]: () => () => {} };
  var [] = { [Symbol.iterator]: async function*() {} };
}).not.toThrow();

// iterator.return should be called
var returnCalled = false;
var [] = {
  [Symbol.iterator]: () => {
    return {
      return: () => {
        returnCalled = true;
        return {};
      },
    };
  },
};
expect(returnCalled).toStrictEqual(true);

// #15154
expect(() => {
  var [] = { [Symbol.iterator]: () => [] };
}).not.toThrow();

// #15168
expect(() => {
  var [] = { [Symbol.iterator]: () => async function* () {} };
}).not.toThrow();
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
expect(() => {
  var _arr = _toArray(null, 0);
}).toThrow(TypeError);
expect(() => {
  var _arr13 = _toArray(42, 0);
}).toThrow(TypeError);
expect(() => {
  var _arr15 = _toArray({}, 0);
}).toThrow(TypeError);
expect(() => {
  var _arr17 = _toArray({ [Symbol.iterator]: () => {} }, 0);
}).toThrow(TypeError);
expect(() => {
  var _arr19 = _toArray([], 0);
  var _arr21 = _toArray([0, 1, 2], 0);
  var _arr23 = _toArray('foo', 0);
  var _arr25 = _toArray(
    (function* () {
      throw new Error('Should not throw');
    })(),
    0,
  );
  var _arr27 = _toArray({ [Symbol.iterator]: () => ({}) }, 0);
  var _arr29 = _toArray({ [Symbol.iterator]: () => () => {} }, 0);
  var _arr31 = _toArray({ [Symbol.iterator]: async function* () {} }, 0);
}).not.toThrow();
// iterator.return should be called
var returnCalled = false;
var _arr33 = _toArray(
  {
    [Symbol.iterator]: () => {
      return {
        return: () => {
          returnCalled = true;
          return {};
        },
      };
    },
  },
  0,
);
expect(returnCalled).toStrictEqual(true);
// #15154
expect(() => {
  var _arr35 = _toArray({ [Symbol.iterator]: () => [] }, 0);
}).not.toThrow();
// #15168
expect(() => {
  var _arr37 = _toArray({ [Symbol.iterator]: () => async function* () {} }, 0);
}).not.toThrow();`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty array pattern (input)',
    source: `var [] = null;
var [] = 42;
var [] = {};
var [] = { [Symbol.iterator]: () => {} };

var [] = [];
var [] = [0, 1, 2];
var [] = "foo";
var [] = (function*() { throw new Error("Should not throw"); })();
var [] = { [Symbol.iterator]: () => ({}) };
var [] = { [Symbol.iterator]: () => () => {} };
var [] = { [Symbol.iterator]: async function*() {} };

// iterator.return should be called
var returnCalled = false;
var [] = {
  [Symbol.iterator]: () => {
    return {
      return: () => {
        returnCalled = true;
        return {};
      },
    };
  },
};

// #15154
var [] = { [Symbol.iterator]: () => [] };

// #15168
var [] = { [Symbol.iterator]: () => async function* () {} };
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _arr = _toArray(null, 0);
var _arr11 = _toArray(42, 0);
var _arr13 = _toArray({}, 0);
var _arr15 = _toArray({ [Symbol.iterator]: () => {} }, 0);
var _arr17 = _toArray([], 0);
var _arr19 = _toArray([0, 1, 2], 0);
var _arr21 = _toArray('foo', 0);
var _arr23 = _toArray(
  (function* () {
    throw new Error('Should not throw');
  })(),
  0,
);
var _arr25 = _toArray({ [Symbol.iterator]: () => ({}) }, 0);
var _arr27 = _toArray({ [Symbol.iterator]: () => () => {} }, 0);
var _arr29 = _toArray({ [Symbol.iterator]: async function* () {} }, 0);
// iterator.return should be called
var returnCalled = false;
var _arr31 = _toArray(
  {
    [Symbol.iterator]: () => {
      return {
        return: () => {
          returnCalled = true;
          return {};
        },
      };
    },
  },
  0,
);
// #15154
var _arr33 = _toArray({ [Symbol.iterator]: () => [] }, 0);
// #15168
var _arr35 = _toArray({ [Symbol.iterator]: () => async function* () {} }, 0);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty object pattern (exec)',
    source: `expect(function () {
  var {} = null;
}).toThrow("Cannot destructure null");
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
expect(function () {
  var _obj = _objectDestructuringEmpty(null);
}).toThrow('Cannot destructure null');`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty object pattern (input)',
    source: `var {} = null;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _obj = _objectDestructuringEmpty(null);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty string (exec)',
    source: `let [a] = '';

expect(a).toBe(undefined)
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
let _arr = _toArray('', 1),
  a = _arr[0];
expect(a).toBe(undefined);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty string (input)',
    source: `let [a] = '';
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
let _arr = _toArray('', 1),
  a = _arr[0];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — empty (input)',
    source: `var [, a, [b], [c], d] = ["foo", "hello", [", ", "junk"], ["world"]];
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _arr = _toArray(['foo', 'hello', [', ', 'junk'], ['world']], 5),
  a = _arr[1],
  _arr11 = _toArray(_arr[2], 1),
  b = _arr11[0],
  _arr12 = _toArray(_arr[3], 1),
  c = _arr12[0],
  d = _arr[4];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — es7 object rest builtins (input)',
    source: `var z = {};
var { ...x } = z;
var { x, ...y } = z;
var { [x]: x, ...y } = z;
(function({ x, ...y }) { });

({ x, y, ...z } = o);
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _extends = require('@babel/runtime/helpers/extends');
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
var _ref16, _obj17;
var z = {};
var _obj = _objectDestructuringEmpty(z),
  x = _extends({}, _obj);
var _obj12 = _objectDestructuringEmpty(z),
  x = _obj12.x,
  y = _objectWithoutProperties(_obj12, ['x']);
var _obj14 = _objectDestructuringEmpty(z),
  _key = _toPropertyKey(x),
  x = _obj14[_key],
  y = _objectWithoutProperties(_obj14, [_key]);
(function ({ x, ...y }) {});
((_ref16 = o),
  (_obj17 = _objectDestructuringEmpty(_ref16)),
  (x = _obj17.x),
  (y = _obj17.y),
  (z = _objectWithoutProperties(_obj17, ['x', 'y'])),
  _ref16);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — export variable (input)',
    source: `
export let {a, b, c: {d, e: {f = 4}}} = {};
`,
    filename: 'input.mjs',
    output: `'use strict';
import _babelHelper from '@babel/runtime/helpers/objectDestructuringEmpty';
var _objectDestructuringEmpty2 = { objectDestructuringEmpty: _babelHelper };
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
export let _obj = _objectDestructuringEmpty({}),
  a = _obj.a,
  b = _obj.b,
  _obj11 = _objectDestructuringEmpty(_obj.c),
  d = _obj11.d,
  _obj12 = _objectDestructuringEmpty(_obj11.e),
  _value = _obj12.f,
  f = _value === void 0 ? 4 : _value;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — for let nest (input)',
    source: `for (let [[x] = [1]] = [];  ;  ) {
}`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
for (
  let _arr = _toArray([], 1),
    _value = _arr[0],
    _arr9 = _toArray(_value === void 0 ? [1] : _value, 1),
    x = _arr9[0];
  ;
) {}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — for let (input)',
    source: `for (let [ i, n ] = range; ; ) {
}
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
for (let _arr = _toArray(range, 2), i = _arr[0], n = _arr[1]; ;) {}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — for of shadowed block scoped (exec)',
    source: `var O = {
  a: "a"
}
const a = "a";
for (const { [a]: _ } of [O]) { const a = "A"; }

var _;
for ({ [a]: _ } of [O]) { const a = "A"; }
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref11, _obj12, _key13;
var O = { a: 'a' };
const a = 'a';
for (const _ref of [O]) {
  const _obj = _objectDestructuringEmpty(_ref),
    _key = a,
    _ = _obj[_key];
  {
    const a = 'A';
  }
}
var _;
for (_ref11 of [O]) {
  ((_obj12 = _objectDestructuringEmpty(_ref11)), (_key13 = a), (_ = _obj12[_key13]));
  {
    const a = 'A';
  }
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — for of shadowed block scoped (input)',
    source: `var O = {
  a: "a"
}
const a = "a";
for (const { [a]: _ } of [O]) { const a = "A"; }

var _;
for ({ [a]: _ } of [O]) { const a = "A"; }
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref11, _obj12, _key13;
var O = { a: 'a' };
const a = 'a';
for (const _ref of [O]) {
  const _obj = _objectDestructuringEmpty(_ref),
    _key = a,
    _ = _obj[_key];
  {
    const a = 'A';
  }
}
var _;
for (_ref11 of [O]) {
  ((_obj12 = _objectDestructuringEmpty(_ref11)), (_key13 = a), (_ = _obj12[_key13]));
  {
    const a = 'A';
  }
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — for of (input)',
    source: `for (var [ name, before, after ] of test.expectation.registers) {

}

for ([ name, before, after ] of test.expectation.registers) {

}
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref11, _arr12;
for (var _ref of test.expectation.registers) {
  var _arr = _toArray(_ref, 3),
    name = _arr[0],
    before = _arr[1],
    after = _arr[2];
  {
  }
}
for (_ref11 of test.expectation.registers) {
  ((_arr12 = _toArray(_ref11, 3)), (name = _arr12[0]), (before = _arr12[1]), (after = _arr12[2]));
  {
  }
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — function key with object rest spread (exec)',
    source: `const { [(() => 1)()]: a, ...rest } = { 1: "a" };

expect(a).toBe("a");
expect(rest).toEqual({});
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
const _obj = _objectDestructuringEmpty({ 1: 'a' }),
  _key = _toPropertyKey((() => 1)()),
  a = _obj[_key],
  rest = _objectWithoutProperties(_obj, [_key]);
expect(a).toBe('a');
expect(rest).toEqual({});`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — inherited array (exec)',
    source: `class ExtendedArray extends Array {
  constructor(...args) {
    super(...args);
  }
}

let extArr = new ExtendedArray(1,2,3,4,5);
let [first, second , ...rest] = extArr;

expect(Object.getPrototypeOf(rest).constructor.name).toBe("Array");
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
class ExtendedArray extends Array {
  constructor(...args) {
    super(...args);
  }
}
let extArr = new ExtendedArray(1, 2, 3, 4, 5);
let _arr = _toConsumableArray(extArr),
  first = _arr[0],
  second = _arr[1],
  rest = _arr.slice(2);
expect(Object.getPrototypeOf(rest).constructor.name).toBe('Array');`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — init hole (exec)',
    source: `let [x = 23] = [,];
expect(x).toEqual(23);

const [y = 24, z] = [, 42];
expect(y).toEqual(24);
expect(z).toEqual(42);

function* foo() {
    yield 1;
    yield 2;
}

let bar = foo();

const [a = bar.next().value, b] = [, bar.next().value];

expect(a).toEqual(2);
expect(b).toEqual(1);

const arr = [c = 42] = [,];
expect(c).toEqual(42);
expect(arr).toStrictEqual([,]);

var iterCount = 0;

for (const [x = 23] = [,]; iterCount < 1; ) {
    expect(x).toEqual(23);
    // another statement

    iterCount += 1;
}

expect(iterCount).toEqual(1);

const [...d] = [,];
const [...{ 0: e }] = [,];

expect(d).toStrictEqual([undefined,]);
expect(e).toEqual(undefined);

const [f] = [,];
expect(f).toEqual(undefined);

let [g] = [,];
expect(g).toEqual(undefined);

let thrown;
try {
  thrown = false;
  [{}] = [,];
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);

try {
  thrown = false;
  [[]] = [,];
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref31, _arr32, _value33, _ref46, _arr47, _obj48, _ref49, _arr50, _arr51;
let _arr = _toArray([,], 1),
  _value = _arr[0],
  x = _value === void 0 ? 23 : _value;
expect(x).toEqual(23);
const _arr26 = _toArray([, 42], 2),
  _value27 = _arr26[0],
  y = _value27 === void 0 ? 24 : _value27,
  z = _arr26[1];
expect(y).toEqual(24);
expect(z).toEqual(42);
function* foo() {
  yield 1;
  yield 2;
}
let bar = foo();
const _arr29 = _toArray([, bar.next().value], 2),
  _value30 = _arr29[0],
  a = _value30 === void 0 ? bar.next().value : _value30,
  b = _arr29[1];
expect(a).toEqual(2);
expect(b).toEqual(1);
const arr =
  ((_ref31 = [,]),
  (_arr32 = _toArray(_ref31, 1)),
  (_value33 = _arr32[0]),
  (c = _value33 === void 0 ? 42 : _value33),
  _ref31);
expect(c).toEqual(42);
expect(arr).toStrictEqual([,]);
var iterCount = 0;
for (
  const _arr35 = _toArray([,], 1), _value36 = _arr35[0], x = _value36 === void 0 ? 23 : _value36;
  iterCount < 1;
) {
  expect(x).toEqual(23);
  // another statement
  iterCount += 1;
}
expect(iterCount).toEqual(1);
const _arr38 = _toConsumableArray([,]),
  d = _arr38;
const _arr40 = _toConsumableArray([,]),
  _obj = _objectDestructuringEmpty(_arr40),
  e = _obj[0];
expect(d).toStrictEqual([undefined]);
expect(e).toEqual(undefined);
const _arr43 = _toArray([,], 1),
  f = _arr43[0];
expect(f).toEqual(undefined);
let _arr45 = _toArray([,], 1),
  g = _arr45[0];
expect(g).toEqual(undefined);
let thrown;
try {
  thrown = false;
  ((_ref46 = [,]),
    (_arr47 = _toArray(_ref46, 1)),
    (_obj48 = _objectDestructuringEmpty(_arr47[0])),
    _ref46);
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);
try {
  thrown = false;
  ((_ref49 = [,]), (_arr50 = _toArray(_ref49, 1)), (_arr51 = _toArray(_arr50[0], 0)), _ref49);
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — init hole (input)',
    source: `let [x = 23] = [,];
expect(x).toEqual(23);

const [y = 24, z] = [, 42];
expect(y).toEqual(24);
expect(z).toEqual(42);

function* foo() {
    yield 1;
    yield 2;
}

let bar = foo();

const [a = bar.next().value, b] = [, bar.next().value];

expect(a).toEqual(2);
expect(b).toEqual(1);

const arr = [c = 42] = [,];
expect(c).toEqual(42);
expect(arr).toStrictEqual([,]);

var iterCount = 0;

for (const [x = 23] = [,]; iterCount < 1; ) {
    expect(x).toEqual(23);
    // another statement

    iterCount += 1;
}

expect(iterCount).toEqual(1);

const [...d] = [,];
const [...{ 0: e }] = [,];

expect(d).toStrictEqual([,]);
expect(e).toEqual(undefined);

const [f] = [,];
expect(f).toEqual(undefined);

let [g] = [,];
expect(g).toEqual(undefined);

let thrown;
try {
  thrown = false;
  [{}] = [,];
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);

try {
  thrown = false;
  [[]] = [,];
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _ref31, _arr32, _value33, _ref46, _arr47, _obj48, _ref49, _arr50, _arr51;
let _arr = _toArray([,], 1),
  _value = _arr[0],
  x = _value === void 0 ? 23 : _value;
expect(x).toEqual(23);
const _arr26 = _toArray([, 42], 2),
  _value27 = _arr26[0],
  y = _value27 === void 0 ? 24 : _value27,
  z = _arr26[1];
expect(y).toEqual(24);
expect(z).toEqual(42);
function* foo() {
  yield 1;
  yield 2;
}
let bar = foo();
const _arr29 = _toArray([, bar.next().value], 2),
  _value30 = _arr29[0],
  a = _value30 === void 0 ? bar.next().value : _value30,
  b = _arr29[1];
expect(a).toEqual(2);
expect(b).toEqual(1);
const arr =
  ((_ref31 = [,]),
  (_arr32 = _toArray(_ref31, 1)),
  (_value33 = _arr32[0]),
  (c = _value33 === void 0 ? 42 : _value33),
  _ref31);
expect(c).toEqual(42);
expect(arr).toStrictEqual([,]);
var iterCount = 0;
for (
  const _arr35 = _toArray([,], 1), _value36 = _arr35[0], x = _value36 === void 0 ? 23 : _value36;
  iterCount < 1;
) {
  expect(x).toEqual(23);
  // another statement
  iterCount += 1;
}
expect(iterCount).toEqual(1);
const _arr38 = _toConsumableArray([,]),
  d = _arr38;
const _arr40 = _toConsumableArray([,]),
  _obj = _objectDestructuringEmpty(_arr40),
  e = _obj[0];
expect(d).toStrictEqual([,]);
expect(e).toEqual(undefined);
const _arr43 = _toArray([,], 1),
  f = _arr43[0];
expect(f).toEqual(undefined);
let _arr45 = _toArray([,], 1),
  g = _arr45[0];
expect(g).toEqual(undefined);
let thrown;
try {
  thrown = false;
  ((_ref46 = [,]),
    (_arr47 = _toArray(_ref46, 1)),
    (_obj48 = _objectDestructuringEmpty(_arr47[0])),
    _ref46);
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);
try {
  thrown = false;
  ((_ref49 = [,]), (_arr50 = _toArray(_ref49, 1)), (_arr51 = _toArray(_arr50[0], 0)), _ref49);
} catch (e) {
  thrown = true;
}
expect(thrown).toEqual(true);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 3081 (input)',
    source: `let list = [1, 2, 3, 4];
for (let i = 0, { length } = list; i < length; i++) {
  list[i];
}
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
let list = [1, 2, 3, 4];
for (let i = 0, _obj = _objectDestructuringEmpty(list), length = _obj.length; i < length; i++) {
  list[i];
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 5090 (exec)',
    source: `const assign = function([...arr], index, value) {
  arr[index] = value;
  return arr;
}

const arr = [1, 2, 3];
assign(arr, 1, 42);

expect(arr).toEqual([1, 2, 3]);
`,
    filename: 'exec.js',
    output: `const assign = function ([...arr], index, value) {
  arr[index] = value;
  return arr;
};

const arr = [1, 2, 3];
assign(arr, 1, 42);

expect(arr).toEqual([1, 2, 3]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 5628 (input)',
    source: `(function () {
  let q;
  let w;
  let e;
  if (true) [q, w, e] = [1, 2, 3].map(()=>123);
})();
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
(function () {
  var _ref, _arr;
  let q;
  let w;
  let e;
  if (true)
    ((_ref = [1, 2, 3].map(() => 123)),
      (_arr = _toArray(_ref, 3)),
      (q = _arr[0]),
      (w = _arr[1]),
      (e = _arr[2]),
      _ref);
})();`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 5744 (input)',
    source: `if (true) [a, b] = [b, a];
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
if (true) ((_ref = [b, a]), (_arr = _toArray(_ref, 2)), (a = _arr[0]), (b = _arr[1]), _ref);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 6373 (input)',
    source: `import { NestedObjects } from "./some-module"

const { Foo, Bar } = NestedObjects
`,
    filename: 'input.mjs',
    output: `'use strict';
import _babelHelper from '@babel/runtime/helpers/objectDestructuringEmpty';
var _objectDestructuringEmpty2 = { objectDestructuringEmpty: _babelHelper };
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
import { NestedObjects } from './some-module';
const _obj = _objectDestructuringEmpty(NestedObjects),
  Foo = _obj.Foo,
  Bar = _obj.Bar;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — issue 9834 (input)',
    source: `const input = {};

const {
  given_name: givenName,
  'last_name': lastName,
  [\`country\`]: country,
  [prefix + 'state']: state,
  [\`\${prefix}consents\`]: consents,
  ...rest
} = input;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
const input = {};
const _obj = _objectDestructuringEmpty(input),
  givenName = _obj.given_name,
  lastName = _obj['last_name'],
  _key = _toPropertyKey(\`country\`),
  country = _obj[_key],
  _key16 = _toPropertyKey(prefix + 'state'),
  state = _obj[_key16],
  _key17 = _toPropertyKey(\`\${prefix}consents\`),
  consents = _obj[_key17],
  rest = _objectWithoutProperties(_obj, ['given_name', 'last_name', _key, _key16, _key17]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — known array (input)',
    source: `var z = [];
var [x, ...y] = z;
`,
    filename: 'input.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
var z = [];
var _arr = _toConsumableArray(z),
  x = _arr[0],
  y = _arr.slice(1);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — member expression (input)',
    source: `[foo.foo, foo.bar] = [1, 2];
;
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _ref, _arr;
((_ref = [1, 2]), (_arr = _toArray(_ref, 2)), (foo.foo = _arr[0]), (foo.bar = _arr[1]), _ref);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — mixed (input)',
    source: `var rect = {};
var {topLeft: [x1, y1], bottomRight: [x2, y2] } = rect;
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var rect = {};
var _obj = _objectDestructuringEmpty(rect),
  _arr = _toArray(_obj.topLeft, 2),
  x1 = _arr[0],
  y1 = _arr[1],
  _arr13 = _toArray(_obj.bottomRight, 2),
  x2 = _arr13[0],
  y2 = _arr13[1];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — multiple (input)',
    source: `var coords = [1, 2];
var { x, y } = coords,
    foo = "bar";
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var coords = [1, 2];
var _obj = _objectDestructuringEmpty(coords),
  x = _obj.x,
  y = _obj.y,
  foo = 'bar';`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — next eval once (exec)',
    source: `let gets = 0;
let it = {
  [Symbol.iterator]: () => ({
    get next() {
      gets++;
      let i = 0;
      return () => ({ done: false, value: i++ });
    },
  }),
};

let [] = it;
expect(gets).toBe(1);

let [a] = it;
expect(gets).toBe(2);
expect(a).toBe(0);

let [b, c] = it;
expect(gets).toBe(3);
expect(b).toBe(0);
expect(c).toBe(1);
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
let gets = 0;
let it = {
  [Symbol.iterator]: () => ({
    get next() {
      gets++;
      let i = 0;
      return () => ({
        done: false,
        value: i++,
      });
    },
  }),
};
let _arr = _toArray(it, 0);
expect(gets).toBe(1);
let _arr16 = _toArray(it, 1),
  a = _arr16[0];
expect(gets).toBe(2);
expect(a).toBe(0);
let _arr18 = _toArray(it, 2),
  b = _arr18[0],
  c = _arr18[1];
expect(gets).toBe(3);
expect(b).toBe(0);
expect(c).toBe(1);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — non iterable (exec)',
    source: `var foo, bar;

expect(
  () => [foo, bar] = undefined
).toThrow(/destructure non-iterable/);

expect(
  () => [foo, bar] = {}
).toThrow(/destructure non-iterable/);

global.Symbol = void 0;

expect(
  () => [foo, bar] = {}
).toThrow(/destructure non-iterable/);
`,
    filename: 'exec.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
var foo, bar;
expect(() => {
  var _ref, _arr;
  return ((_ref = undefined), (_arr = _toArray(_ref, 2)), (foo = _arr[0]), (bar = _arr[1]), _ref);
}).toThrow(/destructure non-iterable/);
expect(() => {
  var _ref12, _arr13;
  return (
    (_ref12 = {}), (_arr13 = _toArray(_ref12, 2)), (foo = _arr13[0]), (bar = _arr13[1]), _ref12
  );
}).toThrow(/destructure non-iterable/);
global.Symbol = void 0;
expect(() => {
  var _ref14, _arr15;
  return (
    (_ref14 = {}), (_arr15 = _toArray(_ref14, 2)), (foo = _arr15[0]), (bar = _arr15[1]), _ref14
  );
}).toThrow(/destructure non-iterable/);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — number key with object rest spread (exec)',
    source: `const foo = {
  1: "a",
  2: "b",
  3: "c",
};

const { [1]: bar, ...rest } = foo;

expect(bar).toBe("a");
expect(rest).toEqual({ 2: "b", 3: "c" });
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
const foo = {
  1: 'a',
  2: 'b',
  3: 'c',
};
const _obj = _objectDestructuringEmpty(foo),
  _key = _toPropertyKey(1),
  bar = _obj[_key],
  rest = _objectWithoutProperties(_obj, [_key]);
expect(bar).toBe('a');
expect(rest).toEqual({
  2: 'b',
  3: 'c',
});`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — object advanced (input)',
    source: `var rect = {};
var {topLeft: {x: x1, y: y1}, bottomRight: {x: x2, y: y2}} = rect;
var { 3: foo, 5: bar } = [0, 1, 2, 3, 4, 5, 6];
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var rect = {};
var _obj = _objectDestructuringEmpty(rect),
  _obj14 = _objectDestructuringEmpty(_obj.topLeft),
  x1 = _obj14.x,
  y1 = _obj14.y,
  _obj15 = _objectDestructuringEmpty(_obj.bottomRight),
  x2 = _obj15.x,
  y2 = _obj15.y;
var _obj17 = _objectDestructuringEmpty([0, 1, 2, 3, 4, 5, 6]),
  foo = _obj17[3],
  bar = _obj17[5];`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — object basic (input)',
    source: `var coords = [1, 2];
var { x, y } = coords;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var coords = [1, 2];
var _obj = _objectDestructuringEmpty(coords),
  x = _obj.x,
  y = _obj.y;`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — object rest impure computed keys (exec)',
    source: `var key, x, y, z;
// impure
key = 1;
var { [key++]: y, ...x } = { 1: 1, a: 1 };
expect(x).toEqual({ a: 1 });
expect(key).toBe(2);
expect(1).toBe(y);

// takes care of the order

key = 1;
var { [++key]: y, [++key]: z, ...rest} = {2: 2, 3: 3};
expect(y).toBe(2);
expect(z).toBe(3);

// pure, computed property should remain as-is
key = 2;
({ [key]: y, z, ...x } = {2: "two", z: "zee"});
expect(y).toBe("two");
expect(x).toEqual({});
expect(z).toBe("zee");

// rhs evaluated before lhs
var order = [];
function left() {
  order.push("left");
  return 0;
}
function right() {
  order.push("right");
  return {};
}
var { [left()]: y, ...x} = right();
expect(order).toEqual(["right", "left"]);
`,
    filename: 'exec.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
var _ref21, _obj22, _key23;
var key, x, y, z;
// impure
key = 1;
var _obj = _objectDestructuringEmpty({
    1: 1,
    a: 1,
  }),
  _key = _toPropertyKey(key++),
  y = _obj[_key],
  x = _objectWithoutProperties(_obj, [_key]);
expect(x).toEqual({ a: 1 });
expect(key).toBe(2);
expect(1).toBe(y);
// takes care of the order
key = 1;
var _obj18 = _objectDestructuringEmpty({
    2: 2,
    3: 3,
  }),
  _key19 = _toPropertyKey(++key),
  y = _obj18[_key19],
  _key20 = _toPropertyKey(++key),
  z = _obj18[_key20],
  rest = _objectWithoutProperties(_obj18, [_key19, _key20]);
expect(y).toBe(2);
expect(z).toBe(3);
// pure, computed property should remain as-is
key = 2;
((_ref21 = {
  2: 'two',
  z: 'zee',
}),
  (_obj22 = _objectDestructuringEmpty(_ref21)),
  (_key23 = _toPropertyKey(key)),
  (y = _obj22[_key23]),
  (z = _obj22.z),
  (x = _objectWithoutProperties(_obj22, [_key23, 'z'])),
  _ref21);
expect(y).toBe('two');
expect(x).toEqual({});
expect(z).toBe('zee');
// rhs evaluated before lhs
var order = [];
function left() {
  order.push('left');
  return 0;
}
function right() {
  order.push('right');
  return {};
}
var _obj25 = _objectDestructuringEmpty(right()),
  _key26 = _toPropertyKey(left()),
  y = _obj25[_key26],
  x = _objectWithoutProperties(_obj25, [_key26]);
expect(order).toEqual(['right', 'left']);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — object rest impure computed keys (input)',
    source: `var { [fn()]: x, ...y } = z;
`,
    filename: 'input.js',
    output: `var _objectDestructuringEmpty2 = {
  objectDestructuringEmpty: require('@babel/runtime/helpers/objectDestructuringEmpty'),
};
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
var _objectWithoutProperties = require('@babel/runtime/helpers/objectWithoutProperties');
var _toPropertyKey = require('@babel/runtime/helpers/toPropertyKey');
var _obj = _objectDestructuringEmpty(z),
  _key = _toPropertyKey(fn()),
  x = _obj[_key],
  y = _objectWithoutProperties(_obj, [_key]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — parameters (input)',
    source: `function somethingAdvanced({topLeft: {x: x1, y: y1} = {}, bottomRight: {x: x2, y: y2} = {}}, p2, p3){

}

function unpackObject({title: title, author: author}) {
  return title + " " + author;
}

console.log(unpackObject({title: "title", author: "author"}));

var unpackArray = function ([a, b, c], [x, y, z]) {
  return a+b+c;
};

console.log(unpackArray(["hello", ", ", "world"], [1, 2, 3]));
`,
    filename: 'input.js',
    output: `function somethingAdvanced(
  { topLeft: { x: x1, y: y1 } = {}, bottomRight: { x: x2, y: y2 } = {} },
  p2,
  p3,
) {}

function unpackObject({ title: title, author: author }) {
  return title + ' ' + author;
}

console.log(unpackObject({ title: 'title', author: 'author' }));

var unpackArray = function ([a, b, c], [x, y, z]) {
  return a + b + c;
};

console.log(unpackArray(['hello', ', ', 'world'], [1, 2, 3]));`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — spread generator (exec)',
    source: `function* f() {
  for (var i = 0; i < 3; i++) {
    yield i;
  }
}
var [...xs] = f();
expect(xs).toEqual([0, 1, 2]);
`,
    filename: 'exec.js',
    output: `var _toConsumableArray = require('@babel/runtime/helpers/toConsumableArray');
function* f() {
  for (var i = 0; i < 3; i++) {
    yield i;
  }
}
var _arr = _toConsumableArray(f()),
  xs = _arr;
expect(xs).toEqual([0, 1, 2]);`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'destructuring — spread (input)',
    source: `function isSorted([x, y, ...wow]) {
  if (!zs.length) return true
  if (y > x) return isSorted(zs)
  return false
}
`,
    filename: 'input.js',
    output: `function isSorted([x, y, ...wow]) {
  if (!zs.length) return true;
  if (y > x) return isSorted(zs);
  return false;
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'regression — 11210 (input)',
    source: `export default class A {
  handle = value => {
    ({ value } = {});
  }
}
`,
    filename: 'input.mjs',
    output: `'use strict';
import _babelHelper from '@babel/runtime/helpers/objectDestructuringEmpty';
var _objectDestructuringEmpty2 = { objectDestructuringEmpty: _babelHelper };
function _objectDestructuringEmpty(t) {
  return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
}
export default class A {
  handle = value => {
    var _ref, _obj;
    ((_ref = {}), (_obj = _objectDestructuringEmpty(_ref)), (value = _obj.value), _ref);
  };
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'regression — 8528 (input)',
    source: `function isBetween(x, a, b) {
  if (a > b) [a, b] = [b, a];
  return x > a && x < b;
}
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
function isBetween(x, a, b) {
  var _ref, _arr;
  if (a > b) ((_ref = [b, a]), (_arr = _toArray(_ref, 2)), (a = _arr[0]), (b = _arr[1]), _ref);
  return x > a && x < b;
}`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
  {
    title: 'sourcemap — declaration loc (input)',
    source: `const fn = (arg) => {
  var [x, y] = arg;
}
`,
    filename: 'input.js',
    output: `var _toArray = require('@babel/runtime/helpers/slicedToArray');
const fn = arg => {
  var _arr = _toArray(arg, 2),
    x = _arr[0],
    y = _arr[1];
};`,
    modes: [
      {
        title: 'runtime',
        options: {
          transforms: {
            destructuring: true,
          },
          helpers: {
            mode: 'runtime',
            moduleName: '@babel/runtime',
            version: '7.29.7',
          },
        },
      },
    ],
  },
] as const satisfies readonly FixtureCase[];

runFixtures(fixtureCases);
