import type { Denormalizer } from './denormalize';
import type { Normalizer } from './normalize';
import type {
  CircularMark,
  DefineArgument,
  EntityDefinition,
  EntityDefinitionFor,
  EntityFields,
  EntityId,
  EntitySchemaNode,
  SchemaNode
} from './types';
import { assertEntityId, nonNullable } from './utils';
import { rememberVisit } from './visit-cache';
import { mergeEntityRecord } from '../merge-v2';
import { stringKeysOf } from '../utils/type-utils';
import { isRecord } from '../utils/guards';

/**
 * Entity-v2
 * =========
 *
 * This file is a replica of `entity.ts` with one targeted behavior change:
 * entity merge logic is delegated to the new policy-driven `merge-v2` engine.
 *
 * Original file remains unchanged.
 *
 * Entry walkthrough for merge integration:
 * 1) Normalize the incoming entity and relationship fields into `processedEntity`.
 * 2) If the entity id already exists, merge the later copy into the stored
 *    one (`mergeLaterCopy`): later wins, missing fields are kept.
 * 3) Store merged result back in visitor bucket.
 */

/**
 * The entries of an entity schema definition: field name and the schema node
 * declared for that field.
 */
export type DefinitionEntries = Array<[field: string, schema: SchemaNode]>;

/**
 * Merges a later copy of an entity into the one already stored under its id.
 *
 * 1. Later wins: a field the later copy holds replaces the stored value. A
 *    list of ids is replaced as a whole, not joined with the stored list.
 * 2. A field the later copy leaves out, or holds as `undefined`, is kept.
 * 3. Plain nested objects are merged field by field, by the same rule.
 * 4. The rule is fixed: no option and no process-wide setting changes it.
 *    The graph adapter applies the same merge when an entity arrives again
 *    through `ingest` or `crud`, so all three ways in agree.
 *
 * @param existing - The entity stored so far.
 * @param incoming - The later copy.
 * @returns The merged entity; `existing` itself when the later copy changes
 *   nothing.
 *
 * @example
 * mergeLaterCopy(
 *   { id: 'c1', body: 'first', votes: ['v1'] },
 *   { id: 'c1', votes: ['v2'] }
 * );
 * // => { id: 'c1', body: 'first', votes: ['v2'] }
 */
function mergeLaterCopy(
  existing: EntityFields,
  incoming: EntityFields
): EntityFields {
  return mergeEntityRecord(existing, incoming);
}

/**
 * A simplified EntitySchema.
 *
 * - Always reads the ID from the "id" property.
 * - The `define` method accepts only a plain object.
 */
export class EntitySchema<
  Input extends object,
  Key extends string,
  Definition extends EntityDefinition = {}
> implements EntitySchemaNode<Input, Key, Definition> {
  /**
   * Compile-time carrier for the `Input` type parameter (see
   * `EntitySchemaNode`).
   *
   * Type-only: `declare` emits no code, and the field is optional, so it is
   * never read or written at runtime. The type utilities in `./types` read
   * `Input` from it.
   */
  declare readonly INPUT_TYPE_ANCHOR?: Input;

  /**
   * The bucket of this entity: the name under which its entities are stored.
   *
   * 1. `normalize` files every entity of this schema under `entities[key]`,
   *    and `denormalize` looks it up there.
   * 2. Two schemas with the same key describe the same bucket.
   * 3. It is set once, by the constructor, and cannot be assigned afterwards.
   *
   * @example
   * const user = schema<User>().entity('users');
   * user.key; // 'users'
   * // normalize(…) => { entities: { users: { u1: { … } } }, … }
   */
  readonly key: Key;

  /**
   * The relations of this entity as they are now. Read through `definition`;
   * replaced by `define` and by nothing else.
   */
  private currentDefinition: Definition;

  /**
   * Creates the schema of one entity. Application code does not call this;
   * it uses `schema<Input>().entity(key, definition)`.
   *
   * 1. The schema copies the definition. The object that was passed in is
   *    never changed, not by this constructor and not by a later `define`.
   * 2. The definition has to be given. For an entity without relations that
   *    is the empty object.
   *
   * @param key The bucket name, see the field `key`.
   * @param definition The relations of this entity: field name to the schema
   *   of what that field holds.
   *
   * @example
   * new EntitySchema<User, 'users', {}>('users', {});
   * new EntitySchema('comments', { author: user });
   */
  constructor(key: Key, definition: Definition) {
    this.key = key;
    this.currentDefinition = { ...definition };
  }

  /**
   * The relations of this entity: field name to the schema of what that
   * field holds.
   *
   * 1. Only `define` changes it. `define` does not edit this object; it puts
   *    a new object in its place.
   * 2. So "did the relations change?" is answered by comparing two
   *    references: the object read earlier and the object read now.
   * 3. Do not edit the object you get here. An edit would change the
   *    relations without the reference changing.
   *
   * @returns The definition as it is now.
   *
   * @example
   * const before = comment.definition; // { author }
   * comment.define(self => ({ comments: [self] }));
   * comment.definition === before; // false: a new object
   * before; // still { author }
   */
  get definition(): Definition {
    return this.currentDefinition;
  }

  /**
   * Adds relations to this schema and returns it, typed with them.
   *
   * 1. It exists for relations that cannot be written when the entity is
   *    created, because the schema they point at does not exist yet: an
   *    entity that points at itself, or two entities that point at each
   *    other.
   * 2. The schema stays the same object, so every schema that already points
   *    at it keeps doing so. Its definition is replaced by a new object that
   *    holds the relations it had and the added ones. Nothing that was
   *    passed in is changed.
   * 3. A relation that is already defined under the same field is replaced
   *    by the one given here.
   * 4. `normalize`, `denormalize` and an adapter bound to this schema read
   *    the definition when they run, so they use the added relations from
   *    then on. What was normalized or stored before is not redone.
   * 5. Use the returned schema: only its type knows the added relations.
   *
   * @param definition The relations to add, or a function that is given this
   *   schema and returns them (`DefineArgument`).
   * @returns This schema, typed with the added relations.
   *
   * @example
   * // An entity that points at itself.
   * const comment = schema<Comment>()
   *   .entity('comments', { author: user })
   *   .define(self => ({ comments: [self] }));
   *
   * @example
   * // Two entities that point at each other.
   * const user = schema<User>().entity('users');
   * const contactList = schema<ContactList>().entity('contactLists', {
   *   contacts: [user]
   * });
   * const userWithContacts = user.define({ contactList });
   */
  define<CircularAwareDefinition extends EntityDefinitionFor<Input>>(
    definition: DefineArgument<this, Input, CircularAwareDefinition>
  ): EntitySchema<Input, Key, Definition & CircularAwareDefinition> {
    // The function form is given this schema as `self`. `CircularMark` exists
    // in the types only (see `DefinitionAsFunction`); the object passed is
    // `this`, unchanged.
    const extendedDefinition =
      typeof definition === 'function'
        ? definition(this as this & CircularMark)
        : definition;

    this.currentDefinition = {
      ...this.currentDefinition,
      ...extendedDefinition
    };

    // The schema is returned as the same object under a new type. TypeScript
    // cannot change the type of an existing object, so the type that knows
    // the added relations is stated here, by a cast.
    const extended: EntitySchema<Input, Key, Definition> = this;
    return extended as EntitySchema<
      Input,
      Key,
      Definition & CircularAwareDefinition
    >;
  }

  /**
   * Extracts the entity's ID from the "id" property.
   *
   * - No `id` property: `undefined`, and the entity is not stored.
   * - An `id` that is not a string: throws a `TypeError`. `schema<T>()`
   *   already rejects such a data type, so this catches data the compiler
   *   does not check, such as parsed JSON.
   * - An `id` that is the empty string: throws a `TypeError` as well. The
   *   check is `assertEntityId`.
   */
  getId(input: Input): EntityId | undefined {
    const id = isRecord(input) ? input['id'] : undefined;
    if (id === undefined) {
      return undefined;
    }

    assertEntityId(this.key, id);

    return id;
  }

  /**
   * A fallback function. (Not used in this simplified version.)
   */
  fallback(_id: EntityId) {
    return undefined;
  }

  /**
   * Returns the entries in the entity schema definition.
   */
  definitionEntries(): DefinitionEntries {
    const definition: EntityDefinition = this.definition;
    const entries: DefinitionEntries = [];

    for (const field of stringKeysOf(definition)) {
      const fieldSchema = definition[field];
      if (nonNullable(fieldSchema)) {
        entries.push([field, fieldSchema]);
      }
    }

    return entries;
  }

  /**
   * Recursively extracts relation IDs and stores normalized entities.
   *
   * Context:
   * - Called during normalization traversal when an object matches this schema.
   * - Uses visitor cache to prevent re-processing the same input (cycle detection).
   *
   * Behavior:
   * - Extracts the entity ID from input.id.
   * - Iterates each relation field defined in this schema.
   * - Recursively normalizes nested entities via visitor.visit().
   * - Stores result in visitor.entities (merged if ID already exists).
   *
   * Side effects:
   * - Adds to visitor.cache (input → id mapping).
   * - Adds/updates visitor.entities[this.key][id].
   *
   * Example:
   *   // Input: nested object with relation objects
   *   input = {
   *     id: 'p1',
   *     title: 'Hello',
   *     comments: [{ id: 'c1', body: 'First' }, { id: 'c2', body: 'Second' }]
   *   }
   *
   *   // Result: ID returned, normalized entities stored in visitor
   *   visitor.entities = {
   *     posts: { p1: { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] } },
   *     comments: {
   *       c1: { id: 'c1', body: 'First' },
   *       c2: { id: 'c2', body: 'Second' }
   *     }
   *   }
   *   returns 'p1'
   */
  normalize(input: Input, visitor: Normalizer) {
    const id = this.getId(input);

    // RECURSION ENDS: an object without an `id` is not an entity. Nothing
    // is stored.
    if (id === undefined) return;

    // REMEMBER: before the loop below. `RECURSION ENDS ON A CYCLE` in
    // `Normalizer.visitEntity` depends on it.
    rememberVisit(visitor.cache, this, input, id);

    // Clone input as entity base; id is validated version of input.id
    const processedEntity: EntityFields = {
      ...input,
      id
    };

    // RECURSION ENDS here for an entity without relations: the loop has
    // no entries.
    this.definitionEntries().forEach(([key, schema]) => {
      // RECURSION ENDS for a relation the entity does not have, or one
      // that already holds an id: nothing to walk into.
      if (
        Object.hasOwn(processedEntity, key) &&
        isRecord(processedEntity[key])
      ) {
        // RECURSION: back into the walk for a relation that holds an
        // object or a list. What comes back is an id, or a list of ids.
        processedEntity[key] = visitor.visit(processedEntity[key], schema);
      }
    });

    const existing = visitor.entities[this.key]?.[id];

    // Merge with the entity already stored under this id, or store as new.
    // Stored entities are always objects; the guard narrows the bucket's
    // `object` to the field record the merge engine works on.
    const entity = isRecord(existing)
      ? mergeLaterCopy(existing, processedEntity)
      : processedEntity;

    visitor.addEntity(this, id, entity);

    // ASCEND: Normalization complete.
    // Return ID - full data is in visitor.entities.
    return id;
  }

  /**
   * Recursively expands relation ID fields into full entity objects.
   *
   * Context:
   * - Called during the second pass of denormalization, after the entity has been
   *   fetched from normalized state and cached for cycle detection.
   *
   * Behavior:
   * - Iterates each relation field defined in this entity's schema.
   * - Skips fields not actually present on the entity (via Object.hasOwn check).
   * - Delegates to visitor.visit() to expand IDs into full denormalized entities.
   *
   * Side effects:
   * - Mutates the entity in place (not a pure function).
   * - Relies on visitor's cache for cycle safety (cache is populated before this
   *   method is called, preventing infinite recursion on circular references).
   *
   * Example:
   *   // Normalized state in store
   *   entities: {
   *     posts: { p1: { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] } },
   *     comments: {
   *       c1: { id: 'c1', body: 'First comment' },
   *       c2: { id: 'c2', body: 'Second comment' }
   *     }
   *   }
   *
   *   // Before denormalize: comments field holds just the IDs
   *   entity = { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] }
   *
   *   // After denormalize: comments field holds full comment objects
   *   entity = {
   *     id: 'p1',
   *     title: 'Hello',
   *     comments: [
   *       { id: 'c1', body: 'First comment' },
   *       { id: 'c2', body: 'Second comment' }
   *     ]
   *   }
   */
  denormalize(entity: EntityFields, visitor: Denormalizer): EntityFields {
    // RECURSION ENDS here for an entity without relations: the loop has
    // no entries.
    this.definitionEntries().forEach(([key, schema]) => {
      // RECURSION ENDS for a relation field the entity does not have.
      if (Object.hasOwn(entity, key)) {
        // RECURSION: back into the walk for a relation field that holds
        // ids. What comes back is an entity, or a list of entities.
        entity[key] = visitor.visit(entity[key], schema);
      }
    });

    // ASCEND: Denormalization complete.
    // Return fully expanded entity.
    return entity;
  }
}
