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
  compilePlan,
  describeSlotChanges,
  hasSlotChanges
} from './schema-plan';
import type { EntityPlan } from './schema-plan';
import { assertEntityId } from './utils';
import { isRecord } from '../utils/guards';

/**
 * The schema of one entity.
 *
 * 1. It holds data and answers questions about one entity: its bucket
 *    (`key`), its relations (`definition`), the same relations compiled
 *    (`plan`), the id of an input object (`getId`), and what stands in for
 *    an entity that is not stored (`fallback`).
 * 2. It does not walk. Going through an input or through stored data,
 *    relation by relation, is done by `Normalizer` and `Denormalizer`,
 *    which ask the schema as they go.
 * 3. The id is always read from the `id` property.
 * 4. It is open until it is first used, and locked from then on
 *    (`lockDefinition`): `define` is for the time before.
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
   * The plan of this schema: what its definition says, worked out. It is
   * also what says that the schema is locked.
   *
   * 1. `undefined` as long as the schema is open: nothing was compiled, and
   *    `define` may change the definition.
   * 2. It is made once, by `lockDefinition`. From then on the schema is
   *    locked: the plan is never made again and never replaced.
   * 3. It is read through `plan`.
   */
  private currentPlan: EntityPlan | undefined;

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
   * 4. It is for the time before the schema is used. The first use locks
   *    the schema (`lockDefinition`). From then on a `define` that repeats
   *    the relations passes and replaces nothing, and one that would add,
   *    remove or re-target a relation is rejected.
   * 5. Use the returned schema: only its type knows the added relations.
   *
   * @param definition The relations to add, or a function that is given this
   *   schema and returns them (`DefineArgument`).
   * @returns This schema, typed with the added relations.
   * @throws {TypeError} When the schema is locked and the relations would
   *   change.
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

    if (this.currentPlan === undefined) {
      // Open: the definition is replaced, and nothing is compiled.
      // The plan is made when the schema is locked (`lockDefinition`).
      this.currentDefinition = nextDefinition;
    } else {
      // THE VALIDATION.
      // The schema is locked: its plan was compiled and is final.
      // The definition this `define` asks for is compiled for one purpose
      // only: to compare its relations with that plan.
      // The same relations pass, and nothing is replaced.
      // A relation that was added, removed or re-targeted is rejected.
      const changes = compareRelations(
        this.currentPlan.slots,
        compilePlan(this, nextDefinition).slots
      );

      if (hasSlotChanges(changes)) {
        throw new TypeError(
          `Bucket "${this.key}": its definition is locked, because entities were stored under it (${describeSlotChanges(changes)}). Define all relations before loading data.`
        );
      }
    }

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
   * The plan of this schema: its relations, compiled. It only reads.
   *
   * 1. The plan is there once the schema is locked (`lockDefinition`).
   *    Reading it compiles nothing and locks nothing.
   * 2. It is the same object every time, and it is final.
   * 3. On a schema that is not locked there is no plan yet, and reading it
   *    throws. Through `normalize`, `denormalize` and the adapter that
   *    cannot happen: all three lock the schemas they reach before they
   *    read a plan (`prepareRoot`).
   *
   * @returns The plan of this schema.
   * @throws {TypeError} When the schema is not locked yet.
   *
   * @example
   * const post = schema<Post>().entity('posts', { author: user });
   * post.plan;                            // TypeError: not locked yet
   * post.lockDefinition();
   * post.plan.slots.map(slot => slot.path); // ['author']
   * post.plan === post.plan;              // true
   */
  get plan(): EntityPlan {
    if (this.currentPlan === undefined) {
      throw new TypeError(
        `Bucket "${this.key}": its plan was read before its definition was locked.`
      );
    }

    return this.currentPlan;
  }

  /**
   * Locks the definition of this schema. This is the moment the schema
   * freezes: its plan is compiled here, once, and from here on `define`
   * may repeat its relations and may not change them.
   *
   * 1. The definition is compiled as it is at this moment, and the plan is
   *    kept (`plan`). Every `define` before only replaced the definition;
   *    none of them compiled anything.
   * 2. On a schema that is locked already it does nothing.
   * 3. One place in the library calls it: the step that prepares a root
   *    (`prepareRoot`), for every schema the root reaches. An adapter
   *    runs that step when it is created; `normalize` and `denormalize`
   *    at their first call with a root. So a schema is locked at its
   *    first use, and nobody has to call this by hand.
   * 4. A `define` that would add, remove or re-target a relation of a
   *    locked definition throws a `TypeError` and changes nothing. A
   *    `define` that repeats the relations passes, and replaces nothing.
   * 5. A lock is not taken back.
   * 6. It belongs to the schema: a schema that serves several adapters, or
   *    an adapter and plain `normalize` calls, is locked for all of them
   *    by the first use.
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
    if (this.currentPlan === undefined) {
      this.currentPlan = compilePlan(this, this.currentDefinition);
    }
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
