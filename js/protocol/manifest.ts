import { encodeString } from './value-transport';
import {
  CHILD_ROLES,
  FIELD_KEY_IDS,
  NODE_TYPE_IDS,
  NODE_TYPES,
  PREDICATE_FIELDS,
} from '../generated/event-schema';
import type { NativeNodeType, ScalarPredicate, ScalarValue } from '../types';
import { ROUTE_MANIFEST_MAGIC, paddingFor } from './constants';

export interface NativeSelector {
  variants: readonly {
    nodeType: string;
    predicates: Readonly<Record<string, ScalarPredicate>>;
    parent?: NativeSelector;
    children: readonly { role: string; index?: number; selector: NativeSelector }[];
  }[];
}

export interface NativeRouteManifestEntry {
  id: number;
  pluginId: number;
  nodeType: string;
  side: 'enter' | 'exit';
  order: number;
  predicates: Readonly<Record<string, ScalarPredicate>>;
  payloadFields: readonly string[];
  parentTypes?: readonly NativeNodeType[];
  selector?: NativeSelector;
  comments?: 'inner';
}

export type ChildRetentionPlan = Readonly<Record<string, readonly string[]>>;

export const MAX_COMPILED_ROUTES = 4096;

export function packRouteManifest(
  routes: readonly NativeRouteManifestEntry[],
  includeParent: boolean,
  includeScope: boolean,
  retentionCapabilities = 0,
  childRetention: ChildRetentionPlan = {},
  retainedFields: Readonly<Record<string, readonly string[]>> = {},
  ancestorFields: Readonly<Record<string, readonly string[]>> = {},
  ancestorTypes: readonly string[] = [],
  ancestorChildParentTypes: readonly string[] = [],
  ancestryDepth = includeParent ? Number.POSITIVE_INFINITY : 0,
  includeTraversal = false,
): Buffer {
  return prepareManifest(
    includeParent,
    includeScope,
    retentionCapabilities,
    childRetention,
    retainedFields,
    ancestorFields,
    ancestorTypes,
    ancestorChildParentTypes,
    ancestryDepth,
    includeTraversal,
  )(routes);
}

// Retention sections depend exclusively on the static visitor contract.
// Dynamic selectors can bind new operands without expanding these aliases again.
export function prepareManifest(
  includeParent: boolean,
  includeScope: boolean,
  retentionCapabilities = 0,
  childRetention: ChildRetentionPlan = {},
  retainedFields: Readonly<Record<string, readonly string[]>> = {},
  ancestorFields: Readonly<Record<string, readonly string[]>> = {},
  ancestorTypes: readonly string[] = [],
  ancestorChildParentTypes: readonly string[] = [],
  ancestryDepth = includeParent ? Number.POSITIVE_INFINITY : 0,
  includeTraversal = false,
): (routes: readonly NativeRouteManifestEntry[]) => Buffer {
  if (
    !Number.isInteger(retentionCapabilities) ||
    retentionCapabilities < 0 ||
    retentionCapabilities > 0xffff
  )
    throw new Error('invalid retention capabilities');
  const concreteChildRetention = new Map<string, { wildcard: boolean; roleIds: number[] }>();
  for (const [type, requestedRoles] of Object.entries(childRetention)) {
    const concreteTypes = NODE_TYPE_IDS.has(type)
      ? [type]
      : NODE_TYPES.filter(concrete => concrete && aliasType(type, concrete));
    for (const concrete of concreteTypes) {
      const entry = concreteChildRetention.get(concrete) ?? { wildcard: false, roleIds: [] };
      for (const role of requestedRoles) {
        if (role === '*') {
          entry.wildcard = true;
          entry.roleIds.length = 0;
          continue;
        }
        if (entry.wildcard) continue;
        const declaration = CHILD_ROLES[concrete]?.[role];
        // Composite routes use union semantics: an absent role contributes no
        // request to an incompatible concrete parent variant.
        if (declaration != null && !entry.roleIds.includes(declaration.id))
          entry.roleIds.push(declaration.id);
      }
      if (entry.wildcard || entry.roleIds.length > 0) concreteChildRetention.set(concrete, entry);
    }
  }
  const concreteChildEntries = [...concreteChildRetention.entries()]
    .map(([parentType, entry]) => ({
      parentType,
      wildcard: entry.wildcard,
      roleIds: entry.roleIds.sort((left, right) => left - right),
    }))
    .sort(
      (left, right) =>
        requiredId(NODE_TYPE_IDS, left.parentType, 'child parent type') -
        requiredId(NODE_TYPE_IDS, right.parentType, 'child parent type'),
    );
  const concreteRetainedFields: Record<string, string[]> = {};
  for (const [type, fields] of Object.entries(retainedFields)) {
    const concreteTypes = NODE_TYPE_IDS.has(type)
      ? [type]
      : NODE_TYPES.filter(concrete => concrete && aliasType(type, concrete));
    for (const concrete of concreteTypes) {
      const target = (concreteRetainedFields[concrete] ??= []);
      for (const field of fields) if (!target.includes(field)) target.push(field);
    }
  }
  const concreteAncestorFields: Record<string, string[]> = {};
  for (const [type, fields] of Object.entries(ancestorFields)) {
    const concreteTypes = NODE_TYPE_IDS.has(type)
      ? [type]
      : NODE_TYPES.filter(concrete => concrete && aliasType(type, concrete));
    for (const concrete of concreteTypes) {
      const target = (concreteAncestorFields[concrete] ??= []);
      for (const field of fields) if (!target.includes(field)) target.push(field);
    }
  }
  const expandTypes = (types: readonly string[]) => [
    ...new Set(
      types.flatMap(type =>
        NODE_TYPE_IDS.has(type)
          ? [type]
          : NODE_TYPES.filter(concrete => concrete && aliasType(type, concrete)),
      ),
    ),
  ];
  const concreteAncestorTypes = expandTypes(ancestorTypes);
  const concreteAncestorChildParentTypes = expandTypes(ancestorChildParentTypes);
  const suffix: number[] = [];
  for (const entry of concreteChildEntries) {
    suffix.push(
      requiredId(NODE_TYPE_IDS, entry.parentType, 'child parent type'),
      Number(entry.wildcard),
      entry.roleIds.length,
      ...entry.roleIds,
    );
  }
  const retainedFieldEntries = Object.entries(concreteRetainedFields);
  suffix.push(retainedFieldEntries.length);
  for (const [nodeType, fields] of retainedFieldEntries) {
    suffix.push(requiredId(NODE_TYPE_IDS, nodeType, 'retained field node type'), fields.length);
    for (const field of fields) suffix.push(requiredId(FIELD_KEY_IDS, field, 'retained field'));
  }
  const ancestorFieldEntries = Object.entries(concreteAncestorFields);
  const hasAncestorPlan =
    ancestorFieldEntries.length > 0 ||
    concreteAncestorTypes.length > 0 ||
    concreteAncestorChildParentTypes.length > 0 ||
    (includeParent && ancestryDepth !== Number.POSITIVE_INFINITY);
  if (hasAncestorPlan) {
    suffix.push(ancestorFieldEntries.length);
    for (const [nodeType, fields] of ancestorFieldEntries) {
      suffix.push(requiredId(NODE_TYPE_IDS, nodeType, 'ancestor field node type'), fields.length);
      for (const field of fields) suffix.push(requiredId(FIELD_KEY_IDS, field, 'ancestor field'));
    }
    suffix.push(concreteAncestorTypes.length);
    for (const type of concreteAncestorTypes)
      suffix.push(requiredId(NODE_TYPE_IDS, type, 'ancestor node type'));
    suffix.push(concreteAncestorChildParentTypes.length);
    for (const type of concreteAncestorChildParentTypes)
      suffix.push(requiredId(NODE_TYPE_IDS, type, 'ancestor child parent type'));
    suffix.push(ancestryDepth === Number.POSITIVE_INFINITY ? 0xffffffff : ancestryDepth);
  }
  const flags =
    Number(includeParent) |
    (Number(includeScope) << 1) |
    (retentionCapabilities << 2) |
    (Number(includeTraversal) << 18);
  const childCount = concreteChildEntries.length;
  return routes => packRoutes(routes, flags, childCount, suffix);
}

function packRoutes(
  routes: readonly NativeRouteManifestEntry[],
  flags: number,
  childCount: number,
  suffix: number[],
): Buffer {
  if (routes.length > MAX_COMPILED_ROUTES) throw new Error('compiled route limit exceeded');
  const strings: string[] = [];
  const stringIds = new Map<string, number>();
  const intern = (value: string) => {
    const existing = stringIds.get(value);
    if (existing != null) return existing;
    const id = strings.length;
    strings.push(value);
    stringIds.set(value, id);
    return id;
  };
  const words: number[] = [ROUTE_MANIFEST_MAGIC, flags, routes.length, 0, 0, 0, childCount];
  const packPredicates = (predicates: Readonly<Record<string, ScalarPredicate>>) => {
    for (const [field, predicate] of Object.entries(predicates)) {
      const values: readonly ScalarValue[] =
        'equals' in predicate
          ? [predicate.equals as ScalarValue]
          : 'oneOf' in predicate
            ? (predicate.oneOf as readonly ScalarValue[])
            : [predicate.present];
      words.push(
        requiredId(FIELD_KEY_IDS, field, 'field'),
        'equals' in predicate ? 0 : 'oneOf' in predicate ? 1 : 2,
        values.length,
      );
      for (const value of values) {
        if (typeof value === 'string') words.push(0, intern(encodeString(value)));
        else if (typeof value === 'number') words.push(1, intern(String(value)));
        else if (typeof value === 'boolean') words.push(2, Number(value));
        else words.push(3, 0);
      }
    }
  };
  let selectorNodes = 0;
  const packSelector = (selector: NativeSelector, depth = 0): void => {
    if (depth >= 8 || (selectorNodes += selector.variants.length) > 4096)
      throw new Error('compiled selector limit exceeded');
    words.push(selector.variants.length);
    for (const variant of selector.variants) {
      words.push(
        requiredId(NODE_TYPE_IDS, variant.nodeType, 'selector node type'),
        Object.keys(variant.predicates).length,
        Number(variant.parent != null),
        variant.children.length,
      );
      packPredicates(variant.predicates);
      if (variant.parent) packSelector(variant.parent, depth + 1);
      for (const child of variant.children) {
        const role = CHILD_ROLES[variant.nodeType]?.[child.role];
        if (!role) throw new Error('unknown selector child role');
        words.push(role.id, child.index ?? 0xffffffff);
        packSelector(child.selector, depth + 1);
      }
    }
  };
  for (const route of routes) {
    const predicates = Object.entries(route.predicates);
    if (predicates.length > 64 || route.payloadFields.length > 64)
      throw new Error(`compiled route ${route.id} exceeds field limits`);
    words.push(
      route.id,
      requiredId(NODE_TYPE_IDS, route.nodeType, 'node type'),
      route.side === 'exit' ? 1 : 0,
      route.pluginId,
      route.order,
      Number(route.comments === 'inner') |
        (Number(route.parentTypes != null) << 1) |
        (Number(route.selector != null) << 2),
      predicates.length,
      route.payloadFields.length,
    );
    if (route.parentTypes != null) {
      if (route.parentTypes.length === 0 || route.parentTypes.length >= NODE_TYPES.length)
        throw new Error('invalid parent type filter');
      const types = [...new Set(route.parentTypes)];
      words.push(
        types.length,
        ...types.map(type => requiredId(NODE_TYPE_IDS, type, 'parent type')),
      );
    }
    if (route.selector) packSelector(route.selector);
    packPredicates(route.predicates);
    for (const field of route.payloadFields) words.push(requiredId(FIELD_KEY_IDS, field, 'field'));
  }
  for (const word of suffix) words.push(word);
  words[3] = strings.length;
  words[4] = words.length * 4;
  words[5] = routes.reduce((count, route) => Math.max(count, route.pluginId + 1), 0);
  const stringsBytes = strings.reduce(
    (total, value) => total + 4 + Buffer.byteLength(value) + paddingFor(Buffer.byteLength(value)),
    0,
  );
  const output = Buffer.allocUnsafe(words.length * 4 + stringsBytes);
  words.forEach((word, index) => output.writeUInt32LE(word >>> 0, index * 4));
  let offset = words.length * 4;
  for (const value of strings) {
    const length = output.write(value, offset + 4, 'utf8');
    output.writeUInt32LE(length, offset);
    offset += 4 + length;
    const padding = paddingFor(length);
    output.fill(0, offset, offset + padding);
    offset += padding;
  }
  return output;
}

function aliasType(alias: string, concrete: string): boolean {
  if (alias === concrete) return true;
  if (alias === 'Identifier') return concrete === 'Identifier';
  if (alias === 'Function')
    return concrete === 'Function' || concrete === 'ArrowFunctionExpression';
  if (alias === 'Class') return concrete === 'Class';
  if (alias === 'Expression') return PREDICATE_FIELDS[concrete] != null;
  return false;
}

function requiredId(map: ReadonlyMap<string, number>, value: string, kind: string): number {
  const id = map.get(value);
  if (id == null) throw new Error(`unknown routed ${kind}: ${value}`);
  return id;
}
