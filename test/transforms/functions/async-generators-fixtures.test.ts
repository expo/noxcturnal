import { runFixtures, type FixtureCase } from '../fixture';

export const fixtureCases = [
  {
    title: 'async generators — await in finally (exec)',
    source: `(function () {


async function* createAsyncGenerator() {
  try {
    yield 1;
  } finally {
    await Promise.resolve(2);
    await Promise.resolve(3);
    yield 4;
  }
  return 5;
}

async function test() {
  const withReturnCall = createAsyncGenerator();

  expect(await withReturnCall.next()).toEqual({ value: 1, done: false });
  expect(await withReturnCall.return(10)).toEqual({ value: 4, done: false });
  expect(await withReturnCall.next()).toEqual({ value: 10, done: true });
}

return test();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
(function () {
  function createAsyncGenerator() {
    return _createAsyncGenerator.apply(this, arguments);
  }
  function _createAsyncGenerator() {
    _createAsyncGenerator = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        yield 1;
      } finally {
        yield babelHelpers.awaitAsyncGenerator(Promise.resolve(2));
        yield babelHelpers.awaitAsyncGenerator(Promise.resolve(3));
        yield 4;
      }
      return 5;
    });
    return _createAsyncGenerator.apply(this, arguments);
  }
  async function test() {
    const withReturnCall = createAsyncGenerator();
    expect(await withReturnCall.next()).toEqual({
      value: 1,
      done: false,
    });
    expect(await withReturnCall.return(10)).toEqual({
      value: 4,
      done: false,
    });
    expect(await withReturnCall.next()).toEqual({
      value: 10,
      done: true,
    });
  }
  return test();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — class method (input)',
    source: `class C {
  async *g() {
    this;
    await 1;
    yield 2;
    return 3;
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
class C {
  g() {
    var _this = this;
    return babelHelpers.wrapAsyncGenerator(function* () {
      _this;
      yield babelHelpers.awaitAsyncGenerator(1);
      yield 2;
      return 3;
    })();
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — class private method (input)',
    source: `class C {
  async * #g() {
    this;
    await 1;
    yield 2;
    return 3;
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
class C {
  #g() {
    var _this = this;
    return babelHelpers.wrapAsyncGenerator(function* () {
      _this;
      yield babelHelpers.awaitAsyncGenerator(1);
      yield 2;
      return 3;
    })();
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — declaration exec (exec)',
    source: `(function () {
"use strict";

const actual = [];
const expected = ["foo_0", "bar_1", "baz_2"];

async function* test() {
  actual.push(yield await Promise.resolve("foo"));
  actual.push(yield await Promise.resolve("bar"));
  actual.push(yield await Promise.resolve("baz"));
}

async function main() {
  const g = test();
  let i = 0;
  await g
    .next()
    .then(({ value }) => g.next(\`\${value}_\${i++}\`))
    .then(({ value }) => g.next(\`\${value}_\${i++}\`))
    .then(({ value }) => g.next(\`\${value}_\${i++}\`));
}

return main().then(() => {
  expect(actual).toEqual(expected);
});

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
(function () {
  'use strict';
  const actual = [];
  const expected = ['foo_0', 'bar_1', 'baz_2'];
  function test() {
    return _test.apply(this, arguments);
  }
  function _test() {
    _test = babelHelpers.wrapAsyncGenerator(function* () {
      actual.push(yield yield babelHelpers.awaitAsyncGenerator(Promise.resolve('foo')));
      actual.push(yield yield babelHelpers.awaitAsyncGenerator(Promise.resolve('bar')));
      actual.push(yield yield babelHelpers.awaitAsyncGenerator(Promise.resolve('baz')));
    });
    return _test.apply(this, arguments);
  }
  async function main() {
    const g = test();
    let i = 0;
    await g
      .next()
      .then(({ value }) => g.next(\`\${value}_\${i++}\`))
      .then(({ value }) => g.next(\`\${value}_\${i++}\`))
      .then(({ value }) => g.next(\`\${value}_\${i++}\`));
  }
  return main().then(() => {
    expect(actual).toEqual(expected);
  });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — declaration (input)',
    source: `async function* agf() {
  this;
  await 1;
  yield 2;
  return 3;
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
function agf() {
  return _agf.apply(this, arguments);
}
function _agf() {
  _agf = babelHelpers.wrapAsyncGenerator(function* () {
    this;
    yield babelHelpers.awaitAsyncGenerator(1);
    yield 2;
    return 3;
  });
  return _agf.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — expression (input)',
    source: `(async function* agf() {
  this;
  await 1;
  yield 2;
  return 3;
});
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
/* @__PURE__ */ (function () {
  var _agf = babelHelpers.wrapAsyncGenerator(function* () {
    this;
    yield babelHelpers.awaitAsyncGenerator(1);
    yield 2;
    return 3;
  });
  function agf() {
    return _agf.apply(this, arguments);
  }
  return agf;
})();`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — object method (input)',
    source: `({
  async *g() {
    this;
    await 1;
    yield 2;
    return 3;
  }
});
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
({
  g() {
    var _this = this;
    return babelHelpers.wrapAsyncGenerator(function* () {
      _this;
      yield babelHelpers.awaitAsyncGenerator(1);
      yield 2;
      return 3;
    })();
  },
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — static method (input)',
    source: `class C {
  static async *g() {
    this;
    await 1;
    yield 2;
    return 3;
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
class C {
  static g() {
    var _this = this;
    return babelHelpers.wrapAsyncGenerator(function* () {
      _this;
      yield babelHelpers.awaitAsyncGenerator(1);
      yield 2;
      return 3;
    })();
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — transform class keys (input)',
    source: `async function* fn() {
    class A {
      [yield 1]() {}
    }
\x20\x20
    class B extends A {
      [await 1]() {}
    }
}`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
function fn() {
  return _fn.apply(this, arguments);
}
function _fn() {
  _fn = babelHelpers.wrapAsyncGenerator(function* () {
    class A {
      [yield 1]() {}
    }
    class B extends A {
      [yield babelHelpers.awaitAsyncGenerator(1)]() {}
    }
  });
  return _fn.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — yield exec (exec)',
    source: `(function () {
"use strict";

const actual = [];
const expected = ["foo", "bar", "baz", "xyz"];

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function* test() {
  yield await delay(0).then(() => actual.push("foo"));
  await delay(0).then(() => actual.push("bar"));
  yield delay(0).then(() => actual.push("baz"));
  actual.push("xyz");
}

async function main() {
  const g = test();
  g.next();
  g.next();
  await g.next();
}

return main().then(() => {
  expect(actual).toEqual(expected);
});

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
(function () {
  'use strict';
  const actual = [];
  const expected = ['foo', 'bar', 'baz', 'xyz'];
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  function test() {
    return _test.apply(this, arguments);
  }
  function _test() {
    _test = babelHelpers.wrapAsyncGenerator(function* () {
      yield yield babelHelpers.awaitAsyncGenerator(delay(0).then(() => actual.push('foo')));
      yield babelHelpers.awaitAsyncGenerator(delay(0).then(() => actual.push('bar')));
      yield delay(0).then(() => actual.push('baz'));
      actual.push('xyz');
    });
    return _test.apply(this, arguments);
  }
  async function main() {
    const g = test();
    g.next();
    g.next();
    await g.next();
  }
  return main().then(() => {
    expect(actual).toEqual(expected);
  });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'async generators — yield star (input)',
    source: `async function* g() {
  yield* [1, 2, 3];
  yield* iterable;
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
function g() {
  return _g.apply(this, arguments);
}
function _g() {
  _g = babelHelpers.wrapAsyncGenerator(function* () {
    yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator([1, 2, 3]));
    yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(iterable));
  });
  return _g.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — async arrow (input)',
    source: `async () => {
  for await (let x of y) {
    f(x);
  }
};
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async () => {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(y), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      let x = _step.value;
      {
        f(x);
      }
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
};`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — async function no transform (input)',
    source: `async function foo() {
\tfor await (const x of y) {}
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async function foo() {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(y), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      const x = _step.value;
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — async function (input)',
    source: `async function f() {
  for await (let x of y) {
    g(x);
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async function f() {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(y), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      let x = _step.value;
      {
        g(x);
      }
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — async generator exec (exec)',
    source: `(function () {
"use strict";

async function* genAnswers() {
  var stream = [ Promise.resolve(4), Promise.resolve(9), Promise.resolve(12) ];
  var total = 0;
  for await (let val of stream) {
    total += await val;
    yield total;
  }
}

function forEach(ai, fn) {
  return ai.next().then(function (r) {
    if (!r.done) {
      fn(r);
      return forEach(ai, fn);
    }
  });
}

var output = 0;
return forEach(genAnswers(), function(val) { output += val.value })
.then(function () {
  expect(output).toBe(42);
});


});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncIterator: c.asyncIterator,
    awaitAsyncGenerator: c.awaitAsyncGenerator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  'use strict';
  function genAnswers() {
    return _genAnswers.apply(this, arguments);
  }
  function _genAnswers() {
    _genAnswers = babelHelpers.wrapAsyncGenerator(function* () {
      var stream = [Promise.resolve(4), Promise.resolve(9), Promise.resolve(12)];
      var total = 0;
      var _iteratorAbruptCompletion = false;
      var _didIteratorError = false;
      var _iteratorError;
      try {
        for (
          var _iterator = babelHelpers.asyncIterator(stream), _step;
          (_iteratorAbruptCompletion = !(_step = yield babelHelpers.awaitAsyncGenerator(
            _iterator.next(),
          )).done);
          _iteratorAbruptCompletion = false
        ) {
          let val = _step.value;
          {
            total += yield babelHelpers.awaitAsyncGenerator(val);
            yield total;
          }
        }
      } catch (err) {
        _didIteratorError = true;
        _iteratorError = err;
      } finally {
        try {
          if (_iteratorAbruptCompletion && _iterator.return != null) {
            yield babelHelpers.awaitAsyncGenerator(_iterator.return());
          }
        } finally {
          if (_didIteratorError) {
            throw _iteratorError;
          }
        }
      }
    });
    return _genAnswers.apply(this, arguments);
  }
  function forEach(ai, fn) {
    return ai.next().then(function (r) {
      if (!r.done) {
        fn(r);
        return forEach(ai, fn);
      }
    });
  }
  var output = 0;
  return forEach(genAnswers(), function (val) {
    output += val.value;
  }).then(function () {
    expect(output).toBe(42);
  });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — async generator (input)',
    source: `async function* g() {
  for await (let x of y) {
    f(x);
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncIterator: c.asyncIterator,
    awaitAsyncGenerator: c.awaitAsyncGenerator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
function g() {
  return _g.apply(this, arguments);
}
function _g() {
  _g = babelHelpers.wrapAsyncGenerator(function* () {
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator(y), _step;
        (_iteratorAbruptCompletion = !(_step = yield babelHelpers.awaitAsyncGenerator(
          _iterator.next(),
        )).done);
        _iteratorAbruptCompletion = false
      ) {
        let x = _step.value;
        {
          f(x);
        }
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          yield babelHelpers.awaitAsyncGenerator(_iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
  });
  return _g.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — create async from sync iterator (exec)',
    source: `(function () {
async function* fn() {
  for await (const result of [Promise.resolve("ok")]) {
    return { result };
  }
}

return fn().next().then(result => {
  expect(result).toEqual({
    done: true,
    value: { result: "ok" }
  });
});

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncIterator: c.asyncIterator,
    awaitAsyncGenerator: c.awaitAsyncGenerator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  function fn() {
    return _fn.apply(this, arguments);
  }
  function _fn() {
    _fn = babelHelpers.wrapAsyncGenerator(function* () {
      var _iteratorAbruptCompletion = false;
      var _didIteratorError = false;
      var _iteratorError;
      try {
        for (
          var _iterator = babelHelpers.asyncIterator([Promise.resolve('ok')]), _step;
          (_iteratorAbruptCompletion = !(_step = yield babelHelpers.awaitAsyncGenerator(
            _iterator.next(),
          )).done);
          _iteratorAbruptCompletion = false
        ) {
          const result = _step.value;
          {
            return { result };
          }
        }
      } catch (err) {
        _didIteratorError = true;
        _iteratorError = err;
      } finally {
        try {
          if (_iteratorAbruptCompletion && _iterator.return != null) {
            yield babelHelpers.awaitAsyncGenerator(_iterator.return());
          }
        } finally {
          if (_didIteratorError) {
            throw _iteratorError;
          }
        }
      }
    });
    return _fn.apply(this, arguments);
  }
  return fn()
    .next()
    .then(result => {
      expect(result).toEqual({
        done: true,
        value: { result: 'ok' },
      });
    });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — create async from sync iterator (input)',
    source: `async function* fn() {
  for await (const result of [Promise.resolve("ok")]) {
    return { result };
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncIterator: c.asyncIterator,
    awaitAsyncGenerator: c.awaitAsyncGenerator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
function fn() {
  return _fn.apply(this, arguments);
}
function _fn() {
  _fn = babelHelpers.wrapAsyncGenerator(function* () {
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator([Promise.resolve('ok')]), _step;
        (_iteratorAbruptCompletion = !(_step = yield babelHelpers.awaitAsyncGenerator(
          _iterator.next(),
        )).done);
        _iteratorAbruptCompletion = false
      ) {
        const result = _step.value;
        {
          return { result };
        }
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          yield babelHelpers.awaitAsyncGenerator(_iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
  });
  return _fn.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — destructuring (input)',
    source: `async function f() {
  for await (let { x, y: [z] } of a) {
    g(x, z);
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async function f() {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(a), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      let {
        x,
        y: [z],
      } = _step.value;
      {
        g(x, z);
      }
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — lhs member expression (exec)',
    source: `(function () {
return async function () {
  let obj = {};
  for await (obj.x of [1, 2]);

  expect(obj.x).toBe(2);
}();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(function () {
  return (async function () {
    let obj = {};
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator([1, 2]), _step;
        (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
        _iteratorAbruptCompletion = false
      ) {
        obj.x = _step.value;
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          _iteratorResult(await _iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
    expect(obj.x).toBe(2);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — lhs member expression (input)',
    source: `(async function () {
  for await (obj.x of y) {}
})();
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(async function () {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(y), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      obj.x = _step.value;
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
})();`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — re declare var in init body (exec)',
    source: `( async () => {
  for await ( let x of [ ] ) { let x; }
} ) ;
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async () => {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator([]), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      let x = _step.value;
      {
        let x;
      }
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
};`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — re declare var in init body (input)',
    source: `( async () => {
  for await ( let x of [ ] ) { let x; }
} ) ;
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async () => {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator([]), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      let x = _step.value;
      {
        let x;
      }
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
};`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — step single tick (exec)',
    source: `(function () {
let resolve;
let promise = new Promise((r) => (resolve = r));
let iterable = {
  [Symbol.asyncIterator || "@@asyncIterator"]() {
    return {
      next: () => promise,
    };
  },
};

let values = [];

return Promise.all([
  async function () {
    for await (let value of iterable) {
      values.push(value);
    }
  }(),
  async function () {
    resolve({ value: 0, done: false });
    promise = new Promise((r) => (resolve = r));

    await null;
    resolve({ value: 1, done: false });
    promise = new Promise((r) => (resolve = r));

    resolve({ value: undefined, done: true });
  }(),
]).then(() => {
  expect(values).toEqual([0, 1]);
});

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(function () {
  let resolve;
  let promise = new Promise(r => (resolve = r));
  let iterable = {
    [Symbol.asyncIterator || '@@asyncIterator']() {
      return { next: () => promise };
    },
  };
  let values = [];
  return Promise.all([
    (async function () {
      var _iteratorAbruptCompletion = false;
      var _didIteratorError = false;
      var _iteratorError;
      try {
        for (
          var _iterator = babelHelpers.asyncIterator(iterable), _step;
          (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
          _iteratorAbruptCompletion = false
        ) {
          let value = _step.value;
          {
            values.push(value);
          }
        }
      } catch (err) {
        _didIteratorError = true;
        _iteratorError = err;
      } finally {
        try {
          if (_iteratorAbruptCompletion && _iterator.return != null) {
            _iteratorResult(await _iterator.return());
          }
        } finally {
          if (_didIteratorError) {
            throw _iteratorError;
          }
        }
      }
    })(),
    (async function () {
      resolve({
        value: 0,
        done: false,
      });
      promise = new Promise(r => (resolve = r));
      await null;
      resolve({
        value: 1,
        done: false,
      });
      promise = new Promise(r => (resolve = r));
      resolve({
        value: undefined,
        done: true,
      });
    })(),
  ]).then(() => {
    expect(values).toEqual([0, 1]);
  });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — step value is promise (exec)',
    source: `(function () {
let steps = [
  { done: false, value: Promise.resolve(1) },
  { done: true, value: undefined }
];

let iterable = {
  [Symbol.asyncIterator || "@@asyncIterator"]() {
    return {
      next: () => steps.shift(),
    };
  },
};

let values = [];

return async function () {
  let value;
  for await (value of iterable);

  expect(value).toBeInstanceOf(Promise);
  await expect(value).resolves.toBe(1);
}();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(function () {
  let steps = [
    {
      done: false,
      value: Promise.resolve(1),
    },
    {
      done: true,
      value: undefined,
    },
  ];
  let iterable = {
    [Symbol.asyncIterator || '@@asyncIterator']() {
      return { next: () => steps.shift() };
    },
  };
  let values = [];
  return (async function () {
    let value;
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator(iterable), _step;
        (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
        _iteratorAbruptCompletion = false
      ) {
        value = _step.value;
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          _iteratorResult(await _iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
    expect(value).toBeInstanceOf(Promise);
    await expect(value).resolves.toBe(1);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'for await — step value not accessed when done (exec)',
    source: `(function () {
let gotValue = false;

let iterable = {
  [Symbol.asyncIterator || "@@asyncIterator"]() {
    return {
      next: () => Promise.resolve({
        get value() { gotValue = true },
        done: true
      })
    };
  },
};

return async function () {
  for await (let value of iterable) {}

  expect(gotValue).toBe(false);
}();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(function () {
  let gotValue = false;
  let iterable = {
    [Symbol.asyncIterator || '@@asyncIterator']() {
      return {
        next: () =>
          Promise.resolve({
            get value() {
              gotValue = true;
            },
            done: true,
          }),
      };
    },
  };
  return (async function () {
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator(iterable), _step;
        (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
        _iteratorAbruptCompletion = false
      ) {
        let value = _step.value;
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          _iteratorResult(await _iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
    expect(gotValue).toBe(false);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'nested — arrows in declaration (input)',
    source: `async function* g() {
  () => this;
  function f() {
    () => this;
  }
  async () => {
    this;
    await 1;
  }
  await 1;
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
function g() {
  return _g.apply(this, arguments);
}
function _g() {
  _g = babelHelpers.wrapAsyncGenerator(function* () {
    () => this;
    function f() {
      () => this;
    }
    async () => {
      this;
      await 1;
    };
    yield babelHelpers.awaitAsyncGenerator(1);
  });
  return _g.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'nested — async in params (input)',
    source: `async function* g(x = async function() { await 1 }) {
  await 2;
  yield 3;
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
function g() {
  return _g.apply(this, arguments);
}
function _g() {
  _g = babelHelpers.wrapAsyncGenerator(function* (
    x = async function () {
      await 1;
    },
  ) {
    yield babelHelpers.awaitAsyncGenerator(2);
    yield 3;
  });
  return _g.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'nested — generator in async (input)',
    source: `async function f() {
  await 1;
  async function* g() {
    await 2;
    yield 3;
  }
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (r, n) {
    var t = r.OverloadYield;
    function a(i) {
      return new t(i, 0);
    }
    ((r[n] = a), (r[n].__esModule = !0), (r[n].default = r[n]));
  })(c, 'awaitAsyncGenerator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { awaitAsyncGenerator: c.awaitAsyncGenerator, wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
async function f() {
  await 1;
  function g() {
    return _g.apply(this, arguments);
  }
  function _g() {
    _g = babelHelpers.wrapAsyncGenerator(function* () {
      yield babelHelpers.awaitAsyncGenerator(2);
      yield 3;
    });
    return _g.apply(this, arguments);
  }
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'regression — 13801 (input)',
    source: `async function main() {
  async () => {
    // IIFE: required for babel to crash
    for await (const string of async_iterable) {
      // for await: required for babel to crash
      console.log(string);
    }
  };

  const [one] = [1]; // array destructuring: required for babel to crash
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
async function main() {
  async () => {
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    // IIFE: required for babel to crash
    try {
      for (
        var _iterator = babelHelpers.asyncIterator(async_iterable), _step;
        (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
        _iteratorAbruptCompletion = false
      ) {
        const string = _step.value;
        {
          // for await: required for babel to crash
          console.log(string);
        }
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          _iteratorResult(await _iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
  };
  const [one] = [1];
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'regression — 5880 (input)',
    source: `(async () => {
  for await (const [value] of iterable) {}
})()
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  return { asyncIterator: c.asyncIterator };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(async () => {
  var _iteratorAbruptCompletion = false;
  var _didIteratorError = false;
  var _iteratorError;
  try {
    for (
      var _iterator = babelHelpers.asyncIterator(iterable), _step;
      (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
      _iteratorAbruptCompletion = false
    ) {
      const [value] = _step.value;
    }
  } catch (err) {
    _didIteratorError = true;
    _iteratorError = err;
  } finally {
    try {
      if (_iteratorAbruptCompletion && _iterator.return != null) {
        _iteratorResult(await _iterator.return());
      }
    } finally {
      if (_didIteratorError) {
        throw _iteratorError;
      }
    }
  }
})();`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'regression — test262 fn length (exec)',
    source: `var ref = async function*(a,) {};

expect(ref.length).toBe(1);
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return { wrapAsyncGenerator: c.wrapAsyncGenerator };
})();
var ref = /* @__PURE__ */ (function () {
  var _ref = babelHelpers.wrapAsyncGenerator(function* (a) {});
  return function ref(_x) {
    return _ref.apply(this, arguments);
  };
})();
expect(ref.length).toBe(1);`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — issue 9905 (exec)',
    source: `(function () {
const log = [];

async function* func1() {
  log.push(1);
  yield "a";
  log.push(2);
}

async function* func2() {
  yield* func1();
  log.push(3);
}

return (async () => {
  const iterator = func2();
  await iterator.next();
  await iterator.return();

  expect(log).toEqual([1]);
})();
});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function func1() {
    return _func.apply(this, arguments);
  }
  function _func() {
    _func = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(1);
      yield 'a';
      log.push(2);
    });
    return _func.apply(this, arguments);
  }
  function func2() {
    return _func2.apply(this, arguments);
  }
  function _func2() {
    _func2 = babelHelpers.wrapAsyncGenerator(function* () {
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(func1()));
      log.push(3);
    });
    return _func2.apply(this, arguments);
  }
  return (async () => {
    const iterator = func2();
    await iterator.next();
    await iterator.return();
    expect(log).toEqual([1]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — return method with finally multiple parallel (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  try {
    log.push(1);
    yield "a";
    log.push(2);
    yield "b";
    log.push(3);
  } finally {
    log.push(4);
    yield "c";
    log.push(5);
  }
}

async function* outer() {
  log.push(6);
  yield* inner();
  log.push(7);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([6, 1]);

  const [res1, res2] = await Promise.all([ iterator.return("x"), iterator.return("y") ]);
  expect(res1).toEqual({ value: "c", done: false });
  expect(res2).toEqual({ value: "y", done: true });
  expect(log).toEqual([6, 1, 4]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        log.push(1);
        yield 'a';
        log.push(2);
        yield 'b';
        log.push(3);
      } finally {
        log.push(4);
        yield 'c';
        log.push(5);
      }
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(6);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(7);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([6, 1]);
    const [res1, res2] = await Promise.all([iterator.return('x'), iterator.return('y')]);
    expect(res1).toEqual({
      value: 'c',
      done: false,
    });
    expect(res2).toEqual({
      value: 'y',
      done: true,
    });
    expect(log).toEqual([6, 1, 4]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — return method with finally multiple serial (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  try {
    log.push(1);
    yield "a";
    log.push(2);
    yield "b";
    log.push(3);
  } finally {
    log.push(4);
    yield "c";
    log.push(5);
  }
}

async function* outer() {
  log.push(6);
  yield* inner();
  log.push(7);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([6, 1]);

  res = await iterator.return("x");
  expect(res).toEqual({ value: "c", done: false });
  expect(log).toEqual([6, 1, 4]);

  res = await iterator.return("y");
  expect(res).toEqual({ value: "y", done: true });
  expect(log).toEqual([6, 1, 4]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        log.push(1);
        yield 'a';
        log.push(2);
        yield 'b';
        log.push(3);
      } finally {
        log.push(4);
        yield 'c';
        log.push(5);
      }
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(6);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(7);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([6, 1]);
    res = await iterator.return('x');
    expect(res).toEqual({
      value: 'c',
      done: false,
    });
    expect(log).toEqual([6, 1, 4]);
    res = await iterator.return('y');
    expect(res).toEqual({
      value: 'y',
      done: true,
    });
    expect(log).toEqual([6, 1, 4]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — return method with finally (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  try {
    log.push(1);
    yield "a";
    log.push(2);
    yield "b";
    log.push(3);
  } finally {
    log.push(4);
    yield "c";
    log.push(5);
  }
}

async function* outer() {
  log.push(6);
  yield* inner();
  log.push(7);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([6, 1]);

  res = await iterator.return();
  expect(res).toEqual({ value: "c", done: false });
  expect(log).toEqual([6, 1, 4]);

  res = await iterator.next();
  expect(res).toEqual({ value: undefined, done: true });
  expect(log).toEqual([6, 1, 4, 5, 7]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        log.push(1);
        yield 'a';
        log.push(2);
        yield 'b';
        log.push(3);
      } finally {
        log.push(4);
        yield 'c';
        log.push(5);
      }
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(6);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(7);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([6, 1]);
    res = await iterator.return();
    expect(res).toEqual({
      value: 'c',
      done: false,
    });
    expect(log).toEqual([6, 1, 4]);
    res = await iterator.next();
    expect(res).toEqual({
      value: undefined,
      done: true,
    });
    expect(log).toEqual([6, 1, 4, 5, 7]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — return method (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  log.push(1);
  yield "a";
  log.push(2);
  yield "b";
  log.push(3);
}

async function* outer() {
  log.push(4);
  yield* inner();
  log.push(5);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([4, 1]);

  res = await iterator.return();
  expect(res).toEqual({ value: undefined, done: true });
  expect(log).toEqual([4, 1]);

  res = await iterator.next();
  expect(res).toEqual({ value: undefined, done: true });
  expect(log).toEqual([4, 1]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(1);
      yield 'a';
      log.push(2);
      yield 'b';
      log.push(3);
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(4);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(5);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([4, 1]);
    res = await iterator.return();
    expect(res).toEqual({
      value: undefined,
      done: true,
    });
    expect(log).toEqual([4, 1]);
    res = await iterator.next();
    expect(res).toEqual({
      value: undefined,
      done: true,
    });
    expect(log).toEqual([4, 1]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — throw method with catch (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  try {
    log.push(1);
    yield "a";
    log.push(2);
    yield "b";
    log.push(3);
  } catch (e) {
    log.push(4);
    yield "c";
    log.push(5);
  }
}

async function* outer() {
  log.push(6);
  yield* inner();
  log.push(7);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([6, 1]);

  res = await iterator.throw(new Error("TEST"));
  expect(res).toEqual({ value: "c", done: false });
  expect(log).toEqual([6, 1, 4]);

  res = await iterator.next();
  expect(res).toEqual({ value: undefined, done: true });
  expect(log).toEqual([6, 1, 4, 5, 7]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        log.push(1);
        yield 'a';
        log.push(2);
        yield 'b';
        log.push(3);
      } catch (e) {
        log.push(4);
        yield 'c';
        log.push(5);
      }
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(6);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(7);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([6, 1]);
    res = await iterator.throw(new Error('TEST'));
    expect(res).toEqual({
      value: 'c',
      done: false,
    });
    expect(log).toEqual([6, 1, 4]);
    res = await iterator.next();
    expect(res).toEqual({
      value: undefined,
      done: true,
    });
    expect(log).toEqual([6, 1, 4, 5, 7]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star polyfill corejs3 — throw method with finally (exec)',
    source: `(function () {
const log = [];

async function* inner() {
  try {
    log.push(1);
    yield "a";
    log.push(2);
    yield "b";
    log.push(3);
  } finally {
    log.push(4);
    yield "c";
    log.push(5);
  }
}

async function* outer() {
  log.push(6);
  yield* inner();
  log.push(7);
}

return (async () => {
  const iterator = outer();

  let res = await iterator.next();
  expect(res).toEqual({ value: "a", done: false });
  expect(log).toEqual([6, 1]);

  res = await iterator.throw(new Error("TEST"));
  expect(res).toEqual({ value: "c", done: false });
  expect(log).toEqual([6, 1, 4]);

  // "yield" in finally suspended the exception for one turn
  await expect(iterator.next()).rejects.toThrow(/TEST/);
  expect(log).toEqual([6, 1, 4, 5]);
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  const log = [];
  function inner() {
    return _inner.apply(this, arguments);
  }
  function _inner() {
    _inner = babelHelpers.wrapAsyncGenerator(function* () {
      try {
        log.push(1);
        yield 'a';
        log.push(2);
        yield 'b';
        log.push(3);
      } finally {
        log.push(4);
        yield 'c';
        log.push(5);
      }
    });
    return _inner.apply(this, arguments);
  }
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      log.push(6);
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner()));
      log.push(7);
    });
    return _outer.apply(this, arguments);
  }
  return (async () => {
    const iterator = outer();
    let res = await iterator.next();
    expect(res).toEqual({
      value: 'a',
      done: false,
    });
    expect(log).toEqual([6, 1]);
    res = await iterator.throw(new Error('TEST'));
    expect(res).toEqual({
      value: 'c',
      done: false,
    });
    expect(log).toEqual([6, 1, 4]);
    // "yield" in finally suspended the exception for one turn
    await expect(iterator.next()).rejects.toThrow(/TEST/);
    expect(log).toEqual([6, 1, 4, 5]);
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star — create async from sync iterator (exec)',
    source: `(function () {
async function* fn() {
  yield* [Promise.resolve("ok")] // CreateAsyncFromSyncIterator
}

return fn().next().then(result => {
  expect(result).toEqual({ value: "ok", done: false });
});

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
(function () {
  function fn() {
    return _fn.apply(this, arguments);
  }
  function _fn() {
    _fn = babelHelpers.wrapAsyncGenerator(function* () {
      yield* babelHelpers.asyncGeneratorDelegate(
        babelHelpers.asyncIterator([Promise.resolve('ok')]),
      );
    });
    return _fn.apply(this, arguments);
  }
  return fn()
    .next()
    .then(result => {
      expect(result).toEqual({
        value: 'ok',
        done: false,
      });
    });
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star — create async from sync iterator (input)',
    source: `async function* fn() {
  yield* [Promise.resolve("ok")] // CreateAsyncFromSyncIterator
}
`,
    filename: 'input.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
function fn() {
  return _fn.apply(this, arguments);
}
function _fn() {
  _fn = babelHelpers.wrapAsyncGenerator(function* () {
    yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator([Promise.resolve('ok')]));
  });
  return _fn.apply(this, arguments);
}`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'yield star — ecma262 pr 2819 (exec)',
    source: `(function () {
// https://github.com/tc39/ecma262/pull/2819

let done = false;
let inner = {
  [Symbol.asyncIterator]: () => ({
    next() {
      if (done) {
        return Promise.resolve({ done: true });
      }
      done = true;
      return Promise.resolve({ done: false, value: Promise.resolve(0) });
    },
  }),
};

async function* outer() {
  yield* inner;
}

return (async function () {
  for await (let x of outer()) {
    expect(x).toBeInstanceOf(Promise);
    expect(await x).toBe(0);
  }
})();

});
`,
    filename: 'exec.js',
    output: `var babelHelpers = (() => {
  var c = { __proto__: null };
  (function (t, i) {
    function f(n, r) {
      ((this.v = n), (this.k = r));
    }
    ((t[i] = f), (t[i].__esModule = !0), (t[i].default = t[i]));
  })(c, 'OverloadYield');
  (function (t, o) {
    var a = t.OverloadYield;
    function l(u) {
      var e = {},
        r = !1;
      function i(n, f) {
        return (
          (r = !0),
          (f = new Promise(function (d) {
            d(u[n](f));
          })),
          { done: !1, value: new a(f, 1) }
        );
      }
      return (
        (e[(typeof Symbol != 'undefined' && Symbol.iterator) || '@@iterator'] = function () {
          return this;
        }),
        (e.next = function (n) {
          return r ? ((r = !1), n) : i('next', n);
        }),
        typeof u.throw == 'function' &&
          (e.throw = function (n) {
            if (r) throw ((r = !1), n);
            return i('throw', n);
          }),
        typeof u.return == 'function' &&
          (e.return = function (n) {
            return r ? ((r = !1), n) : i('return', n);
          }),
        e
      );
    }
    ((t[o] = l), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'asyncGeneratorDelegate');
  (function (i, s) {
    function a(o) {
      var e,
        n,
        t,
        r = 2;
      for (
        typeof Symbol != 'undefined' && ((n = Symbol.asyncIterator), (t = Symbol.iterator));
        r--;
      ) {
        if (n && (e = o[n]) != null) return e.call(o);
        if (t && (e = o[t]) != null) return new u(e.call(o));
        ((n = '@@asyncIterator'), (t = '@@iterator'));
      }
      throw new TypeError('Object is not async iterable');
    }
    function u(o) {
      function e(n) {
        if (Object(n) !== n) return Promise.reject(new TypeError(n + ' is not an object.'));
        var t = n.done;
        return Promise.resolve(n.value).then(function (r) {
          return { value: r, done: t };
        });
      }
      return (
        (u = function (t) {
          ((this.s = t), (this.n = t.next));
        }),
        (u.prototype = {
          s: null,
          n: null,
          next: function () {
            return e(this.n.apply(this.s, arguments));
          },
          return: function (t) {
            var r = this.s.return;
            return r === void 0
              ? Promise.resolve({ value: t, done: !0 })
              : e(r.apply(this.s, arguments));
          },
          throw: function (t) {
            var r = this.s.return;
            return r === void 0 ? Promise.reject(t) : e(r.apply(this.s, arguments));
          },
        }),
        new u(o)
      );
    }
    ((i[s] = a), (i[s].__esModule = !0), (i[s].default = i[s]));
  })(c, 'asyncIterator');
  (function (u, v) {
    var h = u.OverloadYield;
    function k(t) {
      return function () {
        return new f(t.apply(this, arguments));
      };
    }
    function f(t) {
      var e, a;
      function c(n, o) {
        try {
          var l = t[n](o),
            i = l.value,
            s = i instanceof h;
          Promise.resolve(s ? i.v : i).then(
            function (r) {
              if (s) {
                var p = n === 'return' && i.k ? n : 'next';
                if (!i.k || r.done) return c(p, r);
                r = t[p](r).value;
              }
              y(!!l.done, r);
            },
            function (r) {
              c('throw', r);
            },
          );
        } catch (r) {
          y(2, r);
        }
      }
      function y(n, o) {
        (n === 2 ? e.reject(o) : e.resolve({ value: o, done: n }),
          (e = e.next) ? c(e.key, e.arg) : (a = null));
      }
      ((this._invoke = function (n, o) {
        return new Promise(function (l, i) {
          var s = { key: n, arg: o, resolve: l, reject: i, next: null };
          a ? (a = a.next = s) : ((e = a = s), c(n, o));
        });
      }),
        typeof t.return != 'function' && (this.return = void 0));
    }
    ((f.prototype[(typeof Symbol == 'function' && Symbol.asyncIterator) || '@@asyncIterator'] =
      function () {
        return this;
      }),
      (f.prototype.next = function (t) {
        return this._invoke('next', t);
      }),
      (f.prototype.throw = function (t) {
        return this._invoke('throw', t);
      }),
      (f.prototype.return = function (t) {
        return this._invoke('return', t);
      }),
      (u[v] = k),
      (u[v].__esModule = !0),
      (u[v].default = u[v]));
  })(c, 'wrapAsyncGenerator');
  return {
    asyncGeneratorDelegate: c.asyncGeneratorDelegate,
    asyncIterator: c.asyncIterator,
    wrapAsyncGenerator: c.wrapAsyncGenerator,
  };
})();
function _iteratorResult(value) {
  if (Object(value) !== value) throw new TypeError('Iterator result is not an object');
  return value;
}
(function () {
  // https://github.com/tc39/ecma262/pull/2819
  let done = false;
  let inner = {
    [Symbol.asyncIterator]: () => ({
      next() {
        if (done) {
          return Promise.resolve({ done: true });
        }
        done = true;
        return Promise.resolve({
          done: false,
          value: Promise.resolve(0),
        });
      },
    }),
  };
  function outer() {
    return _outer.apply(this, arguments);
  }
  function _outer() {
    _outer = babelHelpers.wrapAsyncGenerator(function* () {
      yield* babelHelpers.asyncGeneratorDelegate(babelHelpers.asyncIterator(inner));
    });
    return _outer.apply(this, arguments);
  }
  return (async function () {
    var _iteratorAbruptCompletion = false;
    var _didIteratorError = false;
    var _iteratorError;
    try {
      for (
        var _iterator = babelHelpers.asyncIterator(outer()), _step;
        (_iteratorAbruptCompletion = !(_step = _iteratorResult(await _iterator.next())).done);
        _iteratorAbruptCompletion = false
      ) {
        let x = _step.value;
        {
          expect(x).toBeInstanceOf(Promise);
          expect(await x).toBe(0);
        }
      }
    } catch (err) {
      _didIteratorError = true;
      _iteratorError = err;
    } finally {
      try {
        if (_iteratorAbruptCompletion && _iterator.return != null) {
          _iteratorResult(await _iterator.return());
        }
      } finally {
        if (_didIteratorError) {
          throw _iteratorError;
        }
      }
    }
  })();
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            asyncGeneratorFunctions: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
] as const satisfies readonly FixtureCase[];

runFixtures(fixtureCases);
