/**
 * Deletes one field of an object, in a way the compiler accepts although
 * the field is required where the object was created.
 *
 * 1. What it is for: tests that check that the library keeps its own copy
 *    of an object it was given. They change the caller's object afterwards
 *    and expect the library to behave as before.
 * 2. Why it compiles: an object with a required field is accepted where
 *    that field is optional, and an optional field may be deleted. This is
 *    how a required field is lost in ordinary code, with no cast and no
 *    complaint from the compiler.
 * 3. It changes the object it is given. The variable the caller holds
 *    keeps its type: the compiler goes on believing the field is there.
 *
 * @param given - The object to change.
 * @param field - The name of the field to delete.
 *
 * @example
 * const relations = { author: user, comments: [comment] };
 * forgetField(relations, 'comments');
 * Object.keys(relations); // ['author']
 * // relations.comments is still typed as a list for the compiler.
 */
export const forgetField = <Field extends string>(
  given: { [Name in Field]?: unknown },
  field: Field
): void => {
  delete given[field];
};
