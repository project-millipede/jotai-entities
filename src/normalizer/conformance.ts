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
 * Whether one place holds its stored form, looked at where the walk puts
 * the value in. Only the place itself: what lies deeper was looked at when
 * it was put in.
 *
 * @param value - What the walk is about to leave at the place.
 * @param node - What the plan says about the place.
 * @returns `false` when an entity is left where an id belongs.
 */
export const isStoredPlace = (value: unknown, node: PlanNode): boolean => {
  if (!isRecord(value)) {
    return true;
  }

  switch (node.kind) {
    case 'single':
      return false;

    case 'list':
      if (!isArray(value)) {
        return false;
      }
      for (const item of value) {
        if (isRecord(item)) {
          return false;
        }
      }
      return true;

    case 'each':
    case 'fields':
      return true;
  }
};

/**
 * Whether one place holds its nested form, looked at where the walk puts
 * the value in.
 *
 * @param value - What the walk is about to leave at the place.
 * @param node - What the plan says about the place.
 * @returns `false` when an id is left where an entity belongs.
 */
export const isNestedPlace = (value: unknown, node: PlanNode): boolean => {
  switch (node.kind) {
    case 'single':
      return !isEntityId(value);

    case 'list':
      if (!isArray(value)) {
        return true;
      }
      for (const item of value) {
        if (isEntityId(item)) {
          return false;
        }
      }
      return true;

    case 'each':
    case 'fields':
      return true;
  }
};
