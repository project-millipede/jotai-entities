import type {
  CircularMark,
  DefineArgument,
  EntityDefinition,
  EntityDefinitionFor,
  EntityId,
  EntitySchemaNode
} from './types';
import {
  compareRelations,
  describeSlotChanges,
  hasSlotChanges
} from './schema-plan';
import { assertEntityId } from './utils';
import { isRecord } from '../utils/guards';

/**
 * The schema of one entity.
 *
 * 1. It holds data and answers questions about one entity: its bucket
 *    (`key`), its relations (`definition`), the id of an input object
 *    (`getId`), and what stands in for an entity that is not stored
 *    (`fallback`).
 * 2. It does not walk. Going through an input or through stored data,
 *    relation by relation, is done by `Normalizer` and `Denormalizer`,
 *    which ask the schema as they go.
 * 3. The id is always read from the `id` property.
 *
 * @example
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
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
   * Whether entities were stored under the definition of this schema. Set
   * by `lockDefinition`, read by `define`, and never unset.
   */
  private definitionLocked = false;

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

    const nextDefinition = {
      ...this.currentDefinition,
      ...extendedDefinition
    };

    // THE VALIDATION, before anything is replaced: a definition that
    // entities were stored under may be repeated, and may not change.
    if (this.definitionLocked) {
      const changes = compareRelations(this.currentDefinition, nextDefinition);

      if (hasSlotChanges(changes)) {
        throw new TypeError(
          `Bucket "${this.key}": its definition is locked, because entities were stored under it (${describeSlotChanges(changes)}). Define all relations before loading data.`
        );
      }
    }

    this.currentDefinition = nextDefinition;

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
   * Locks the definition of this schema: from now on `define` may repeat
   * its relations, and may not change them.
   *
   * 1. It is called by whoever stores entities of this schema; the adapter
   *    does so before its first write to the bucket. Stored entities have
   *    the shape the definition gave them, and a changed definition would
   *    no longer describe them.
   * 2. A `define` that would add, remove or re-target a relation of a
   *    locked definition throws a `TypeError` and changes nothing. A
   *    `define` that repeats the relations passes.
   * 3. A lock is not taken back, not even when every stored entity is
   *    removed again.
   * 4. It belongs to the schema, not to one adapter: a schema that serves
   *    several adapters is locked for all of them by the first that stores
   *    under it.
   *
   * @example
   * const post = schema<Post>().entity('posts', { author: user });
   * post.lockDefinition();
   * post.define({ author: user });        // passes: the same relations
   * post.define({ comments: [comment] }); // TypeError: Bucket "posts": its
   * // definition is locked, because entities were stored under it
   * // (added: "comments"). Define all relations before loading data.
   */
  lockDefinition(): void {
    this.definitionLocked = true;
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
   * What `denormalize` uses for an entity that is not stored.
   *
   * @param _id The id that was looked up.
   * @returns Always `undefined`: a missing entity stays missing.
   */
  fallback(_id: EntityId) {
    return undefined;
  }
}
