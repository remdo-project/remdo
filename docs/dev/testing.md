# Testing

RemDo's contributor testing policy defines the evidence that makes a change
reviewable. The [test harness](../specs/testing/test-harness.md) separately owns
test-runtime lifecycle, isolation, and diagnostics.

## Coverage

Each test must fail for a credible regression in one behavior relied on by a
user or component. A test may assert several observable effects of that
behavior. It exercises the responsible logic or integration boundary with an
expectation independent of the implementation under test. Do not write
change-detector tests, which restate what the code declares or how it is built,
or tests that duplicate existing coverage. Pin a value only as a deliberate
choice whose reason is stated beside it.

A reader can identify the behavior, the inputs that matter, and the expected
result without following the implementation under test or helpers or
replacements that hide those facts.

A test produces the same result on every run for the same code and fixture,
independently of other tests and of wall-clock time.

Review covers each changed behavior with an automated test meeting this policy
or an [empirical check](#empirical-checks) classified by the
behavior's current owner. This is behavior coverage, not a line-coverage target.

## Dependencies

Use a real dependency of the code under test when it is fast and deterministic.
When it is not, use a simpler implementation that preserves that dependency's
contract. Supply a canned response only as a precondition of the behavior under
test. Assert resulting state. Assert that a dependency was called only when
that call is the behavior under test.

## Automated test selection

Use the narrowest [automated test level](../specs/testing/test-harness.md) that
still exercises the behavior at the boundary where it occurs. When a unit test
is a poor fit, use an integration or end-to-end test rather than an over-complex
unit test, a unit test a reader can understand only by replaying replacements,
or a manual check. Manual and live checks are development aids, not
substitutes for automated coverage.

## Verification lifecycle

CI runs every repository test group and static check in parallel and must pass
before integration, so local verification is feedback whose cost is the
developer's wait. The security audit, performance benchmarks, and PostgreSQL
runs of collaboration and E2E tests stay outside CI and are not integration
gates. Run what gives justified confidence that the change works, cheapest first.

**Dependency selection**, through the changed variants in [Running Tests](../guides/testing.md#run-verification), finds the
tests whose imports reach the changed files; changes to `package.json`, Vite or
Vitest configuration and its imports, or test setup files select broadly, up to
every test. It cannot see tests coupled
through routes, paths, subprocesses, a browser, or dependency versions; select
those from known relationships. Run a complete group locally only when you
expect CI to fail on it or a failure would be much easier to diagnose locally.
Rerun a passing check only after a change it exercises.

Before each commit, run the checks that cover what the commit changes.

**Handoff verification** runs once before handing a change to the developer,
covering its complete final state, including corrections, and reports what ran
and what is left to CI. It always includes the complete `pnpm run lint`, whatever
files changed: configuration and documentation are linted too, and its cache
keeps repeat runs fast.

A passing result, including CI's result when it tested the same tree, counts as
evidence while later edits or relevant environment changes cannot affect the behavior,
dependencies, or runtime it exercised. Reuse valid evidence and identify its
original result; rerun failed or invalidated checks, including when their
validity is uncertain.

When a test outside the change fails, rerun it alone once. If it passes, report
it as a suspected flake with both results; a passing rerun does not establish a
flake. If it fails again, compare it once against the base commit before
reporting it as pre-existing. Repeating complete groups substitutes for neither
step.

## Empirical checks

Use an empirical check only when authoritative dependency contracts and
repository-owned automated tests cannot establish implementation conformance
with a meaningful machine-checkable result, a reliable signal, and acceptable
cost at a defined lifecycle point.

An empirical check has no committed executable, scenario, or evidence artifact.
When behavior becomes suitable for automated coverage, that coverage replaces
its empirical classification.

The behavior's current owner appends **Empirical.** to each clause it classifies
for empirical checking. The marker identifies the behavior requiring
confirmation, not a check procedure or evidence artifact. Keep a brief rationale
beside it when the behavior is not derivable from its dependency contracts, so
that a later reader does not retire the check by reasoning from those contracts
alone.

## Fixture assumptions

Tests may rely on their declared fixture shape. Do not add guards or assertions
that only revalidate that setup; use a non-null assertion when TypeScript cannot
infer that a fixture value exists.

Editor fixtures are [test documents](../specs/testing/test-documents.md) and
declare only the note IDs tests rely on. A test sets up any state test
documents don't hold, such as a deliberately invalid editor schema.

Account workflows reuse the [account fixture](../../tests/_support/account-fixture.ts), with ordinary owner and recipient
accounts, notebooks holding known fixtures, and preset sharing. Each test gets
an isolated copy and explicitly chooses which user signs in and which notebook
opens. Use the shared notebook for read examples and the private notebook when
exercising sharing. Add a role or notebook to the fixture only when a concrete
scenario needs it; a scenario whose assertions the preset data would disturb
creates its own account.

## References

- [Software Engineering at Google: Unit Testing](https://abseil.io/resources/swe-book/html/ch12.html)
  — behavior through public APIs, independent outcomes, and resilience to
  behavior-preserving implementation changes.
- [Google Testing on the Toilet: Change-Detector Tests Considered Harmful](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)
  — tests that mirror the implementation change with every code change rather
  than with behavior.
- [Kent Beck: Test Desiderata](https://medium.com/@kentbeck_7670/test-desiderata-94150638a4b3)
  — tests sensitive to behavior and insensitive to structure.
- [Software Engineering at Google: Test Doubles](https://abseil.io/resources/swe-book/html/ch13.html)
  — real dependencies and contract-preserving fakes over stubs; state over
  interaction.
- [Pact: Writing consumer tests](https://docs.pact.io/consumer)
  — guarantees selected by actual consumer reliance and consumer-breaking risk.
- [Google Research: Practical Mutation Testing at Scale](https://research.google/pubs/practical-mutation-testing-at-scale-a-view-from-google/)
  — test efficacy measured by detecting credible seeded faults rather than code
  execution alone.
