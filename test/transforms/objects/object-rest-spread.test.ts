import { expect, test } from 'vitest';
import { runtimeHelpers, transformSource } from '../transform';

test('lowers object rest and spread', async () => {
  const source = `export function rename({ id, ...attributes }, extra) { return { ...attributes, identifier: id, ...extra }; }`;
  expect(
    await transformSource(source, 'input.js', {
      helpers: runtimeHelpers,
      transforms: {
        destructuring: true,
        objectRestSpread: { loose: true, useBuiltIns: true },
      },
    }),
  ).toMatchInlineSnapshot(`
    "'use strict';
    import _babelHelper from '@babel/runtime/helpers/objectDestructuringEmpty';
    import _babelHelper2 from '@babel/runtime/helpers/objectWithoutPropertiesLoose';
    var _objectDestructuringEmpty2 = { objectDestructuringEmpty: _babelHelper };
    function _objectDestructuringEmpty(t) {
      return (_objectDestructuringEmpty2.objectDestructuringEmpty(t), t);
    }
    var _objectWithoutProperties = _babelHelper2;
    export function rename(_arg, _arg6) {
      let _obj = _objectDestructuringEmpty(arguments.length > 0 ? arguments[0] : void 0),
        id = _obj.id,
        attributes = _objectWithoutProperties(_obj, ['id']);
      let extra = arguments.length > 1 ? arguments[1] : void 0;
      return Object.assign({}, attributes, { identifier: id }, extra);
    }"
  `);
});
