/**
 * Generic table-driven test row.
 *
 * @template TInput Input payload used to execute the scenario.
 * @template TExpected Expected outcome asserted by the scenario.
 */
export type TestScenario<TInput = unknown, TExpected = unknown> = {
  /**
   * Short unique identifier shown in test output.
   */
  id: string;

  /**
   * Human-readable explanation of the behavior under test.
   */
  description: string;

  /**
   * Structured scenario input used by the test runner.
   */
  input: TInput;

  /**
   * Expected output asserted after scenario execution.
   */
  expected: TExpected;
};
