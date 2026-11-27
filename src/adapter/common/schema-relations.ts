import type { EntitySchemaNode, SchemaNode } from '../../normalizer';
import {
  compileSchema,
  isFieldStep,
  type EntityPlan,
  type RelationSlot
} from '../../normalizer/schema-plan';

/**
 * Schema-derived relations
 * ========================
 *
 * A schema states exactly which fields of an entity refer to other entities.
 * This module reads that statement so the adapter does not have to guess it
 * from the data ("every array of strings is probably a relation").
 *
 * It reads it from the schema plan (`normalizer/schema-plan.ts`), the same
 * plan the normalizer is built on, and keeps of it what the adapter asks:
 *
 *   schema<Post>().entity('posts', {
 *     author: userEntity,             // a single relation: no list path
 *     comments: [commentEntity],      // -> list path 'comments'
 *     meta: { editors: [userEntity] } // -> list path 'meta.editors'
 *   })
 *
 * A field like `tags: string[]` is not named by the schema and is therefore
 * not a relation, whatever its values look like.
 */

/**
 * BucketRelations
 * ---------------
 * What the adapter knows about one bucket.
 *
 * 1. `schema`: the entity schema whose entities are stored in the bucket.
 *    The adapter locks its definition before the first write
 *    (`lockDefinitionsOnWrite`).
 * 2. `listPaths`: the dotted paths of the lists of ids the adapter can
 *    address in an entity of the bucket, in the order of the definition.
 *    Each of them is stored as a list of its own.
 *
 * One object exists per plan of a schema: asking twice gives the same
 * object and the same `listPaths` array, until a `define` puts a new
 * definition in place.
 *
 * @example
 * // post: { author: user, comments: [comment], meta: { editors: [user] } }
 * // resolver('posts')
 * // { schema: post, listPaths: ['comments', 'meta.editors'] }
 */
export type BucketRelations = {
  schema: EntitySchemaNode;
  listPaths: readonly string[];
};

/**
 * Looks up what the adapter knows about one bucket.
 *
 * @param bucketKey - The name of the bucket.
 * @returns The schema and the list paths of the bucket, or `undefined` when
 *   no schema describes that bucket.
 *
 * @example
 * const resolver = createRelationResolver([post]);
 * resolver('posts')?.listPaths; // ['comments', 'meta.editors']
 * resolver('users')?.listPaths; // []
 * resolver('drafts');           // undefined
 */
export type RelationResolver = (
  bucketKey: string
) => BucketRelations | undefined;

/**
 * Says whether a relation slot is a list the adapter can address.
 *
 * 1. It has to be a list of entities, not a single relation.
 * 2. Every step to it has to be a step into a field. Then one dotted path
 *    leads to it, and an entity has one such list. A step through the
 *    elements of a list of plain objects (`items: [{ products: [product] }]`)
 *    gives one list per element; no single path names one of them, and they
 *    are left to the normalizer.
 *
 * @param slot - A relation slot of an entity plan.
 * @returns `true` when the slot is a list relation behind field steps only.
 *
 * @example
 * // post: { author: user, comments: [comment], meta: { editors: [user] } }
 * // order: { groups: [{ members: [user] }] }
 * isAddressableList(comments);     // true:  'comments'
 * isAddressableList(metaEditors);  // true:  'meta.editors'
 * isAddressableList(author);       // false: a single relation
 * isAddressableList(groupMembers); // false: 'groups[].members'
 */
const isAddressableList = (slot: RelationSlot): boolean =>
  slot.kind === 'list' && slot.steps.every(isFieldStep);

/**
 * The answers already worked out, per plan. A `define` gives the schema a
 * new plan, so an answer made from the plan before it is not found again
 * and goes away with that plan.
 */
const relationsOfPlan = new WeakMap<EntityPlan, BucketRelations>();

/**
 * What the adapter knows about the bucket of one entity plan. Worked out
 * on the first call for a plan and handed out again afterwards.
 *
 * @param plan - The plan of the entity schema of the bucket.
 * @returns The schema of the plan and its addressable list paths.
 *
 * @example
 * const plan = compileEntity(post);
 * bucketRelationsOf(plan);
 * // { schema: post, listPaths: ['comments', 'meta.editors'] }
 * bucketRelationsOf(plan) === bucketRelationsOf(plan); // true
 */
const bucketRelationsOf = (plan: EntityPlan): BucketRelations => {
  const known = relationsOfPlan.get(plan);
  if (known !== undefined) {
    return known;
  }

  const relations: BucketRelations = {
    schema: plan.schema,
    listPaths: plan.slots.filter(isAddressableList).map(slot => slot.path)
  };
  relationsOfPlan.set(plan, relations);

  return relations;
};

/**
 * Creates a resolver over every entity schema reachable from `roots`.
 *
 * 1. The schema is compiled once (`compileSchema`). A look-up is a look-up
 *    in the plan; nothing is walked or built per call.
 * 2. A `define` before data was stored is followed: the plan notices the
 *    new definition, and the next look-up answers from it.
 * 3. A `define` that would change the relations after data was stored does
 *    not get that far: it is rejected by the schema (`lockDefinition`).
 *
 * @param roots - The root schemas the adapter is bound to.
 * @returns The look-up by bucket name.
 *
 * @example
 * const resolver = createRelationResolver([[post]]);
 * resolver('posts')?.listPaths;    // ['comments']
 * resolver('comments')?.listPaths; // []: reached through `post`
 * resolver('drafts');              // undefined
 */
export const createRelationResolver = (
  roots: readonly SchemaNode[]
): RelationResolver => {
  const schemaPlan = compileSchema(roots);

  return bucketKey => {
    const plan = schemaPlan.entity(bucketKey);

    return plan === undefined ? undefined : bucketRelationsOf(plan);
  };
};

/**
 * The list-relation paths declared for a bucket.
 *
 * `[]` when the schema declares no list relation for this bucket, or does not
 * know the bucket at all.
 */
export const declaredListRelationPaths = (
  resolver: RelationResolver,
  bucketKey: string
): readonly string[] => resolver(bucketKey)?.listPaths ?? [];
