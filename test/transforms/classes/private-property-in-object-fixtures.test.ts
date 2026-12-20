import { runFixtures, type FixtureCase } from '../fixture';

export const fixtureCases = [
  {
    title: 'assumption privateFieldsAsProperties — accessor (input)',
    source: `class Foo {
  get #foo() {}

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  function _initialize() {
    Object.defineProperty(this, _foo, {
      get: function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      },
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — compiled classes (input)',
    source: `class Foo {
  static #foo = "foo";
  #bar = "bar";

  static test() {
    return #foo in Foo;
  }

  test() {
    return #bar in this;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _bar = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_bar');
  function _initialize() {
    Object.defineProperty(this, _bar, {
      writable: true,
      value: 'bar',
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(Foo), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(this), _bar);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  Object.defineProperty(Foo, _foo, {
    writable: true,
    value: 'foo',
  });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — field (input)',
    source: `class Foo {
  #foo = 1;

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  function _initialize() {
    Object.defineProperty(this, _foo, {
      writable: true,
      value: 1,
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — method (exec)',
    source: `class Foo {
  #foo() { }
  #foo2() { }

  test(other) {
    return #foo in other;
  }
  test2(other) {
    return #foo2 in other;
  }
}

const cl = new Foo();

expect(cl.test({})).toBe(false);
expect(cl.test(cl)).toBe(true);
expect(cl.test2({})).toBe(false);
expect(cl.test2(cl)).toBe(true);
`,
    filename: 'exec.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _foo2 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo2');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  var _privateMethod15 = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _foo, { value: _privateMethod });
    Object.defineProperty(this, _foo2, { value: _privateMethod15 });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo.prototype, 'test2', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo2);
      },
      'name',
      {
        value: 'test2',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();
const cl = new Foo();
expect(cl.test({})).toBe(false);
expect(cl.test(cl)).toBe(true);
expect(cl.test2({})).toBe(false);
expect(cl.test2(cl)).toBe(true);`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — method (input)',
    source: `class Foo {
  #foo() { }
  #foo2() { }

  test(other) {
    return #foo in other;
  }
  test2(other) {
    return #foo2 in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _foo2 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo2');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  var _privateMethod14 = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _foo, { value: _privateMethod });
    Object.defineProperty(this, _foo2, { value: _privateMethod14 });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo.prototype, 'test2', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo2);
      },
      'name',
      {
        value: 'test2',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — nested class other redeclared (input)',
    source: `class Foo {
  #foo = 1;
  #bar = 1;

  test() {
    class Nested {
      #bar = 2;

      test() {
        #foo in this;
        #bar in this;
      }
    }

    #foo in this;
    #bar in this;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _bar = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_bar');
  function _initialize() {
    Object.defineProperty(this, _foo, {
      writable: true,
      value: 1,
    });
    Object.defineProperty(this, _bar, {
      writable: true,
      value: 1,
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        let Nested = (() => {
          'use strict';
          var _bar17 =
            _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Nested_bar');
          function _initialize19() {
            Object.defineProperty(this, _bar17, {
              writable: true,
              value: 2,
            });
          }
          const Nested = function Nested() {
            if (!new.target) throw new TypeError('Cannot call a class as a function');
            _initialize19.call(this);
          };
          Object.defineProperty(Nested.prototype, 'test', {
            value: Object.defineProperty(
              function () {
                if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
                Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo);
                Object.prototype.hasOwnProperty.call(_checkInRHS(this), _bar17);
              },
              'name',
              {
                value: 'test',
                configurable: true,
              },
            ),
            writable: true,
            configurable: true,
          });
          Object.defineProperty(Nested, 'prototype', { writable: false });
          return Nested;
        })();
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _bar);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — nested class redeclared (input)',
    source: `class Foo {
  #foo = 1;

  test() {
    class Nested {
      #foo = 2;

      test() {
        #foo in this;
      }
    }

    #foo in this;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  function _initialize() {
    Object.defineProperty(this, _foo, {
      writable: true,
      value: 1,
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        let Nested = (() => {
          'use strict';
          var _foo15 =
            _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Nested_foo');
          function _initialize17() {
            Object.defineProperty(this, _foo15, {
              writable: true,
              value: 2,
            });
          }
          const Nested = function Nested() {
            if (!new.target) throw new TypeError('Cannot call a class as a function');
            _initialize17.call(this);
          };
          Object.defineProperty(Nested.prototype, 'test', {
            value: Object.defineProperty(
              function () {
                if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
                Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo15);
              },
              'name',
              {
                value: 'test',
                configurable: true,
              },
            ),
            writable: true,
            configurable: true,
          });
          Object.defineProperty(Nested, 'prototype', { writable: false });
          return Nested;
        })();
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — nested class (input)',
    source: `class Foo {
  #foo = 1;

  test() {
    class Nested {
      test() {
        #foo in this;
      }
    }

    #foo in this;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  function _initialize() {
    Object.defineProperty(this, _foo, {
      writable: true,
      value: 1,
    });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        let Nested = (() => {
          'use strict';
          const Nested = function Nested() {
            if (!new.target) throw new TypeError('Cannot call a class as a function');
          };
          Object.defineProperty(Nested.prototype, 'test', {
            value: Object.defineProperty(
              function () {
                if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
                Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo);
              },
              'name',
              {
                value: 'test',
                configurable: true,
              },
            ),
            writable: true,
            configurable: true,
          });
          Object.defineProperty(Nested, 'prototype', { writable: false });
          return Nested;
        })();
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — rhs not object (exec)',
    source: `expect(() => class { static #p = #p in 0 }).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() => class { static #p = #p in "" }).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() => class { static #p = #p in true }).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() => class { static #p = #p in void 0 }).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() => class { static #p = #p in null }).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() => class { static #p = #p in Symbol.iterator }).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() => class { static #p = #p in 0n }).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);

expect(() => class { static #p() {}; static q = #p in 0 }).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() => class { static #p() {}; static q = #p in "" }).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() => class { static #p() {}; static q = #p in true }).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() => class { static #p() {}; static q = #p in void 0 }).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() => class { static #p() {}; static q = #p in null }).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() => class { static #p() {}; static q = #p in Symbol.iterator }).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() => class { static #p() {}; static q = #p in 0n }).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);

expect(() => new class { #p = #p in 0 }).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() => new class { #p = #p in "" }).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() => new class { #p = #p in true }).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() => new class { #p = #p in void 0 }).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() => new class { #p = #p in null }).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() => new class { #p = #p in Symbol.iterator }).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() => new class { #p = #p in 0n }).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);

expect(() => new class { #p() {}; q = #p in 0 }).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() => new class { #p() {}; q = #p in "" }).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() => new class { #p() {}; q = #p in true }).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() => new class { #p() {}; q = #p in void 0 }).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() => new class { #p() {}; q = #p in null }).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() => new class { #p() {}; q = #p in Symbol.iterator }).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() => new class { #p() {}; q = #p in 0n }).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);
`,
    filename: 'exec.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
expect(() =>
  (() => {
    'use strict';
    var _p = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class_p');
    const _Class = function _Class() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class, 'prototype', { writable: false });
    Object.defineProperty(_Class, _p, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(0), _p),
    });
    return _Class;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() =>
  (() => {
    'use strict';
    var _p15 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class14_p');
    const _Class14 = function _Class14() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class14, 'prototype', { writable: false });
    Object.defineProperty(_Class14, _p15, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(''), _p15),
    });
    return _Class14;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() =>
  (() => {
    'use strict';
    var _p20 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class19_p');
    const _Class19 = function _Class19() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class19, 'prototype', { writable: false });
    Object.defineProperty(_Class19, _p20, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(true), _p20),
    });
    return _Class19;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() =>
  (() => {
    'use strict';
    var _p25 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class24_p');
    const _Class24 = function _Class24() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class24, 'prototype', { writable: false });
    Object.defineProperty(_Class24, _p25, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(void 0), _p25),
    });
    return _Class24;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() =>
  (() => {
    'use strict';
    var _p30 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class29_p');
    const _Class29 = function _Class29() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class29, 'prototype', { writable: false });
    Object.defineProperty(_Class29, _p30, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(null), _p30),
    });
    return _Class29;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() =>
  (() => {
    'use strict';
    var _p35 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class34_p');
    const _Class34 = function _Class34() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class34, 'prototype', { writable: false });
    Object.defineProperty(_Class34, _p35, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(Symbol.iterator), _p35),
    });
    return _Class34;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() =>
  (() => {
    'use strict';
    var _p40 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class39_p');
    const _Class39 = function _Class39() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class39, 'prototype', { writable: false });
    Object.defineProperty(_Class39, _p40, {
      writable: true,
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(0n), _p40),
    });
    return _Class39;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);
expect(() =>
  (() => {
    'use strict';
    var _p45 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class44_p');
    var _privateMethod46 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class44 = function _Class44() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class44, 'prototype', { writable: false });
    Object.defineProperty(_Class44, _p45, { value: _privateMethod46 });
    Object.defineProperty(_Class44, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(0), _p45),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class44;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(() =>
  (() => {
    'use strict';
    var _p50 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class49_p');
    var _privateMethod51 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class49 = function _Class49() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class49, 'prototype', { writable: false });
    Object.defineProperty(_Class49, _p50, { value: _privateMethod51 });
    Object.defineProperty(_Class49, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(''), _p50),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class49;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(() =>
  (() => {
    'use strict';
    var _p55 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class54_p');
    var _privateMethod56 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class54 = function _Class54() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class54, 'prototype', { writable: false });
    Object.defineProperty(_Class54, _p55, { value: _privateMethod56 });
    Object.defineProperty(_Class54, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(true), _p55),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class54;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(() =>
  (() => {
    'use strict';
    var _p60 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class59_p');
    var _privateMethod61 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class59 = function _Class59() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class59, 'prototype', { writable: false });
    Object.defineProperty(_Class59, _p60, { value: _privateMethod61 });
    Object.defineProperty(_Class59, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(void 0), _p60),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class59;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(() =>
  (() => {
    'use strict';
    var _p65 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class64_p');
    var _privateMethod66 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class64 = function _Class64() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class64, 'prototype', { writable: false });
    Object.defineProperty(_Class64, _p65, { value: _privateMethod66 });
    Object.defineProperty(_Class64, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(null), _p65),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class64;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(() =>
  (() => {
    'use strict';
    var _p70 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class69_p');
    var _privateMethod71 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class69 = function _Class69() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class69, 'prototype', { writable: false });
    Object.defineProperty(_Class69, _p70, { value: _privateMethod71 });
    Object.defineProperty(_Class69, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(Symbol.iterator), _p70),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class69;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(() =>
  (() => {
    'use strict';
    var _p75 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class74_p');
    var _privateMethod76 = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const _Class74 = function _Class74() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class74, 'prototype', { writable: false });
    Object.defineProperty(_Class74, _p75, { value: _privateMethod76 });
    Object.defineProperty(_Class74, 'q', {
      value: Object.prototype.hasOwnProperty.call(_checkInRHS(0n), _p75),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return _Class74;
  })(),
).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p80 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class79_p');
      function _initialize82() {
        Object.defineProperty(this, _p80, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(0), _p80),
        });
      }
      const _Class79 = function _Class79() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize82.call(this);
      };
      Object.defineProperty(_Class79, 'prototype', { writable: false });
      return _Class79;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p85 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class84_p');
      function _initialize87() {
        Object.defineProperty(this, _p85, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(''), _p85),
        });
      }
      const _Class84 = function _Class84() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize87.call(this);
      };
      Object.defineProperty(_Class84, 'prototype', { writable: false });
      return _Class84;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p90 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class89_p');
      function _initialize92() {
        Object.defineProperty(this, _p90, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(true), _p90),
        });
      }
      const _Class89 = function _Class89() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize92.call(this);
      };
      Object.defineProperty(_Class89, 'prototype', { writable: false });
      return _Class89;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p95 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class94_p');
      function _initialize97() {
        Object.defineProperty(this, _p95, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(void 0), _p95),
        });
      }
      const _Class94 = function _Class94() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize97.call(this);
      };
      Object.defineProperty(_Class94, 'prototype', { writable: false });
      return _Class94;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p100 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class99_p');
      function _initialize102() {
        Object.defineProperty(this, _p100, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(null), _p100),
        });
      }
      const _Class99 = function _Class99() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize102.call(this);
      };
      Object.defineProperty(_Class99, 'prototype', { writable: false });
      return _Class99;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p105 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class104_p');
      function _initialize107() {
        Object.defineProperty(this, _p105, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(Symbol.iterator), _p105),
        });
      }
      const _Class104 = function _Class104() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize107.call(this);
      };
      Object.defineProperty(_Class104, 'prototype', { writable: false });
      return _Class104;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p110 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class109_p');
      function _initialize112() {
        Object.defineProperty(this, _p110, {
          writable: true,
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(0n), _p110),
        });
      }
      const _Class109 = function _Class109() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize112.call(this);
      };
      Object.defineProperty(_Class109, 'prototype', { writable: false });
      return _Class109;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p115 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class114_p');
      var _privateMethod116 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize117() {
        Object.defineProperty(this, _p115, { value: _privateMethod116 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(0), _p115),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class114 = function _Class114() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize117.call(this);
      };
      Object.defineProperty(_Class114, 'prototype', { writable: false });
      return _Class114;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got number\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p120 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class119_p');
      var _privateMethod121 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize122() {
        Object.defineProperty(this, _p120, { value: _privateMethod121 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(''), _p120),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class119 = function _Class119() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize122.call(this);
      };
      Object.defineProperty(_Class119, 'prototype', { writable: false });
      return _Class119;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got string\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p125 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class124_p');
      var _privateMethod126 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize127() {
        Object.defineProperty(this, _p125, { value: _privateMethod126 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(true), _p125),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class124 = function _Class124() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize127.call(this);
      };
      Object.defineProperty(_Class124, 'prototype', { writable: false });
      return _Class124;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got boolean\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p130 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class129_p');
      var _privateMethod131 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize132() {
        Object.defineProperty(this, _p130, { value: _privateMethod131 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(void 0), _p130),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class129 = function _Class129() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize132.call(this);
      };
      Object.defineProperty(_Class129, 'prototype', { writable: false });
      return _Class129;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got undefined\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p135 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class134_p');
      var _privateMethod136 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize137() {
        Object.defineProperty(this, _p135, { value: _privateMethod136 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(null), _p135),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class134 = function _Class134() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize137.call(this);
      };
      Object.defineProperty(_Class134, 'prototype', { writable: false });
      return _Class134;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got null\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p140 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class139_p');
      var _privateMethod141 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize142() {
        Object.defineProperty(this, _p140, { value: _privateMethod141 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(Symbol.iterator), _p140),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class139 = function _Class139() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize142.call(this);
      };
      Object.defineProperty(_Class139, 'prototype', { writable: false });
      return _Class139;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got symbol\`);
expect(
  () =>
    new ((() => {
      'use strict';
      var _p145 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class144_p');
      var _privateMethod146 = function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      };
      function _initialize147() {
        Object.defineProperty(this, _p145, { value: _privateMethod146 });
        Object.defineProperty(this, 'q', {
          value: Object.prototype.hasOwnProperty.call(_checkInRHS(0n), _p145),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      const _Class144 = function _Class144() {
        if (!new.target) throw new TypeError('Cannot call a class as a function');
        _initialize147.call(this);
      };
      Object.defineProperty(_Class144, 'prototype', { writable: false });
      return _Class144;
    })())(),
).toThrow(\`right-hand side of 'in' should be an object, got bigint\`);`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — static accessor (input)',
    source: `class Foo {
  static get #foo() {}

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  Object.defineProperty(Foo, _foo, {
    get: function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    },
  });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — static field (input)',
    source: `class Foo {
  static #foo = 1;

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  Object.defineProperty(Foo, _foo, {
    writable: true,
    value: 1,
  });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsProperties — static method (input)',
    source: `class Foo {
  static #foo() {}

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  Object.defineProperty(Foo, _foo, { value: _privateMethod });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'assumption privateFieldsAsSymbols — method (input)',
    source: `class Foo {
  #foo() { }
  #foo2() { }

  test(other) {
    return #foo in other;
  }
  test2(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _foo2 = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo2');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  var _privateMethod14 = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _foo, { value: _privateMethod });
    Object.defineProperty(this, _foo2, { value: _privateMethod14 });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo.prototype, 'test2', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test2',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'private loose — method (input)',
    source: `class Foo {
  #foo() {}

  test(other) {
    return #foo in other;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Foo = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Foo_foo');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _foo, { value: _privateMethod });
  }
  const Foo = function Foo() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(Foo.prototype, 'test', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Foo, 'prototype', { writable: false });
  return Foo;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'private loose — static shadow (exec)',
    source: `class Test {

  static #x = 1

  method(other) {
    const Test = 2;
    const func = () => {
      const Test = 3;
      return #x in other && Test;
    }
    return func() + Test;
  }
}

const t = new Test();
const t2 = new Test();
expect(t.method(Test)).toBe(5)
`,
    filename: 'exec.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Test = (() => {
  'use strict';
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Test_x');
  const Test = function Test() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(Test.prototype, 'method', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        const Test = 2;
        const func = () => {
          const Test = 3;
          return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _x) && Test;
        };
        return func() + Test;
      },
      'name',
      {
        value: 'method',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Test, 'prototype', { writable: false });
  Object.defineProperty(Test, _x, {
    writable: true,
    value: 1,
  });
  return Test;
})();
const t = new Test();
const t2 = new Test();
expect(t.method(Test)).toBe(5);`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'private loose — static shadow (input)',
    source: `class Test {

  static #x = 1

  method(other) {
    const Test = 2;
    const func = () => {
      const Test = 3;
      return #x in other && Test;
    }
    return func() + Test;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let Test = (() => {
  'use strict';
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_Test_x');
  const Test = function Test() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(Test.prototype, 'method', {
    value: Object.defineProperty(
      function (other) {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        const Test = 2;
        const func = () => {
          const Test = 3;
          return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _x) && Test;
        };
        return func() + Test;
      },
      'name',
      {
        value: 'method',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Test, 'prototype', { writable: false });
  Object.defineProperty(Test, _x, {
    writable: true,
    value: 1,
  });
  return Test;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — class expression in default param (input)',
    source: `(x = class {
  #foo;
  test(other) { return #foo in other }
}) => {}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
(
  x = (() => {
    'use strict';
    var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class_foo');
    function _initialize() {
      Object.defineProperty(this, _foo, {
        writable: true,
        value: void 0,
      });
    }
    const _Class = function _Class() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
      _initialize.call(this);
    };
    Object.defineProperty(_Class, 'name', {
      value: 'x',
      configurable: true,
    });
    Object.defineProperty(_Class.prototype, 'test', {
      value: Object.defineProperty(
        function (other) {
          if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
          return Object.prototype.hasOwnProperty.call(_checkInRHS(other), _foo);
        },
        'name',
        {
          value: 'test',
          configurable: true,
        },
      ),
      writable: true,
      configurable: true,
    });
    Object.defineProperty(_Class, 'prototype', { writable: false });
    return _Class;
  })(),
) => {};`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — class expression instance (input)',
    source: `function fn() {
  return new class {
    #priv;

    method(obj) {
      return #priv in obj;
    }
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
function fn() {
  return new ((() => {
    'use strict';
    var _priv = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class_priv');
    function _initialize() {
      Object.defineProperty(this, _priv, {
        writable: true,
        value: void 0,
      });
    }
    const _Class = function _Class() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
      _initialize.call(this);
    };
    Object.defineProperty(_Class.prototype, 'method', {
      value: Object.defineProperty(
        function (obj) {
          if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
          return Object.prototype.hasOwnProperty.call(_checkInRHS(obj), _priv);
        },
        'name',
        {
          value: 'method',
          configurable: true,
        },
      ),
      writable: true,
      configurable: true,
    });
    Object.defineProperty(_Class, 'prototype', { writable: false });
    return _Class;
  })())();
}`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — class expression static (input)',
    source: `function fn() {
  return new class {
    static #priv;

    method(obj) {
      return #priv in obj;
    }
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
function fn() {
  return new ((() => {
    'use strict';
    var _priv = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private__Class_priv');
    const _Class = function _Class() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(_Class.prototype, 'method', {
      value: Object.defineProperty(
        function (obj) {
          if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
          return Object.prototype.hasOwnProperty.call(_checkInRHS(obj), _priv);
        },
        'name',
        {
          value: 'method',
          configurable: true,
        },
      ),
      writable: true,
      configurable: true,
    });
    Object.defineProperty(_Class, 'prototype', { writable: false });
    Object.defineProperty(_Class, _priv, {
      writable: true,
      value: void 0,
    });
    return _Class;
  })())();
}`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — half constructed instance (exec)',
    source: `let hasW, hasX, hasY, hasZ;
let halfConstructed;

class F {
  m() {
    hasW = #w in this;
    hasX = #x in this;
    hasY = #y in this;
    hasZ = #z in this;
  }
  get #w() {}
  #x = 0;
  #y = (() => {
    halfConstructed = this;
    throw "error";
  })();
  #z() {}
}

try {
  new F();
} catch {}
halfConstructed.m();

expect(hasW).toBe(true);
expect(hasX).toBe(true);
expect(hasY).toBe(false);
expect(hasZ).toBe(true);
`,
    filename: 'exec.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let hasW, hasX, hasY, hasZ;
let halfConstructed;
let F = (() => {
  'use strict';
  var _z = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_z');
  var _y = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_y');
  var _w = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_w');
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_x');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _z, { value: _privateMethod });
    Object.defineProperty(this, _w, {
      get: function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      },
    });
    Object.defineProperty(this, _x, {
      writable: true,
      value: 0,
    });
    Object.defineProperty(this, _y, {
      writable: true,
      value: (() => {
        halfConstructed = this;
        throw 'error';
      })(),
    });
  }
  const F = function F() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(F.prototype, 'm', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        hasW = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _w);
        hasX = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
        hasY = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _y);
        hasZ = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _z);
      },
      'name',
      {
        value: 'm',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(F, 'prototype', { writable: false });
  return F;
})();
try {
  new F();
} catch {}
halfConstructed.m();
expect(hasW).toBe(true);
expect(hasX).toBe(true);
expect(hasY).toBe(false);
expect(hasZ).toBe(true);`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — half constructed instance (input)',
    source: `class F {
  m() {
    #w in this;
    #x in this;
    #y in this;
    #z in this;
  }
  get #w() {}
  #x = 0;
  #y = (() => {
    throw 'error';
  })();
  #z() {}
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let F = (() => {
  'use strict';
  var _z = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_z');
  var _y = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_y');
  var _w = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_w');
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_x');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _z, { value: _privateMethod });
    Object.defineProperty(this, _w, {
      get: function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      },
    });
    Object.defineProperty(this, _x, {
      writable: true,
      value: 0,
    });
    Object.defineProperty(this, _y, {
      writable: true,
      value: (() => {
        throw 'error';
      })(),
    });
  }
  const F = function F() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(F.prototype, 'm', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _w);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _y);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _z);
      },
      'name',
      {
        value: 'm',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(F, 'prototype', { writable: false });
  return F;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — half constructed static (exec)',
    source: `let hasW, hasX, hasY, hasZ;
let halfConstructed;

try {
  class F {
    static m() {
      hasW = #w in this;
      hasX = #x in this;
      hasY = #y in this;
      hasZ = #z in this;
    }
    static get #w() {}
    static #x = 0;
    static #y = (() => {
      halfConstructed = this;
      throw "error";
    })();
    static #z() {}
  }
} catch {}

halfConstructed.m();

expect(hasW).toBe(true);
expect(hasX).toBe(true);
expect(hasY).toBe(false);
expect(hasZ).toBe(true);
`,
    filename: 'exec.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let hasW, hasX, hasY, hasZ;
let halfConstructed;
try {
  let F = (() => {
    'use strict';
    var _z = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_z');
    var _y = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_y');
    var _w = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_w');
    var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_x');
    var _privateMethod = function () {
      if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
    };
    const F = function F() {
      if (!new.target) throw new TypeError('Cannot call a class as a function');
    };
    Object.defineProperty(F, 'm', {
      value: Object.defineProperty(
        function () {
          if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
          hasW = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _w);
          hasX = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
          hasY = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _y);
          hasZ = Object.prototype.hasOwnProperty.call(_checkInRHS(this), _z);
        },
        'name',
        {
          value: 'm',
          configurable: true,
        },
      ),
      writable: true,
      configurable: true,
    });
    Object.defineProperty(F, 'prototype', { writable: false });
    Object.defineProperty(F, _z, { value: _privateMethod });
    Object.defineProperty(F, _w, {
      get: function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
      },
    });
    Object.defineProperty(F, _x, {
      writable: true,
      value: 0,
    });
    Object.defineProperty(F, _y, {
      writable: true,
      value: (() => {
        halfConstructed = F;
        throw 'error';
      })(),
    });
    return F;
  })();
} catch {}
halfConstructed.m();
expect(hasW).toBe(true);
expect(hasX).toBe(true);
expect(hasY).toBe(false);
expect(hasZ).toBe(true);`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — half constructed static (input)',
    source: `class F {
  static m() {
    #x in this;
    #y in this;
    #z in this;
  }
  static #x = 0;
  static #y = (() => {
    throw 'error';
  })();
  static #z() {}
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let F = (() => {
  'use strict';
  var _z = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_z');
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_x');
  var _y = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_F_y');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  const F = function F() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(F, 'm', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _y);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _z);
      },
      'name',
      {
        value: 'm',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(F, 'prototype', { writable: false });
  Object.defineProperty(F, _z, { value: _privateMethod });
  Object.defineProperty(F, _x, {
    writable: true,
    value: 0,
  });
  Object.defineProperty(F, _y, {
    writable: true,
    value: (() => {
      throw 'error';
    })(),
  });
  return F;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — multiple checks (input)',
    source: `class A {
  #x;
  #m() {}

  test() {
    #x in this;
    #m in this;
    #x in this;
    #m in this;
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let A = (() => {
  'use strict';
  var _m = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_A_m');
  var _x = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_A_x');
  var _privateMethod = function () {
    if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
  };
  function _initialize() {
    Object.defineProperty(this, _m, { value: _privateMethod });
    Object.defineProperty(this, _x, {
      writable: true,
      value: void 0,
    });
  }
  const A = function A() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
    _initialize.call(this);
  };
  Object.defineProperty(A.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _m);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _x);
        Object.prototype.hasOwnProperty.call(_checkInRHS(this), _m);
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(A, 'prototype', { writable: false });
  return A;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
    title: 'to native fields — static shadowed binding (input)',
    source: `class A {
  static #foo;

  test() {
    let A = function fn(A) {
      return #foo in A;
    };
  }
}
`,
    filename: 'input.js',
    output: `var _classPrivateFieldLooseBase2 = {
  classPrivateFieldLooseBase: require('@babel/runtime/helpers/classPrivateFieldLooseBase'),
  classPrivateFieldLooseKey: require('@babel/runtime/helpers/classPrivateFieldLooseKey'),
};
function _classPrivateFieldLooseBase(e, s, a) {
  return a && e == null ? e : _classPrivateFieldLooseBase2.classPrivateFieldLooseBase(e, s);
}
var _checkInRHS = require('@babel/runtime/helpers/checkInRHS');
let A = (() => {
  'use strict';
  var _foo = _classPrivateFieldLooseBase2.classPrivateFieldLooseKey('__private_A_foo');
  const A = function A() {
    if (!new.target) throw new TypeError('Cannot call a class as a function');
  };
  Object.defineProperty(A.prototype, 'test', {
    value: Object.defineProperty(
      function () {
        if (new.target) throw new TypeError("Class methods cannot be invoked with 'new'");
        let A = function fn(A) {
          return Object.prototype.hasOwnProperty.call(_checkInRHS(A), _foo);
        };
      },
      'name',
      {
        value: 'test',
        configurable: true,
      },
    ),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(A, 'prototype', { writable: false });
  Object.defineProperty(A, _foo, {
    writable: true,
    value: void 0,
  });
  return A;
})();`,
    modes: [
      {
        title: 'loose',
        options: {
          transforms: {
            privatePropertyInObject: true,
            classProperties: {
              loose: false,
            },
            privateMethods: true,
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
