import type { EntityFields, EntityId, EntitySchemaNode } from './types';

/**
 * VisitCache<Item, Value>
 * -----------------------
 * What a walk over a schema has already visited: one entry per schema and
 * item. `normalize` and `denormalize` each keep one for the length of one
 * call.
 *
 * 1. A visit is a schema together with an item. Only the same schema with
 *    the same item counts as already visited.
 * 2. The schema is the first key, the item the second. Nothing is joined
 *    into one string, so two different visits cannot share an entry.
 * 3. The first key is the schema object, not its bucket name. An item
 *    reached through two schemas is visited once for each, so each schema's
 *    relations are applied.
 *
 * @example
 * // schema -> item -> value
 * // commentSchema -> 'c1' -> { id: 'c1', body: 'First' }
 * //               -> 'c2' -> { id: 'c2', body: 'Second' }
 * // userSchema    -> 'u1' -> { id: 'u1', name: 'Ada' }
 */
export type VisitCache<Item, Value> = Map<EntitySchemaNode, Map<Item, Value>>;

/**
 * The visits of one `normalize` call: input object to the id it was stored
 * under.
 *
 * The item is the input object itself, compared by identity, and not its
 * id. That keeps two cases apart:
 *
 * 1. The same object met again (data that points at itself) is not walked a
 *    second time.
 * 2. Another object with the same id is walked, and merged into the stored
 *    entity.
 */
export type NormalizeVisits = VisitCache<object, EntityId>;

/**
 * The visits of one `denormalize` call: id to the copy that is being
 * rebuilt for it.
 *
 * Handing back that copy is what makes an entity used in two places one
 * object, and what ends data that points at itself.
 */
export type DenormalizeVisits = VisitCache<EntityId, EntityFields>;

/**
 * Looks up what was remembered for a visit.
 *
 * @param cache The visits of the running walk.
 * @param schema The schema the item was reached through.
 * @param item The input object (`normalize`) or the id (`denormalize`).
 * @returns The remembered value, or `undefined` for a first visit.
 *
 * @example
 * readVisit(visits, commentSchema, 'c1'); // { id: 'c1', … } or undefined
 */
export const readVisit = <Item, Value>(
  cache: VisitCache<Item, Value>,
  schema: EntitySchemaNode,
  item: Item
): Value | undefined => cache.get(schema)?.get(item);

/**
 * Remembers a visit. Called before the walk goes into the item's relations,
 * so that a relation which leads back here finds the entry.
 *
 * @param cache The visits of the running walk.
 * @param schema The schema the item was reached through.
 * @param item The input object (`normalize`) or the id (`denormalize`).
 * @param value What to hand back when the same visit comes up again.
 *
 * @example
 * rememberVisit(visits, commentSchema, 'c1', commentCopy);
 */
export const rememberVisit = <Item, Value>(
  cache: VisitCache<Item, Value>,
  schema: EntitySchemaNode,
  item: Item,
  value: Value
): void => {
  const knownItems = cache.get(schema);

  // The schema was visited before: add to its items.
  if (knownItems !== undefined) {
    knownItems.set(item, value);
    return;
  }

  // First visit through this schema: start its items with this one.
  cache.set(schema, new Map([[item, value]]));
};
