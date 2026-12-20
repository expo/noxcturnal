import { runFixtures, type FixtureCase } from '../fixture';

export const fixtureCases = [
  {
    title: 'runtime (exec)',
    source: `var re = /(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})/;

var result = re.exec("2017-12-23");

expect(result.groups).toEqual({
  year: "2017",
  month: "12",
  day: "23",
});

expect(result.groups).toEqual({
  year: result[1],
  month: result[2],
  day: result[3],
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
var re = _wrapRegExp(/(\\d{4})-(\\d{2})-(\\d{2})/, {
  month: 2,
  day: 3,
  year: 1,
});
var result = re.exec('2017-12-23');
expect(result.groups).toEqual({
  year: '2017',
  month: '12',
  day: '23',
});
expect(result.groups).toEqual({
  year: result[1],
  month: result[2],
  day: result[3],
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'runtime — has indices (exec)',
    source: `var re = /(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})/d;

var result = re.exec("2017-12-23");

expect(result.indices.groups).toEqual({
  year: [0, 4],
  month: [5, 7],
  day: [8, 10],
});

expect(result.indices.groups).toEqual({
  year: result.indices[1],
  month: result.indices[2],
  day: result.indices[3],
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
var re = _wrapRegExp(/(\\d{4})-(\\d{2})-(\\d{2})/d, {
  month: 2,
  day: 3,
  year: 1,
});
var result = re.exec('2017-12-23');
expect(result.indices.groups).toEqual({
  year: [0, 4],
  month: [5, 7],
  day: [8, 10],
});
expect(result.indices.groups).toEqual({
  year: result.indices[1],
  month: result.indices[2],
  day: result.indices[3],
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'runtime — issue 10393 (exec)',
    source: `const regex = /(?<=a)(?<a>[a])/

const result = regex.exec("aa");

expect(result.groups).toEqual({
  a: "a"
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
const regex = _wrapRegExp(/(?<=a)([a])/, { a: 1 });
const result = regex.exec('aa');
expect(result.groups).toEqual({ a: 'a' });`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'runtime — issue 10601 (exec)',
    source: `const regex = /<(?<tag>\\d)+>.*?<\\/\\k<tag>>/su;

const result = regex.exec('<0>xxx\\nyyy</0>');

expect(result.groups).toEqual({
  tag: "0"
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
const regex = _wrapRegExp(/<(\\d)+>.*?<\\/\\1>/su, { tag: 1 });
const result = regex.exec('<0>xxx\\nyyy</0>');
expect(result.groups).toEqual({ tag: '0' });`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'runtime — match all corejs (exec)',
    source: `require('core-js/features/string/match-all.js');

const string = "Favorite GitHub repos: tc39/ecma262 v8/v8.dev";
const regex = /\\b(?<owner>[a-z0-9]+)\\/(?<repo>[a-z0-9\\.]+)\\b/g;

const matches = string.matchAll(regex);

expect(matches.next().value.groups).toEqual({
  owner: "tc39",
  repo: "ecma262",
});

expect(matches.next().value.groups).toEqual({
  owner: "v8",
  repo: "v8.dev",
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
require('core-js/features/string/match-all.js');
const string = 'Favorite GitHub repos: tc39/ecma262 v8/v8.dev';
const regex = _wrapRegExp(/\\b([a-z0-9]+)\\/([a-z0-9\\.]+)\\b/g, {
  owner: 1,
  repo: 2,
});
const matches = string.matchAll(regex);
expect(matches.next().value.groups).toEqual({
  owner: 'tc39',
  repo: 'ecma262',
});
expect(matches.next().value.groups).toEqual({
  owner: 'v8',
  repo: 'v8.dev',
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'runtime — match all (exec)',
    source: `const string = "Favorite GitHub repos: tc39/ecma262 v8/v8.dev";
const regex = /\\b(?<owner>[a-z0-9]+)\\/(?<repo>[a-z0-9\\.]+)\\b/g;

const matches = string.matchAll(regex);

expect(matches.next().value.groups).toEqual({
  owner: "tc39",
  repo: "ecma262",
});

expect(matches.next().value.groups).toEqual({
  owner: "v8",
  repo: "v8.dev",
});
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
const string = 'Favorite GitHub repos: tc39/ecma262 v8/v8.dev';
const regex = _wrapRegExp(/\\b([a-z0-9]+)\\/([a-z0-9\\.]+)\\b/g, {
  owner: 1,
  repo: 2,
});
const matches = string.matchAll(regex);
expect(matches.next().value.groups).toEqual({
  owner: 'tc39',
  repo: 'ecma262',
});
expect(matches.next().value.groups).toEqual({
  owner: 'v8',
  repo: 'v8.dev',
});`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'syntax — basic (input)',
    source: '/(?<name>)\\k<name>/;',
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
_wrapRegExp(/()\\1/, { name: 1 });`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'syntax — escape no unicode flag (input)',
    source: `/(?<\\u{41}>)\\k<\\u{41}>/;
`,
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
_wrapRegExp(/()\\1/, { A: 1 });`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'syntax — escape unicode flag (input)',
    source: '/(?<\\u{41}>)\\k<\\u{41}>/u;',
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
_wrapRegExp(/()\\1/u, { A: 1 });`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — basic (input)',
    source: '"foo".match(/(?<double>.)\\k<double>/);',
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
'foo'.match(_wrapRegExp(/(.)\\1/, { double: 1 }));`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — looks like a group unicode (input)',
    source: `/no-groups-\\(?<looks-like-a-group>looks\\)\\u{10000}/u;
`,
    filename: 'input.js',
    output: '/no-groups-\\(?<looks-like-a-group>looks\\)\\u{10000}/u;',
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — looks like a group (input)',
    source: `/no-groups-\\(?<looks-like-a-group>looks\\)/;
`,
    filename: 'input.js',
    output: '/no-groups-\\(?<looks-like-a-group>looks\\)/;',
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — name hasOwnProperty (exec)',
    source: `expect("hasOwnPropertyhasOwnProperty".match(/(?<hasOwnProperty>hasOwnProperty)\\k<hasOwnProperty>/)[1]).toBe("hasOwnProperty");
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
expect(
  'hasOwnPropertyhasOwnProperty'.match(_wrapRegExp(/(hasOwnProperty)\\1/, { hasOwnProperty: 1 }))[1],
).toBe('hasOwnProperty');`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — name hasOwnProperty (input)',
    source: `"hasOwnPropertyhasOwnProperty".match(/(?<hasOwnProperty>hasOwnProperty)\\k<hasOwnProperty>/);
`,
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
'hasOwnPropertyhasOwnProperty'.match(_wrapRegExp(/(hasOwnProperty)\\1/, { hasOwnProperty: 1 }));`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — name proto (exec)',
    source: `expect("__proto____proto__".match(/(?<__proto__>__proto__)\\k<__proto__>/)[1]).toBe("__proto__");
`,
    filename: 'exec.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
expect('__proto____proto__'.match(_wrapRegExp(/(__proto__)\\1/, { ['__proto__']: 1 }))[1]).toBe(
  '__proto__',
);`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — name proto (input)',
    source: `"__proto____proto__".match(/(?<__proto__>__proto__)\\k<__proto__>/);
`,
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
'__proto____proto__'.match(_wrapRegExp(/(__proto__)\\1/, { ['__proto__']: 1 }));`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — only when named groups (input)',
    source: '"foo".match(/(.)\\1/);',
    filename: 'input.js',
    output: "'foo'.match(/(.)\\1/);",
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — skips anonymous capturing groups (input)',
    source: '"abba".match(/(.)(?<n>.)\\k<n>\\1/);',
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
'abba'.match(_wrapRegExp(/(.)(.)\\2\\1/, { n: 2 }));`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
          },
          helpers: {
            mode: 'inline',
          },
        },
      },
    ],
  },
  {
    title: 'wrapper — test method (input)',
    source: '/^(?<x>.)\\k<x>$/.test("aa");',
    filename: 'input.js',
    output: `var _wrapRegExp = (() => {
  var c = { __proto__: null };
  (function (t, f) {
    function y(n) {
      '@babel/helpers - typeof';
      return (
        (t.typeof = y =
          typeof Symbol == 'function' && typeof Symbol.iterator == 'symbol'
            ? function (o) {
                return typeof o;
              }
            : function (o) {
                return o &&
                  typeof Symbol == 'function' &&
                  o.constructor === Symbol &&
                  o !== Symbol.prototype
                  ? 'symbol'
                  : typeof o;
              }),
        (t.typeof.__esModule = !0),
        (t.typeof.default = t.typeof),
        y(n)
      );
    }
    ((t[f] = y), (t[f].__esModule = !0), (t[f].default = t[f]));
  })(c, 'typeof');
  (function (t, o) {
    function r(f, n) {
      return (
        (t.setPrototypeOf = r =
          Object.setPrototypeOf
            ? Object.setPrototypeOf.bind()
            : function (e, s) {
                return ((e.__proto__ = s), e);
              }),
        (t.setPrototypeOf.__esModule = !0),
        (t.setPrototypeOf.default = t.setPrototypeOf),
        r(f, n)
      );
    }
    ((t[o] = r), (t[o].__esModule = !0), (t[o].default = t[o]));
  })(c, 'setPrototypeOf');
  (function (r, o) {
    var n = r.setPrototypeOf;
    function i(e, t) {
      if (typeof t != 'function' && t !== null)
        throw new TypeError('Super expression must either be null or a function');
      ((e.prototype = Object.create(t && t.prototype, {
        constructor: { value: e, writable: !0, configurable: !0 },
      })),
        Object.defineProperty(e, 'prototype', { writable: !1 }),
        t && n(e, t));
    }
    ((r[o] = i), (r[o].__esModule = !0), (r[o].default = r[o]));
  })(c, 'inherits');
  (function (o, l) {
    var x = o.typeof.default,
      b = o.setPrototypeOf,
      c = o.inherits;
    function y() {
      ((o.wrapRegExp = y =
        function (r, e) {
          return new a(r, void 0, e);
        }),
        (o.wrapRegExp.__esModule = !0),
        (o.wrapRegExp.default = o.wrapRegExp));
      var f = RegExp.prototype,
        s = new WeakMap();
      function a(t, r, e) {
        var p = RegExp(t, r);
        return (s.set(p, e || s.get(t)), b(p, a.prototype));
      }
      function v(t, r) {
        var e = s.get(r);
        return Object.keys(e).reduce(function (p, n) {
          var u = e[n];
          if (typeof u == 'number') p[n] = t[u];
          else {
            for (var i = 0; t[u[i]] === void 0 && i + 1 < u.length;) i++;
            p[n] = t[u[i]];
          }
          return p;
        }, Object.create(null));
      }
      return (
        c(a, RegExp),
        (a.prototype.exec = function (t) {
          var r = f.exec.call(this, t);
          if (r) {
            r.groups = v(r, this);
            var e = r.indices;
            e && (e.groups = v(e, this));
          }
          return r;
        }),
        (a.prototype[Symbol.replace] = function (t, r) {
          if (typeof r == 'string') {
            var e = s.get(this);
            return f[Symbol.replace].call(
              this,
              t,
              r.replace(/\\$<([^>]+)(>|$)/g, function (n, u, i) {
                if (i === '') return n;
                var g = e[u];
                return Array.isArray(g) ? '$' + g.join('$') : typeof g == 'number' ? '$' + g : '';
              }),
            );
          }
          if (typeof r == 'function') {
            var p = this;
            return f[Symbol.replace].call(this, t, function () {
              var n = arguments;
              return (
                x(n[n.length - 1]) != 'object' && (n = [].slice.call(n)).push(v(n, p)),
                r.apply(this, n)
              );
            });
          }
          return f[Symbol.replace].call(this, t, r);
        }),
        y.apply(this, arguments)
      );
    }
    ((o[l] = y), (o[l].__esModule = !0), (o[l].default = o[l]));
  })(c, 'wrapRegExp');
  return { wrapRegExp: c.wrapRegExp };
})().wrapRegExp;
_wrapRegExp(/^(.)\\1$/, { x: 1 }).test('aa');`,
    modes: [
      {
        title: 'default',
        options: {
          transforms: {
            regexpNamedCaptureGroups: true,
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
