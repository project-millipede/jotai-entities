import type { PlanField, PlanNode } from './schema-plan';
import type { EntityFields, EntitySchemaNode } from './types';
import { readVisit, rememberVisit } from './visit-cache';
import type { VisitCache } from './visit-cache';

// ============================================================================
// THE ENTITY STEP OF A WALK (shared by `normalize` and `denormalize`)
// ============================================================================
//
// Both walks do the same five things when they reach an entity:
//
//   1. already visited?   the memory is asked           (shared)
//   2. open the entity    what it is, on the way in     (differs)
//   3. remember           before going deeper           (shared)
//   4. go deeper          once per relation             (shared)
//   5. close the entity   what is done on the way out   (differs)
//
// Steps 1, 3 and 4 are the recursion. They are written once, in
// `walkEntity`. Steps 2 and 5 are what makes a walk `normalize` or
// `denormalize`; each walk supplies them (`EntityWalk`).
//
// Step 4 is a function of its own, `walkFields`: a plain object with
// relations inside goes deeper the same way, and uses it too.

/**
 * OpenedEntity<Remembered>
 * ------------------------
 * What a walk gives back when it has opened an entity.
 *
 * 1. `copy` is the object whose relation fields the walk replaces, one by
 *    one, with what it finds deeper down. It is a new object: neither the
 *    input nor a stored entity is written to.
 * 2. `remembered` is what the walk hands back when the same visit comes up
 *    again, and what it hands back for this entity when it is done.
 * 3. When there is no entity to open, `openEntity` gives `undefined` in
 *    place of this, and the branch of the walk ends.
 *
 * @example
 * // normalize, for the input { id: 'c1', body: 'First', author: { … } }:
 * // { copy: { id: 'c1', body: 'First', author: { … } }, remembered: 'c1' }
 *
 * @example
 * // denormalize, for the id 'c1': the copy is also what is remembered.
 * // { copy: sameObject, remembered: sameObject }
 */
export type OpenedEntity<Remembered> = {
  copy: EntityFields;
  remembered: Remembered;
};

/**
 * Walk
 * ----
 * What `walkFields` needs from a walk: its way of going one level deeper.
 *
 * 1. What `follow` puts in place of a value is what makes a walk
 *    `normalize` or `denormalize`.
 * 2. The walk looks at the value itself before it hands it back.
 *
 * @example
 * // normalize:   `follow` puts an id in place of an entity,
 * //              and looks that no entity is left
 * // denormalize: `follow` puts an entity in place of an id,
 * //              and looks that no id is left
 */
export interface Walk {
  /**
   * Goes one level deeper: follows the plan into the value of a field.
   * The walk looks at the value itself before it hands it back.
   *
   * @param value The value of a field the definition names.
   * @param node The plan node of the schema declared for that field.
   * @returns What the walk puts in place of the value.
   */
  follow(value: unknown, node: PlanNode): unknown;
}

/**
 * EntityWalk<Item, Remembered>
 * ----------------------------
 * What a walk has to supply so that `walkEntity` can do the entity step
 * for it. `Normalizer` and `Denormalizer` each implement it.
 *
 * 1. `openEntity` and `closeEntity` are the two parts that differ between
 *    the walks: what an entity is on the way in, and what is done with it
 *    on the way out.
 * 2. `cache` and `follow` are what the shared recursion needs from the
 *    walk: its memory, and its way of going one level deeper. `follow`
 *    comes with `Walk`.
 *
 * Type parameters:
 * - `Item`: what stands for an entity before it is opened. The input
 *   object in `normalize`, the id in `denormalize`.
 * - `Remembered`: what the walk hands back for an entity. The id in
 *   `normalize`, the rebuilt copy in `denormalize`.
 *
 * @example
 * // normalize:   EntityWalk<object, EntityId>
 * // denormalize: EntityWalk<EntityId, EntityFields>
 */
export interface EntityWalk<Item, Remembered> extends Walk {
  /** The visits of the running walk, by schema and item. */
  cache: VisitCache<Item, Remembered>;

  /**
   * Step 2: opens an entity. `undefined` means there is none, and the
   * branch of the walk ends.
   *
   * @param item What stands for the entity.
   * @param schema The entity schema it was reached through.
   * @returns The working copy and what to remember, or `undefined`.
   */
  openEntity(
    item: Item,
    schema: EntitySchemaNode
  ): OpenedEntity<Remembered> | undefined;

  /**
   * Step 5: called once the relations of the copy have been walked.
   *
   * @param copy The working copy, its relation fields replaced.
   * @param remembered What was remembered for this entity.
   * @param schema The entity schema it was reached through.
   */
  closeEntity(
    copy: EntityFields,
    remembered: Remembered,
    schema: EntitySchemaNode
  ): void;
}

/**
 * Goes one level deeper, once per relation field: the one place where a
 * walk goes from an object into the relations it holds.
 *
 * 1. THE RULE: a field is walked when the object has it, whatever it
 *    holds, and is not touched when the object does not have it. No key
 *    is added and no key is removed.
 * 2. The rule is the same for an entity and for a plain object, in
 *    `normalize` and in `denormalize`: all of them call this function.
 * 3. The object handed in is written to. The caller hands in a copy.
 * 4. Each value is looked at before it is put into its place. `follow`
 *    does that itself; nothing is left to do here.
 *
 * @param walk The walk that reached the object.
 * @param copy The working copy whose relation fields are replaced.
 * @param fields The relation fields the plan names, each with its node.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; author?: User; reviewer?: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   reviewer: user
 * });
 *
 * // This post has `author` and does not have `reviewer`.
 * const input: Post = { id: 'p1', author: { id: 'u1', name: 'Ada' } };
 *
 * const { entities } = normalize(input, post);
 * // entities.posts: { p1: { id: 'p1', author: 'u1' } }
 * // `author` was walked, and no key `reviewer` was added
 */
export const walkFields = (
  walk: Walk,
  copy: EntityFields,
  fields: readonly PlanField[]
): void => {
  // RECURSION ENDS here for an object without relations: the loop has no
  // entries.
  for (const { field, node } of fields) {
    // RECURSION ENDS for a relation field the object does not have.
    if (Object.hasOwn(copy, field)) {
      // RECURSION: one level deeper, into the value of the relation.
      copy[field] = walk.follow(copy[field], node);
    }
  }
};

/**
 * The entity step of a walk, and the one place where a walk goes from an
 * entity into its relations.
 *
 * 1. An entity that this walk has already visited through the same schema
 *    is not visited again; what was remembered for it is handed back. This
 *    is the only thing that stops data that points at itself.
 * 2. The entity is remembered BEFORE its relations are walked. A relation
 *    that leads back to it then ends at point 1. Remembered after the
 *    loop, the walk would never return.
 * 3. Every relation field the copy has is walked, one level deeper
 *    (`walkFields`). Which fields those are is read from the plan the
 *    schema carries (`schema.plan`), not worked out here.
 * 4. Nothing ends the walk by depth: a chain of a few thousand entities,
 *    each inside the one before, exhausts the call stack.
 *
 * @param walk The walk that reached the entity.
 * @param item What stands for the entity: the input object in `normalize`,
 *   the id in `denormalize`.
 * @param schema The entity schema it was reached through.
 * @returns What the walk remembered for the entity, or `undefined` when
 *   there was no entity to open.
 *
 * @example
 * // normalize: the entity goes in with its relations nested. Its id comes
 * // out, and it is stored with the relations replaced by ids. The comment
 * // inside it went through the same step, one level deeper.
 * walkEntity(
 *   normalizer,
 *   { id: 'p1', title: 'Hello', comments: [{ id: 'c1', body: 'First' }] },
 *   postSchema
 * );
 * // returns 'p1'
 * // stored afterwards:
 * //   posts:    { p1: { id: 'p1', title: 'Hello', comments: ['c1'] } }
 * //   comments: { c1: { id: 'c1', body: 'First' } }
 *
 * @example
 * // denormalize: the id goes in, the entity comes out with the ids in its
 * // relation fields turned back into entities.
 * // stored:
 * //   posts:    { p1: { id: 'p1', title: 'Hello', comments: ['c1'] } }
 * //   comments: { c1: { id: 'c1', body: 'First' } }
 * walkEntity(denormalizer, 'p1', postSchema);
 * // returns
 * //   { id: 'p1', title: 'Hello', comments: [{ id: 'c1', body: 'First' }] }
 */
export const walkEntity = <Item, Remembered>(
  walk: EntityWalk<Item, Remembered>,
  item: Item,
  schema: EntitySchemaNode
): Remembered | undefined => {
  // ------------------------------------------------------------------
  // RECURSION ENDS ON A CYCLE: this walk has already visited this item
  // through this schema. It is not visited again; what was remembered is
  // handed back, finished or not.
  //
  // This is the only thing that stops data that points at itself
  // (`ada.friends = [ada]`). Without it the walk would go into `ada`,
  // into `ada.friends`, into `ada` again, and never return.
  // ------------------------------------------------------------------
  const alreadyRemembered = readVisit(walk.cache, schema, item);
  if (alreadyRemembered !== undefined) {
    return alreadyRemembered;
  }

  const opened = walk.openEntity(item, schema);

  // RECURSION ENDS: there is no entity to open.
  if (opened === undefined) {
    return undefined;
  }

  const { copy, remembered } = opened;

  // REMEMBER: before the loop below. `RECURSION ENDS ON A CYCLE` above
  // depends on it.
  rememberVisit(walk.cache, schema, item, remembered);

  // RECURSION: one level deeper, into every relation field the copy has.
  walkFields(walk, copy, schema.plan.fields);

  walk.closeEntity(copy, remembered, schema);

  return remembered;
};
