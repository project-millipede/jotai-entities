import { EntitySchema } from './entity-v2';
import type {
  EntityId,
  EntitySchemaDefinition,
  NoUnknownFields,
  SchemaObjectNode
} from './types';

/**
 * SchemaBuilder is a helper interface for constructing entity schemas.
 *
 * It provides an `entity` method with two overloads:
 * 1. Creating an entity schema without a definition.
 * 2. Creating an entity schema with a definition.
 */
interface SchemaBuilder<Input extends object> {
  /**
   * Creates an entity schema without an additional definition.
   *
   * @param key - A unique string key that identifies the entity.
   * @returns A new instance of EntitySchema for the given input type with an
   * empty definition.
   */
  entity<Key extends string>(key: Key): EntitySchema<Input, Key, {}>;

  /**
   * Creates an entity schema with a provided definition.
   *
   * @param key - A unique string key that identifies the entity.
   * @param definition - An object describing relationships and sub‑schemas for
   * the entity.
   * @returns A new instance of EntitySchema for the given input type with the
   * provided definition.
   */
  entity<
    Key extends string,
    Definition extends EntitySchemaDefinition<Input> &
      SchemaObjectNode &
      NoUnknownFields<Input, Definition>
  >(
    key: Key,
    definition: Definition
  ): EntitySchema<Input, Key, Definition>;
}

/**
 * Creates a schema builder for the specified input type.
 *
 * This function returns an object that implements the SchemaBuilder interface.
 * The returned builder includes an `entity` method that allows you to create
 * new entity schemas in a type-safe manner.
 *
 * `T` must be an object whose `id`, if it has one, is a string (see
 * `EntityId`): `schema<{ id: number }>()` does not compile.
 *
 * @returns An object implementing SchemaBuilder for the type `T`.
 */
export const schema = <
  T extends object & { id?: EntityId }
>(): SchemaBuilder<T> => {
  return {
    /**
     * Implementation of the overloaded `entity` method.
     *
     * This method instantiates a new EntitySchema. If no definition is
     * provided, it defaults to an empty object.
     *
     * @param key - A unique identifier for the entity.
     * @param definition - (Optional) An object defining sub‑schemas for the
     * entity.
     * @returns A new instance of EntitySchema.
     */
    entity(key: string, definition: SchemaObjectNode = {}) {
      // `T` has to be spelled out: nothing in the arguments mentions the input
      // type, so inference would otherwise settle on `object`.
      return new EntitySchema<T, string, SchemaObjectNode>(key, definition);
    }
  };
};

// Re-export all the necessary modules and types.
export * from './types';
export { normalize } from './normalize';
export { denormalize } from './denormalize';
export { EntitySchema, configureEntityMergeOptionsResolver } from './entity-v2';
