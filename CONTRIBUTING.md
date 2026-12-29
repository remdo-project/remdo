# Contributing to RemDo

RemDo's contribution contract gives contributors and reviewers the same
baseline for judging a change's intent, supported runtimes and run modes,
compatibility, and follow-up.

Durable documentation has its own contract in [Documentation](docs/documentation.md).
Testing follows the [contributor testing policy](docs/dev/testing.md).
User-facing message wording follows the [message policy](docs/dev/ui-messages.md).

## Git Workflow

The [integration branch](#integration-branch) is the baseline that review,
merge, and pull-request tooling targets for committed changes.

`deploy-test` is a mutable deployment pointer for the hosted test sandbox.
Do not develop, merge, or base review work on it. `pnpm hosted:deploy-test`
moves it to the committed `HEAD` selected for deployment.

Topic branches use `<type>/<short-kebab-case-description>`. The prefix
identifies the branch's primary outcome:

- `feat/` introduces a capability.
- `fix/` corrects a defect.
- `refactor/` restructures implementation while preserving [accepted behavior](docs/documentation.md#target-behavior).
- `perf/` improves performance.
- `chore/` handles repository maintenance, including dependencies, automation,
  and tooling.
- `docs/` changes documentation without changing implementation.

Commit subjects use `<type>: <summary>` or `<type>(<scope>): <summary>`. The type
describes that commit's change, the optional scope names the affected area, and
the summary states the concrete result. A commit's type may differ from the
branch prefix because the prefix describes the branch's combined outcome.

### Integration branch

The integration branch is `git config integration.branch`, an `origin`
remote-tracking ref such as `origin/feat/x`, or `origin/main` when that is
unset or already contains it.
Tooling targets a configured one only from branches made from it and refuses
elsewhere.
List a configured integration branch in
[`ci.yml`](.github/workflows/ci.yml) too.

## Runtime Baseline

RemDo's supported runtimes are declared by their executable owners:

- **Node.js:** the major/minor series selected by [`package.json`](package.json) `devEngines.runtime.version`.
- **Browsers:** [`package.json`](package.json) `browserslist.production`.
- **Python:** [`pyproject.toml`](pyproject.toml) `requires-python`; [`.python-version`](.python-version) selects the
  development interpreter.

Node.js upgrades select an LTS release with an available matching container image.
Runtime and tooling updates keep their development, CI, and container
declarations consistent.

Code uses runtime APIs available throughout its declared range directly.
Compatibility code addresses differences within a supported range; it does not
extend support beyond the declared runtimes.

## Run-Mode Impact

[Run Modes](docs/run-modes.md) owns RemDo's supported run modes. A change to a shared runtime
boundary considers every applicable mode and verifies each materially distinct
outcome it changes.

## Backward Compatibility (Pre-1.0)

Backward compatibility is outside the default target unless a task or
specification defines it. The default excludes preservation of legacy
persisted-data formats, IDs, routes, and internal schemas, along with migration
paths and compatibility shims. Review feedback treats backward compatibility as
required only when the task or specification does.

## Code Comments

Any standalone `TODO` or `FIXME` label in a code comment is tracked. `FIXME`
records a defect in the current state; `TODO` records other code-local work
worth tracking, such as a workaround, deferred fix, or known gap. Both follow
the repository-wide [tracked follow-up convention](docs/todo.md).

A tracked comment contains its rationale and, when available, the one-line probe
that proves it obsolete, such as deleting the shim, flipping the flag, or
running the relevant suite. The code-local marker is the sole tracking record;
the same work does not also appear in [`docs/todo.md`](docs/todo.md) or another
documentation list. Its proximity to the code exposes it when the workaround is
removed.

## Dependency Updates

Dependency upkeep is a short, occasional chore. An open bot pull request or
alert on GitHub means updates are waiting; nothing else needs watching. One
[`remdo-review-deps`](.claude/skills/remdo-review-deps/SKILL.md) run reviews
the bot pull requests, which the developer merges, and prepares pull requests
only for what the bots cannot do. Own as little as possible; rely on Renovate,
Dependabot, and package-manager defaults.

[Mend-hosted Renovate](https://docs.renovatebot.com/mend-hosted/overview/) with [renovate.json5](renovate.json5) raises version updates,
with minors and patches in one weekly pull request, and transitive versions and
updates inside open Python ranges in a monthly lock file refresh.
[Dependabot alerts](https://docs.github.com/en/code-security/concepts/supply-chain-security/about-dependabot-alerts) with
[security updates](https://docs.github.com/en/code-security/dependabot/dependabot-security-updates/about-dependabot-security-updates)
raise security fixes.

Dependency changes preserve workspace catalogs, applicable trust and
build-approval policy, package-manager integrity, and locked runtime and project
dependencies.

Updates land only after review; majors also need the developer's approval. An
update that needs code lands in its own pull request, and Renovate then drops it
from its own; one left open waits on a newer version still in the hold and needs
no action. Changes never go on bot branches, which their bots stop updating
or rebase away.

Each resolved npm and PyPI version is at least one day old; a younger security
fix lands with a release-age exclusion for its exact version, removed once that
version is a day old. Renovate holds the npm and PyPI updates it proposes for
three days, except in the lock file refresh.

Holds and dependency-specific workarounds follow the
[tracked-comment policy](#code-comments). A hold disables its update with a
[renovate.json5](renovate.json5) rule rather than by closing its pull request,
which can make Renovate ignore that version, or the whole major. The lock file
refresh ignores these rules, so a hold also keeps the declared range, or an
override for a transitive version, from admitting the held version. Remove a
hold only when an update proves it obsolete.

### Dependency patches

The [dependency-patch registry](pnpm-workspace.yaml) inventories exact-version
patches for upstream runtime defects, each with its rationale and a focused
regression that fails without it. Renovate cannot regenerate a patch, so a
Renovate rule gives each patched dependency its own bot pull request, and its
update lands as a code change that retains or regenerates the patch, or removes
it once its regression passes without it. New dependency patches require
developer approval.

## UI Libraries

Overlay and APG widgets use React Aria Components. Mantine remains the
painted form and layout library. Do not implement those widgets with a
Mantine stand-in to match surrounding chrome. Semantic HTML is the
fallback when a React Aria component's contract does not match the
product.
