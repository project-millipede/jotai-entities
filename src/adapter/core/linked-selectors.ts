import { atom, type Atom } from 'jotai/vanilla';
import { PlanKind } from '../../normalizer/schema-plan';
import type { PlanField, PlanNode } from '../../normalizer/schema-plan';
import { isArray, isPlainObject } from '../../utils/guards';
import type { RelationResolver } from '../common/schema-relations';
import type { EntityRecord } from '../common/types';
import { createAtomCache, getOrCreateCachedAtom } from './cache';
import type { GraphAtomSelectors, GraphLinkedSelectors } from './types';

/** The atom of one linked entity. */
type LinkedEntityAtom = Atom<EntityRecord | undefined>;

/**
 * The value of the atom of a list relation: the atoms of its entities, in
 * the order of the list. `undefined` when the entity tracks no such list.
 */
type LinkedList = LinkedEntityAtom[] | undefined;

/**
 * Where a record stands that is being linked.
 *
 * 1. `entityType` and `id` name the entity the record belongs to.
 * 2. `path` is the way from the entity to the record, fields joined with a
 *    dot. The entity itself has the empty path.
 * 3. `ownLists` are the paths of the lists this entity keeps as slices of
 *    their own. Such a path leads through fields only, so a record inside
 *    a list of plain objects never stands at one: a list relation there
 *    is stored with its object.
 */
type Place = {
  entityType: string;
  id: string;
  path: string;
  ownLists: readonly string[];
};

/**
 * Check: does the entity keep a list of its own somewhere below this path?
 *
 * @param ownLists - The paths of the entity's own lists, see `Place`.
 * @param path - The path of a plain part inside the entity.
 * @returns `true` when a list path starts with that path and a dot.
 *
 * @example
 * hasOwnListBelow(['comments', 'meta.editors'], 'meta'); // true
 * hasOwnListBelow(['comments', 'meta.editors'], 'me');   // false
 */
const hasOwnListBelow = (ownLists: readonly string[], path: string): boolean =>
  ownLists.some(listPath => listPath.startsWith(`${path}.`));

/**
 * Builds the selector of linked entities on top of the slice selectors.
 *
 * 1. A linked entity is the stored entity with every relation exchanged
 *    for an atom. Nothing is stored for it: it is derived from the
 *    entity's fields and from the set of its lists.
 * 2. Which fields are relations, of which kind, and to which bucket they
 *    lead, is read from the plan of the entity's schema. Nothing is
 *    guessed from the values.
 * 3. A related entity is never read here. It is handed out as its atom,
 *    so a change of it tells its own readers and nobody else.
 * 4. The same slice gives the same atom, as with every other selector.
 *
 * @param selectors - The slice selectors of the adapter.
 * @param relationResolver - The look-up of a bucket's plan.
 * @returns The selector of linked entities.
 *
 * @example
 * const { linkedEntityAtom } = createLinkedSelectors(selectors, resolver);
 * const post = store.get(linkedEntityAtom('posts', 'p1'));
 * // post.title    => 'Hello'
 * // post.author   => the atom of users/u1
 * // post.comments => one atom; its value is [atom of c1, atom of c2]
 */
export const createLinkedSelectors = (
  selectors: GraphAtomSelectors,
  relationResolver: RelationResolver
): GraphLinkedSelectors => {
  const linkedEntityCache = createAtomCache<EntityRecord | undefined>();
  const linkedListCache = createAtomCache<LinkedList>();

  /**
   * The atom of one list relation of one entity.
   *
   * 1. Its value is the list of the atoms of the related entities.
   * 2. It notifies when the ids of that list change: an entity is added,
   *    removed or moved. A change inside a related entity notifies nobody
   *    here.
   *
   * @param place - The entity, and the path of the list inside it.
   * @param targetType - The bucket of the entities in the list.
   * @returns The atom of the list, the same one for the same entity and
   *   path.
   *
   * @example
   * store.get(linkedListAtom(postsP1AtComments, 'comments'));
   * // => [linkedEntityAtom('comments', 'c1'),
   * //     linkedEntityAtom('comments', 'c2')]
   */
  const linkedListAtom = (
    place: Place,
    targetType: string
  ): Atom<LinkedList> => {
    const { entityType, id, path } = place;

    return getOrCreateCachedAtom(
      linkedListCache,
      [entityType, id, path],
      () => {
        const idsAtom = selectors.relationIdListAtom(entityType, id, path);

        return atom(get =>
          get(idsAtom)?.map(relatedId =>
            linkedEntityAtom(targetType, relatedId)
          )
        );
      }
    );
  };

  /**
   * Exchanges the relations in one value, as its plan node says.
   *
   * 1. `entity`: an id becomes the atom of that entity.
   * 2. `entityList`: a list of ids that is stored with its object becomes
   *    a list of atoms. A list that is a slice of its own is not handled
   *    here; see `linkRecord`.
   * 3. `plainObject`: a plain object is linked field by field.
   * 4. `plainList`: every element of a list is looked at with the
   *    element's node.
   * 5. A value that is not what the node expects is handed back as it is.
   *
   * @param value - The stored value.
   * @param node - The plan node of the schema declared at this place.
   * @param place - Where the value stands.
   * @returns The value with its relations exchanged; the very same value
   *   when it holds none.
   *
   * @example
   * linkValue('u1', { kind: 'entity', target: user }, place);
   * // => linkedEntityAtom('users', 'u1')
   */
  const linkValue = (value: unknown, node: PlanNode, place: Place): unknown => {
    switch (node.kind) {
      case PlanKind.ENTITY:
        return typeof value === 'string'
          ? linkedEntityAtom(node.target.key, value)
          : value;

      case PlanKind.ENTITY_LIST:
        return isArray(value)
          ? value.map(relatedId =>
              typeof relatedId === 'string'
                ? linkedEntityAtom(node.target.key, relatedId)
                : relatedId
            )
          : value;

      case PlanKind.PLAIN_OBJECT:
        return isPlainObject(value)
          ? linkRecord(value, node.fields, place)
          : value;

      case PlanKind.PLAIN_LIST: {
        const { element } = node;
        if (element === undefined || !isArray(value)) {
          return value;
        }

        let changed = false;
        const linked = value.map(item => {
          const linkedItem = linkValue(item, element, place);
          changed = changed || linkedItem !== item;

          return linkedItem;
        });

        return changed ? linked : value;
      }
    }
  };

  /**
   * Exchanges the relations in the fields of one record.
   *
   * 1. A list relation that the entity keeps as a slice of its own is not
   *    in the record. Its atom is put where the list stands.
   * 2. Such a list can stand inside a plain part the record does not have:
   *    the list was written by itself (`relationOps`), and the entity has
   *    no other field there. The part is then made for the list alone, as
   *    it is in the stored entity.
   * 3. Every other field with a plan node is looked at by `linkValue`.
   * 4. The record is copied only when a field changes. A record without
   *    relations is handed back as it is.
   *
   * @param record - The stored record: an entity's fields, or a plain
   *   object inside them.
   * @param fields - The fields of the record that have a schema.
   * @param place - Where the record stands.
   * @returns The record with its relations exchanged.
   *
   * @example
   * // fields of posts/p1: { id: 'p1', title: 'Hello', author: 'u1' }
   * // lists of posts/p1:  comments
   * linkRecord(fields, plan.fields, place);
   * // => { id: 'p1', title: 'Hello',
   * //      author: linkedEntityAtom('users', 'u1'),
   * //      comments: the atom of the list }
   */
  const linkRecord = (
    record: EntityRecord,
    fields: readonly PlanField[],
    place: Place
  ): EntityRecord => {
    let output = record;
    const put = (field: string, value: unknown): void => {
      if (output === record) {
        output = { ...record };
      }
      output[field] = value;
    };

    for (const { field, node } of fields) {
      const path = place.path === '' ? field : `${place.path}.${field}`;
      const here: Place = { ...place, path };

      if (node.kind === PlanKind.ENTITY_LIST && place.ownLists.includes(path)) {
        put(field, linkedListAtom(here, node.target.key));
        continue;
      }

      const stored = record[field];
      const value =
        node.kind === PlanKind.PLAIN_OBJECT &&
        !isPlainObject(stored) &&
        hasOwnListBelow(place.ownLists, path)
          ? {}
          : stored;

      const linked = linkValue(value, node, here);
      if (linked !== stored) {
        put(field, linked);
      }
    }

    return output;
  };

  /**
   * The atom of one linked entity.
   *
   * 1. `undefined` while the entity is not stored.
   * 2. It notifies when a field of the entity changes, when a list is added
   *    to or dropped from it, and when the entity is created or removed.
   * 3. It does not notify when the ids inside one of its lists change, nor
   *    when a related entity changes. Those have atoms of their own.
   *
   * @param entityType - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The atom of the linked entity, the same one for the same
   *   bucket and id.
   *
   * @example
   * linkedEntityAtom('posts', 'p1') === linkedEntityAtom('posts', 'p1');
   * // => true
   */
  const linkedEntityAtom = (
    entityType: string,
    id: string
  ): LinkedEntityAtom => {
    return getOrCreateCachedAtom(linkedEntityCache, [entityType, id], () => {
      const fieldsAtom = selectors.entityFieldsAtom(entityType, id);
      const ownListsAtom = selectors.relationPathListAtom(entityType, id);
      // The plan of a bucket never changes once an adapter exists.
      const plan = relationResolver(entityType);

      return atom(get => {
        const fields = get(fieldsAtom);
        if (fields === undefined || plan === undefined) {
          return fields;
        }

        return linkRecord(fields, plan.fields, {
          entityType,
          id,
          path: '',
          ownLists: get(ownListsAtom)
        });
      });
    });
  };

  return { linkedEntityAtom };
};
