import { PlanKind } from './schema-plan';
import type { PlanNode } from './schema-plan';
import { isEntityId } from './utils';
import { isArray, isRecord } from '../utils/guards';

// ============================================================================
// What a walk leaves at a place, held against the plan it goes along.
//
// 1. The plan says, for every place, what stands there: one entity, a list
//    of entities, a list that is gone through, a plain object.
// 2. After `normalize` no entity may be left at such a place: it holds an
//    id, a list of ids, or nothing.
// 3. After `denormalize` no id may be left at such a place: it holds an
//    entity, a list of entities, or nothing.
// 4. A place that holds nothing passes. Whether an entity is there is not
//    something the plan says.
//
// The walks call these for every value in the moment they put it into its
// place. `normalize` and `denormalize` hand their result on only when every
// place passed. That is what stands where an overload or a cast would
// otherwise state, unchecked, that the walk gives what the caller's type
// promises.
// ============================================================================

/**
 * A test for what a walk must not leave behind at a place.
 *
 * @param value - One value at a place the walk filled.
 * @returns `true` when the value is something the walk had to exchange.
 */
type LeftBehind = (value: unknown) => boolean;

/**
 * Whether one place is free of what the walk had to exchange, looked at
 * where the walk puts the value in. Only the place itself: what lies deeper
 * was looked at when it was put in.
 *
 * 1. Where one entity belongs, the value itself is tested.
 * 2. Where a list belongs, every value in the list is tested.
 * 3. A value there that is not a list is tested only when it is an object,
 *    and then as one value. `normalize` reads such an object as a list
 *    written with keys, so it had to become a list of ids.
 * 4. A list that is gone through and a plain object pass: their places were
 *    looked at one by one when they were filled.
 *
 * @param value - What the walk is about to leave at the place.
 * @param node - What the plan says about the place.
 * @param isLeftBehind - The test for what must not be left: an entity after
 *   `normalize`, an id after `denormalize`.
 * @returns `false` when something is left that the walk had to exchange.
 *
 * @example
 * const one: PlanNode = { kind: 'entity', target: user };
 * const many: PlanNode = { kind: 'entityList', target: comment };
 *
 * // After `normalize` no entity may be left: the test is `isRecord`.
 * isFreeOf('u1', one, isRecord);                     // true
 * isFreeOf({ id: 'u1' }, one, isRecord);             // false
 * isFreeOf(['c1', { id: 'c2' }], many, isRecord);    // false
 *
 * // After `denormalize` no id may be left: the test is `isEntityId`.
 * isFreeOf({ id: 'u1' }, one, isEntityId);           // true
 * isFreeOf('u1', one, isEntityId);                   // false
 * isFreeOf([{ id: 'c1' }, 'c2'], many, isEntityId);  // false
 */
const isFreeOf = (
  value: unknown,
  node: PlanNode,
  isLeftBehind: LeftBehind
): boolean => {
  switch (node.kind) {
    case PlanKind.ENTITY:
      return !isLeftBehind(value);

    case PlanKind.ENTITY_LIST:
      if (!isArray(value)) {
        return !(isRecord(value) && isLeftBehind(value));
      }
      for (const item of value) {
        if (isLeftBehind(item)) {
          return false;
        }
      }
      return true;

    case PlanKind.PLAIN_LIST:
    case PlanKind.PLAIN_OBJECT:
      return true;
  }
};

/**
 * Whether one place holds its stored form: no entity is left where an id
 * belongs. See `isFreeOf`.
 *
 * @param value - What `normalize` is about to leave at the place.
 * @param node - What the plan says about the place.
 * @returns `false` when an entity is left where an id belongs.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
 *
 * // Where one entity belongs, like the author of a comment.
 * const author: PlanNode = { kind: 'entity', target: user };
 *
 * isFreeOfEntities('u1', author);
 * // true: the id stands there
 * isFreeOfEntities(undefined, author);
 * // true: nothing stands there
 * isFreeOfEntities({ id: 'u1', name: 'Ada' }, author);
 * // false: the entity is left where its id belongs
 *
 * // Where a list of entities belongs, like the comments of a post.
 * const comments: PlanNode = { kind: 'entityList', target: comment };
 *
 * isFreeOfEntities(['c1', 'c2'], comments);
 * // true: a list of ids
 * isFreeOfEntities(['c1', { id: 'c2', body: 'Agreed' }], comments);
 * // false: one entity is left in the list
 * isFreeOfEntities({ first: { id: 'c1', body: 'Nice' } }, comments);
 * // false: a list written with keys is left as it was handed in
 *
 * // Where a plain object belongs, like `meta: { owner: user }`. It
 * // passes: its own places were looked at when they were filled.
 * const meta: PlanNode = {
 *   kind: 'plainObject',
 *   fields: [{ field: 'owner', node: author }]
 * };
 *
 * isFreeOfEntities({ note: 'draft', owner: 'u2' }, meta);
 * // true
 */
export const isFreeOfEntities = (value: unknown, node: PlanNode): boolean =>
  isFreeOf(value, node, isRecord);

/**
 * Whether one place holds its nested form: no id is left where an entity
 * belongs. See `isFreeOf`.
 *
 * @param value - What `denormalize` is about to leave at the place.
 * @param node - What the plan says about the place.
 * @returns `false` when an id is left where an entity belongs.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
 *
 * // Where one entity belongs, like the author of a comment.
 * const author: PlanNode = { kind: 'entity', target: user };
 *
 * isFreeOfIds({ id: 'u1', name: 'Ada' }, author);
 * // true: the entity stands there
 * isFreeOfIds(undefined, author);
 * // true: the entity is not stored, so nothing stands there
 * isFreeOfIds('u1', author);
 * // false: the id is left where its entity belongs
 *
 * // Where a list of entities belongs, like the comments of a post.
 * const comments: PlanNode = { kind: 'entityList', target: comment };
 *
 * isFreeOfIds([{ id: 'c1', body: 'Nice' }], comments);
 * // true: a list of entities
 * isFreeOfIds([{ id: 'c1', body: 'Nice' }, undefined], comments);
 * // true: the second one is not stored
 * isFreeOfIds([{ id: 'c1', body: 'Nice' }, 'c2'], comments);
 * // false: one id is left in the list
 * isFreeOfIds('c1', comments);
 * // true: not a list, so `denormalize` hands it back as it is
 *
 * // Where a plain object belongs, like `meta: { owner: user }`. It
 * // passes: its own places were looked at when they were filled.
 * const meta: PlanNode = {
 *   kind: 'plainObject',
 *   fields: [{ field: 'owner', node: author }]
 * };
 *
 * isFreeOfIds({ note: 'draft', owner: { id: 'u2', name: 'Bob' } }, meta);
 * // true
 */
export const isFreeOfIds = (value: unknown, node: PlanNode): boolean =>
  isFreeOf(value, node, isEntityId);
