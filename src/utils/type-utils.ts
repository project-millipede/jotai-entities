/**
 * Narrow `keyof TObject` down to *only string keys*.
 *
 * Why this exists:
 *
 * 1) JavaScript reality:
 *    - Property keys are **string** or **symbol**.
 *    - Numeric property access is allowed and coerces to a string:
 *        obj[123]  // same as obj["123"]
 *
 * 2) TypeScript modeling:
 *    - For “string-indexed” objects
 *      (e.g. `Record<string, X>` / `{ [k: string]: X }`),
 *      TypeScript models `keyof TObject` as `string | number`.
 *    - This `number` is a typing convenience to reflect that numeric access is
 *      valid, not a statement that JS objects truly have “number keys”.
 *
 * 3) Practical motivation:
 *    - The extra `number` is annoying when you want to pass keys into APIs that
 *      expect plain `string` (e.g. `Set<string>.has(...)`) and when iterating
 *      keys safely.
 *
 * Note:
 * - This is a **type-level utility**, not a runtime type guard.
 *   It does not validate or coerce keys at runtime; it only affects
 *   TypeScript’s checking.
 *
 * Example:
 *   type InputRecord = Record<string, unknown>;
 *   type MixedKeys = keyof InputRecord;             // string | number
 *   type OnlyStringKeys = StringKeys<InputRecord>;  // string
 *
 * Equivalent forms:
 * - `Extract<keyof TObject, string>` (shown below)
 * - `keyof TObject & string` (intersection)
 */
export type StringKeys<TObject> = Extract<keyof TObject, string>;

/**
 * Typed `Object.keys` helper (string keys only).
 *
 * Why this exists:
 * - In JavaScript, `Object.keys(obj)` returns the object’s **own enumerable
 *   string keys** at runtime.
 * - In TypeScript, the return type is usually just `string[]`, because TS can’t
 *   generally know which specific keys exist for an arbitrary `TObject` at
 *   runtime.
 *
 * What this helper does:
 * - When you *do* know the runtime object matches its static type (common for
 *   object literals like registries/config maps), this helper narrows the
 *   result to `StringKeys<TObject>[]` so:
 *   - iterating keys stays aligned with the object type, and
 *   - `obj[key]` indexing doesn’t force you into unsafe casts everywhere.
 *
 * Note:
 * - This is a **type-level convenience**, not a runtime type guard.
 *   It does not validate keys.
 */
export function stringKeysOf<TObject extends object>(
  obj: TObject
): Array<StringKeys<TObject>> {
  return Object.keys(obj) as Array<StringKeys<TObject>>;
}

/**
 * The keys of EVERY member of a union.
 *
 * Why this exists:
 *
 * 1) TypeScript modeling:
 *    - `keyof` on a union yields only the keys that ALL variants have in
 *      common.
 *    - That is correct (only shared keys are safe to read on "one or the
 *      other"), but it is not what is wanted when the question is "which keys
 *      occur at all?".
 *
 * 2) Practical motivation:
 *    - Collecting the keys of each variant is the first step whenever a union
 *      of objects is turned into one object (see `MergeBuckets` in
 *      `normalizer/types/types.buckets.ts`).
 *
 * Non-union vs union behavior:
 * - If `Union` is a single object type (non-union), no special distribution is
 *   needed: this evaluates once as `keyof Union`.
 * - If `Union` is a union of variants (`A | B | ...`), distribution is required
 *   so each variant is evaluated independently and the results are re-unioned.
 *
 * Example:
 *   type Variants = { a: 1 } | { b: 2; c: 3 };
 *   type SharedKeys = keyof Variants;        // never
 *   type AllKeys = KeysOfUnion<Variants>;    // 'a' | 'b' | 'c'
 *
 * Distributive conditional (TypeScript pattern):
 * This is the one place that explains the pattern in full. Every other type
 * that starts with `X extends unknown ? ... : never` refers to it.
 *
 * 1) Trigger:
 *    - `Union` appears “naked” on the left side of `extends`
 *      (`Union extends ... ? ... : ...`).
 *    - When `Union` is a union, TypeScript evaluates the conditional once per
 *      union member.
 *
 * 2) Effect:
 *    - For `Union = A | B`, the expression
 *      `Union extends unknown ? keyof Union : never`
 *      becomes:
 *      `keyof A | keyof B`.
 *
 * 3) Why `unknown`:
 *    - `unknown` is used only to make the condition trivially true for all
 *      types, so the conditional serves purely as a distribution mechanism.
 *    - It does not narrow, filter, or otherwise change `Union`.
 *
 * Why the pattern is not extracted further:
 * - TypeScript has no direct way to pass "a type function" as an argument, so
 *   there is no plain `Distribute<Union, F>`.
 * - It can be emulated: an interface with an `input` and an `output` member,
 *   where `output` is written in terms of `this['input']`. That needs one
 *   such interface for every use, and `this` is not allowed inside a nested
 *   object type, so it is more code and more fragile than the one line it
 *   would replace.
 * - So the conditional is written in every type that needs it, and this type
 *   shares one common RESULT of it.
 *
 * Note:
 * - This is a **type-level utility**. It has no runtime counterpart.
 * - `KeysOfUnion<never>` is `never`: there is no variant to read a key from.
 */
export type KeysOfUnion<Union> =
  // Union distribution: evaluated once per union member.
  Union extends unknown
    ? // Read the keys of this one variant.
      keyof Union
    : never;

/**
 * SetFieldTypes<Base, NewTypes>
 * -----------------------------
 * A type with the types of some of its fields exchanged.
 *
 * What it does:
 * 1. A field that `NewTypes` names gets the type it has there. Every other
 *    field keeps its own type.
 * 2. Every field keeps its marks: a field that is optional or readonly in
 *    `Base` is optional or readonly in the result, exchanged or not.
 * 3. A name in `NewTypes` that `Base` has no field for adds nothing.
 * 4. A union is gone through member by member, so each member keeps the
 *    fields that only it has.
 *
 * Type parameters:
 * - `Base`: the type whose fields are exchanged.
 * - `NewTypes`: field name to the new type of that field.
 *
 * Example:
 *   type Base = {
 *     a: string;
 *     readonly b: number;
 *     c?: boolean;
 *   };
 *
 *   // 1 and 2: the named fields get their new type, and keep their marks.
 *   type Changed = SetFieldTypes<Base, { b: string; c: string[] }>;
 *   // => {
 *   //   a: string;
 *   //   readonly b: string; // was number, still readonly
 *   //   c?: string[];       // was boolean, still optional
 *   // }
 *
 *   // 3: a name the type has no field for adds nothing.
 *   type Unchanged = SetFieldTypes<Base, { d: number }>;
 *   // => Base
 *
 *   // 4: a union is gone through member by member.
 *   type Variants = { a: number; b: number } | { a: number; c: number };
 *   type Either = SetFieldTypes<Variants, { a: string }>;
 *   // => { a: string; b: number } | { a: string; c: number }
 *
 * What type-fest has for this job:
 * 1. `Merge<Base, NewTypes>` and `OverrideProperties<Base, NewTypes>` give
 *    every named field a new type of its own. An exchanged field takes the
 *    marks of `NewTypes`, not those of `Base`.
 * 2. `SetFieldType<Base, Keys, NewType>` keeps the marks of `Base`. It
 *    gives all the fields it is told the same new type.
 *
 * Example, with the `Base` from above:
 *   type Merged = Merge<Base, { b: string; c: string[] }>;
 *   // => {
 *   //   a: string;
 *   //   b: string;   // no longer readonly
 *   //   c: string[]; // no longer optional
 *   // }
 *   // `OverrideProperties` gives the same type.
 *
 *   type OneType = SetFieldType<Base, 'b' | 'c', string>;
 *   // => {
 *   //   a: string;
 *   //   readonly b: string; // still readonly
 *   //   c?: string;         // still optional, but not string[]
 *   // }
 *
 * In short:
 *                        a type per field   marks of `Base` kept
 *   Merge                yes                no
 *   OverrideProperties   yes                no
 *   SetFieldType         no                 yes
 *   SetFieldTypes        yes                yes
 */
export type SetFieldTypes<Base, NewTypes> = {
  [Key in keyof Base]: Key extends keyof NewTypes ? NewTypes[Key] : Base[Key];
};

/**
 * Names the kind of a value for an error message.
 *
 * 1. `null` is named `null`. `typeof null` would say `object`.
 * 2. Every other value is named by `typeof`, so an array is an `object`.
 *
 * @param value - The value to name.
 * @returns `null`, or what `typeof value` gives.
 *
 * @example
 * describeValueKind(7);         // => 'number'
 * describeValueKind(null);      // => 'null'
 * describeValueKind(['u1']);    // => 'object'
 */
export const describeValueKind = (value: unknown): string => {
  return value === null ? 'null' : typeof value;
};
