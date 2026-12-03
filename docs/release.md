# Release Process

This document defines the release note conventions used by the repo-local
`/release` workflow and `.github/workflows/release.yml`.

The `/release` workflow is CPAMP specific. It is suitable as a
repo-local Claude command or repo-local Codex skill, but it should not be
installed as a global cross-project skill.

`docs/release-notes/` is reserved for versioned release note files only. Do not
place process documentation or README files inside that directory.

Formal release notes and community-facing release posts are both written for
real users and operators: prioritize clear user outcomes, accurate commands and
boundaries, and natural, plain language rather than internal implementation
jargon.

## Release Branch Flow

`main` is the stable default branch. `dev` is the integration branch. Every
release follows this sequence:

```text
release/<version> -> dev -> main -> v<version> tag -> GitHub Release
```

1. Freeze the intended release scope on `dev`; do not merge unrelated work
   until the tag is created.
2. Create `release/<version>` from `dev`, add the two release-note files and
   the Telegram post, then merge its release PR into `dev` with a merge commit
   (not squash or rebase).
3. Record the resulting `dev` commit from that release PR as the release SHA.
   Before promotion, confirm that `dev` still points to that exact SHA.
4. Before opening the promotion PR, derive its `Related` section from the exact
   range between the previous `main` tip and the frozen release `dev` SHA.
   Inspect first-parent integration merges and resolve each one to its GitHub
   PR using merge-commit and PR metadata. List every distinct PR merged into
   `dev` in that range, including the release PR and feature, fix, docs, or
   chore PRs; exclude branch-synchronization merges and work already present in
   the previous `main` tip. Preserve integration order and stop if any merge
   cannot be mapped to a PR. Write one `Refs #<number>` line per PR, using
   `N/A` only when the range contains no qualifying PRs.
5. Open a same-repository `dev -> main` promotion PR with the full repository
   template and the complete `Related` list. It must pass the normal PR checks
   and the `Verify dev promotion source` gate before merging with a merge
   commit. Squash and rebase merges are rejected by release preflight.
6. Reconfirm that the resulting `main` commit contains the recorded release
   `dev` SHA, then run the release workflow dry-run from that `main` commit.
7. Create the tag from the exact `main` commit that passed the dry-run.

Do not promote `dev` immediately before starting this sequence. The release PR
must first add its three versioned files to `dev`, so a preliminary promotion
would be followed by a second mandatory promotion. The standard flow has one
`dev -> main` PR, after the Release PR is merged.

Do not open a release PR directly to `main`: branch protection permits only
the repository's `dev` branch to promote into `main`.

`main` can contain a prior `dev -> main` merge commit that is not an ancestor
of the current `dev` ref. This is normal. Before a new release, require that
`main` has no non-merge commits absent from `dev`; investigate and stop if it
does. The release scope is still invalid if `dev` advances after the release PR
is merged: refresh the notes and repeat the release preflight rather than
including unreviewed changes in the tag.

## Operator Approval Gates

Normal releases use two explicit gates rather than one confirmation per remote
operation:

1. **Integrate and validate**: approve the exact release branch and files,
   conditional Release PR merge, the single conditional `dev -> main` merge,
   temporary clean-worktree lifecycle, dry-run dispatch, and any disclosed
   scoped fallback. Both merges proceed only while their recorded head/base
   SHAs remain unchanged and all required checks pass.
2. **Tag and publish**: after the dry-run succeeds, approve the exact
   `refs/tags/<tag> -> <main-promotion-sha>` mapping. The tag-triggered run and
   read-only closeout then continue without further confirmation.

The operator keeps an in-session manifest containing the previous `main` SHA,
source `dev` SHA, the exact promotion range and `Related` PR numbers, release
content digests, Release PR head and merge SHAs, promotion SHA, dry-run ID, tag
target, and allowed fallback operations. Any SHA drift, failed check, scope
change, incomplete PR mapping, or new side effect invalidates the current gate
and stops the flow. A dirty developer checkout is recorded and preserved;
remote operations and a detached temporary worktree are used instead of
requiring unrelated local changes to be stashed or cleaned.

## Release Note Files

```text
docs/release-notes/<tag>-<lang>.md
```

- `<tag>` keeps the `v` prefix, for example `v1.0.2` or `v2.0.0-beta.1`.
- `<lang>` is `zh` for the authored Chinese source, `en` for the English mirror
  translation, or `ja` for the Japanese mirror translation.
- For `1.x` releases, the validator requires exact `-zh.md` and `-en.md`
  filenames (plus optional `-ja.md`, which is validated for 3-way reciprocal
  links when present).
- For `v2+` releases, Japanese (`-ja.md`) is a first-class required release
  note alongside `-zh.md` and `-en.md`, making **four** versioned release files
  per tag together with `docs/release-posts/<tag>-telegram.html`.
- Historical `zh-CN` files are not used as a publishing fallback.
- Every language note must link to the other language notes for the same tag
  using exact tag-pinned GitHub blob URLs
  (`https://github.com/cpamp-hq/cpamp/blob/<tag>/docs/release-notes/<tag>-<lang>.md`);
  relative `./` links are rejected. For `v2+`, this forms a strict 3-way
  reciprocal link set (`zh -> en, ja`, `en -> zh, ja`, `ja -> zh, en`).

Examples:

```text
docs/release-notes/v1.0.2-zh.md
docs/release-notes/v1.0.2-en.md

docs/release-notes/v2.0.0-beta.1-zh.md
docs/release-notes/v2.0.0-beta.1-en.md
docs/release-notes/v2.0.0-beta.1-ja.md
```

### Feedback Channels

All `v2+` release notes must include a feedback section following language-scoped
channel rules enforced by `validate-release.mjs`:

- **Non-Chinese notes (`en`, `ja`)**: direct users to GitHub Issues
  (`https://github.com/cpamp-hq/cpamp/issues`) and **must not** include the
  Chinese-only Telegram or QQ group links.
- **Chinese notes (`zh`)**: direct users to GitHub Issues
  (`https://github.com/cpamp-hq/cpamp/issues`), the Telegram group
  (`https://t.me/cpa_mp`), and the QQ group (`https://qm.qq.com/q/p75iBd47Xc`).

### Writing Style (User-Facing, Plain-Language)

Write all release notes (`zh`, `en`, `ja`) and community release posts for real
users and operators rather than code reviewers:

- **Outcome first, natural prose**: Explain what users can now do, what pain
  points are fixed, and what action (if any) is required when upgrading. Use
  clear, natural, idiomatic wording in each language rather than stiff
  literal translations or internal engineering jargon.
- **No internal implementation jargon**: Avoid dumping internal function,
  struct, constant, or component names (for example internal Go symbols,
  unexposed private API routes, parser/algorithm mechanics, cryptographic salt
  or key-derivation internals, database query implementation details, or
  internal error/state codes unless users directly see and act on them).
- **Keep operational facts 100% exact**: Plain language must never blur real
  technical contracts. Preserve exact image repositories and tags, CLI
  commands and flags, environment variable names, version bounds, backup
  requirements, and rollback caveats.
- **Keep structure scannable**: Put upgrade safety and key highlights up front,
  group related fixes into coherent user-facing topics instead of listing raw
  commit logs, and keep copy-paste quick-start / migration commands clean and
  directly runnable.

### Release Metadata Block (`cpamp-update`)

Every new release's Chinese notes file (`docs/release-notes/<tag>-zh.md`) must contain **exactly one** `cpamp-update` HTML comment block containing JSON metadata.

This metadata serves as the reviewed input within the Release PR. PR validation CI validates it, and the release workflow reuses this exact block to generate the immutable `release-info.json` asset. No second metadata source is maintained.

Minimal 1.x schema-1 template:

```html
<!-- cpamp-update
{
  "summary": {
    "zh": "更新说明",
    "en": "Release update"
  },
  "update": {
    "breaking": false,
    "migration_required": false,
    "minimum_direct_upgrade_version": null,
    "upgrade_guide_url": "https://github.com/seakee/CPA-Manager-Plus/releases/tag/v1.2.3"
  },
  "compatibility": {
    "minimum_cpa_version": null
  }
}
-->
```

Minimal v2+ schema-2 template:

```html
<!-- cpamp-update
{
  "summary": {
    "zh": "更新说明",
    "en": "Release update",
    "ja": "リリース概要"
  },
  "update": {
    "breaking": true,
    "migration_required": true,
    "minimum_direct_upgrade_version": null,
    "upgrade_guide_url": "https://cpamp-docs.seakee.dev/next/"
  },
  "compatibility": {
    "minimum_cpa_version": "v8.1.12"
  }
}
-->
```

Field requirements:
- `summary.zh`: Concise summary in Chinese (required non-empty string, max 4096 UTF-8 bytes).
- `summary.en`: Concise summary in English (required non-empty string, max 4096 UTF-8 bytes).
- `summary.ja`: Concise summary in Japanese (required non-empty string, max 4096 UTF-8 bytes for `v2+` releases).
- `update.breaking`: Must be an explicit boolean (`true` or `false`).
- `update.migration_required`: Must be an explicit boolean (`true` or `false`).
- `update.minimum_direct_upgrade_version`: Valid SemVer tag string, or `null` if there is no lower bound for direct upgrades.
- `update.upgrade_guide_url`: Valid HTTPS URL pointing to the upgrade guide within `https://github.com/seakee/CPA-Manager-Plus/` (1.x schema-1) or within `https://github.com/cpamp-hq/cpamp/` or `https://cpamp-docs.seakee.dev/` (v2 schema-2).
- `compatibility.minimum_cpa_version`: Valid SemVer tag string, or `null` if there is no minimum CPA version requirement (new dual-arch v2 Beta releases require `"v8.1.12"`; historical `v2.0.0-beta.1` and `v2.0.0-beta.2` releases recorded `"v8.0.55"`).

For 1.x schema-1, `release-info.json` emits `content.summary.{zh,en}` and `content.notes.{zh,en}` under the retained `https://github.com/seakee/CPA-Manager-Plus/` prefix. For v2 schema-2, `release-info.json` emits `content.summary.{zh,en,ja}` and `content.notes.{zh,en,ja}` under `https://github.com/cpamp-hq/cpamp/`, and publishes distribution metadata only for `seakee/cpamp` and `ghcr.io/cpamp-hq/cpamp`.

## Community Release Post

Each new release must include a reviewed Telegram post:

```text
docs/release-posts/<tag>-telegram.html
```

Example:

```text
docs/release-posts/v1.0.2-telegram.html
```

The repo-local `/release` workflow drafts this file before confirmation and
shows the exact message in the release plan. Commit it in the same release PR
as the Chinese and English release notes. Do not generate or rewrite the post
inside GitHub Actions.

Write the post for users and community members rather than code reviewers:

- use `## <M> 月 <D> 日 v<version>` as the Markdown heading, with `更新内容`,
  `注意事项`, `发布截图`, and `致谢` sections as applicable; end the Markdown
  summary and release closeout with the separate title
  `cpamp [<M>月<D>日：<primary benefit>，<supporting benefit>]`;
- make the standalone title reflect the release's main user value, without
  implementation trivia; it is not part of the date/version heading;
- list every release-relevant, user-visible semantic change in `更新内容`; do
  not impose a fixed item count, but merge implementation commits that result
  in the same user behavior;
- keep each bullet to one concise sentence with the product subject and its
  user-visible result; retain necessary product terms but omit CRUD lists,
  commit/file counts, internal paths, tests, demo fixtures, and pure CI noise;
- include `注意事项` only for upgrade, data, compatibility, configuration, or
  meaningful behavior changes that users need to act on or understand;
- include `发布截图` only when a specific screen or workflow should be shown;
- keep `发布截图` and the standalone community-summary title in the Markdown
  release summary only; Telegram HTML must omit both because the workflow does
  not attach media and the title is not part of the message format;
- include acknowledgements only for external contributors and preserve their
  GitHub profile links;
- keep claims factual and grounded in the formal release notes;
- keep the complete HTML body within 3,500 characters.

Markdown community-summary template:

```markdown
## <M> 月 <D> 日 v<version>

### 更新内容

- <用户可感知的更新>

### 注意事项

- <需要升级、配置或兼容性关注的事项>

### 发布截图

<具体页面或操作路径；没有推荐时省略本节>

### 致谢

- [@contributor](https://github.com/contributor) - <贡献带来的用户价值>

cpamp [<M>月<D>日：<primary benefit>，<supporting benefit>]
```

Omit optional sections that have no content. The Telegram HTML mirrors only
the applicable `更新内容`, `注意事项`, and `致谢` sections; do not append the
standalone Markdown community-summary title.

Telegram posts use a conservative HTML subset supported by the Bot API:

```text
<b> <i> <code> <a href="https://example.com">...</a>
```

Escape other HTML characters. Do not include inline keyboard JSON, bot tokens,
chat IDs, thread IDs, or any other secret in the post file. The release
workflow adds one `View Release` button at send time.

After the GitHub Release job succeeds, `.github/workflows/release.yml` reads the
tag-matched post and sends it through Telegram Bot API `sendMessage`. Configure
these repository secrets:

```text
TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID
TELEGRAM_MESSAGE_THREAD_ID  # optional, for a forum topic
```

Missing configuration or a missing post file skips the notification with an
Actions warning. Telegram delivery failure must not roll back or invalidate an
otherwise successful GitHub Release.

## Release CI Contract

`.github/workflows/release.yml` is intentionally fail-closed. A tag push must
use the strict `v<major>.<minor>.<patch>` format with an optional prerelease
suffix such as `-rc.1`; build metadata, floating tags, and malformed versions
are rejected. Numeric prerelease identifiers must not contain leading zeroes.

The PR workflow automatically validates newly added versioned files under
`docs/release-notes/` and `docs/release-posts/` (including `-zh.md`, `-en.md`,
`-ja.md`, and `-telegram.html`) before they can pass the stable
`Required checks` aggregate. All required files for each new release tag must
exist and satisfy the same content rules used by release preflight.

The preflight validates all of the following before building or publishing:

- For `1.x`, `docs/release-notes/<tag>-zh.md`, `docs/release-notes/<tag>-en.md`,
  and `docs/release-posts/<tag>-telegram.html` exist and are non-empty (plus
  optional `docs/release-notes/<tag>-ja.md` when present); for `v2+`, all four
  versioned files (`-zh.md`, `-en.md`, `-ja.md`, and `-telegram.html`) exist
  and are non-empty;
- `docs/release-notes/<tag>-zh.md` contains exactly one valid `cpamp-update`
  metadata JSON comment matching the update-contract specification (including
  `summary.zh`, `summary.en`, and for `v2+` `summary.ja`);
- the release notes contain reciprocal tag-pinned GitHub blob links (`zh <-> en`
  for `1.x` without `-ja.md`; full 3-way `zh <-> en <-> ja` for `v2+` and
  whenever `-ja.md` is present) with no relative `./` links;
- for `v2+`, feedback channels satisfy the language-scoped rules (`zh` includes
  GitHub Issues, Telegram group `https://t.me/cpa_mp`, and QQ group
  `https://qm.qq.com/q/p75iBd47Xc`; `en` and `ja` include GitHub Issues
  `https://github.com/cpamp-hq/cpamp/issues` and exclude the Telegram/QQ group
  links);
- for `1.x`, the candidate SHA is the current `main` tip, `main` is a
  two-parent `dev -> main` promotion merge, `dev` is the two-parent release-PR
  merge, the final `main` tree exactly matches the promoted `dev` tree, and the
  release merge introduces exactly the three required versioned release files
  (plus optional `docs/release-notes/<tag>-ja.md` when included) and no
  unrelated changes.

There is no commit-log or previous-tag fallback. A missing note or post stops
the workflow before any asset or container publishing. Run the validator
locally with:

```bash
npm run release:validate -- --tag v1.2.3 --content-only
```

For a complete 1.x topology check, provide the candidate SHA and fetched protected
refs. The workflow's `workflow_dispatch` path defaults `dry_run` to `true` and
retains the same 1.x validation and six-platform packaging on `main`. Real
releases remain main-only. The sole branch exception is a v2 Beta dry-run on
`main` or `v2`, described below; GitHub Release and Telegram delivery are skipped
for every dry-run.

### v2 Beta rehearsal and live Beta publication

`v2.x.y-beta.N` supports both dry-run rehearsal and live Beta tag publication;
`v2.x.y` Stable and `v2.x.y-rc.N` remain fail-closed until explicitly unlocked.

- **Dry-run rehearsal**: dispatch `release.yml` with `version: v2.0.0-beta.1` and
  `dry_run: true` from `v2` or `main`. `workflow_dispatch` with `dry_run: false`
  for any major-2 version stops in `preflight`. Rehearsal performs no registry
  push, GitHub Release mutation, remote index write, or Telegram delivery.
- **Live v2 Beta publication**: pushing `refs/tags/v2.x.y-beta.N` pointing to
  `origin/v2` HEAD runs the full publish pipeline (on a rerun `RUN_ATTEMPT > 1`,
  `--allow-v2-ancestor` permits the tag commit to be an ancestor of `origin/v2`
  so normal branch movement does not break recovery).

The content-only validation command is explicitly gated:

```bash
node bin/release/validate-release.mjs --tag v2.0.0-beta.1 --mode notes --allow-v2-beta
```

`--mode full` requires the candidate SHA to equal `--v2-ref` (`origin/v2` on
first attempt, or ancestor of `origin/v2` when `--allow-v2-ancestor` is passed
on reruns/recovery) and requires all four versioned content files (`-zh.md`,
`-en.md`, `-ja.md`, and `-telegram.html`) in that commit, with 3-way reciprocal
tag-pinned GitHub blob links, `summary.{zh,en,ja}` in `cpamp-update`, and the
v2 feedback-channel rules. It does not require a 1.x `dev`/`main` promotion
merge or 1.x `package.json` version bump. The Telegram source remains
`<tag>-telegram.html`.

The acyclic v2 Beta job flow is:
`preflight -> build_release_assets -> inspect_github_release -> build_and_push_docker -> package_release_assets -> publish_github_release -> publish_update_index -> reconcile_v2_beta_aliases -> notify_telegram`,
with `update_dockerhub_overview` running as a non-blocking leaf job after
`build_and_push_docker` so Docker Hub overview API permissions cannot strand a
published release.

`PACKAGE_MODE=v2` builds both `linux/amd64` and `linux/arm64` (`V2_NATIVE_ARCHES="amd64 arm64"`) with deterministic `BUILD_DATE`
bound to the commit timestamp and stages `share/cpamp/release/public-api-transport-contract.json`
in the Native archive so `package-cpamp-slot.mjs` builds the signed control-plane
slot directly from the extracted Native package. Live publication requires
`CPAMP_SLOT_SIGNING_PRIVATE_KEY` with no ephemeral fallback; dry-run rehearsal
may generate an ephemeral key only when `--dry-run` is explicitly passed on the
CLI (inherited `DRY_RUN=true` env alone never authorizes ephemeral keys).

`build-embedded-candidate.sh`, `render-embedded-compose.mjs`, and
`verify-embedded-candidate.py` receive `--version "${VERSION_TAG}"` (for example
`2.0.0-beta.1`) so Go `buildinfo.Version`, OCI `org.opencontainers.image.version`
labels, provenance, and `embedded-release-pairing.json` carry the real release
version. Live v2 Beta publication requires both GHCR and Docker Hub credentials:

1. `build_and_push_docker` publishes only the six immutable exact-version tags
   (`ghcr.io/cpamp-hq/cpamp`, `docker.io/seakee/cpamp`, and transitional
   `docker.io/seakee/cpa-manager-plus` × `{VERSION_TAG, VERSION_TAG-full}`) via
   `bin/release/publish-v2-oci-tags.sh` (`skopeo copy --all --preserve-digests`),
   after preflighting that no existing exact-version tag holds a conflicting
   digest and snapshotting `docker.io/seakee/cpa-manager-plus:latest` before and
   after writes. On a rerun where the GitHub Release is already published,
   `build_and_push_docker` skips rebuilding/pushing and reuses the verified
   published `embedded-release-pairing.json` and `docker-compose.v2-embedded.yml`.
2. `package_release_assets` flattens the v2 bundle into `dist/release/` and
   emits flat-basename `checksums.txt` for all nine published assets:
   - `cpamp-native-v2_<tag>_linux_amd64.tar.gz`;
   - `cpamp-native-v2_<tag>_linux_arm64.tar.gz`;
   - `cpamp-slot_<tag>_linux_amd64.tar.gz`;
   - `cpamp-slot_<tag>_linux_arm64.tar.gz`;
   - `management.html`;
   - `docker-compose.v2-embedded.yml`;
   - `embedded-release-pairing.json`;
   - schema-version-2 `release-info.json` (emitting `content.summary.{zh,en,ja}`
     and `content.notes.{zh,en,ja}`);
   - `checksums.txt` (the other eight assets by basename, no self-checksum).
3. `publish_github_release` publishes the verified draft as a non-Latest
   GitHub Prerelease (`prerelease: true`, `make_latest: "false"`).
4. `publish_update_index` calls `update-index-publish.yml` with
   `allow_v2_beta: true`, verifying primary versioned image references and
   writing only `release-catalog.json` and `update-index-v2.json` on the
   `update-channel` branch while leaving 1.x `update-index.json` and
   `stable-version.txt` untouched.
5. `reconcile_v2_beta_aliases` reads `update-index-v2.json` from
   `update-channel`, confirms `channels.beta.version == RELEASE_TAG` (so an
   older rerun can never move floating aliases backward), copies the verified
   immutable digests to the six floating `beta` / `beta-full` tags across GHCR,
   `seakee/cpamp`, and `seakee/cpa-manager-plus`, and verifies
   `seakee/cpa-manager-plus:latest` remains unchanged.

In dry-run mode, `verify-published-release.mjs --mode assets --dry-run --allow-v2-beta --result-path ...`
writes the local verification report, `publish-update-index.mjs --dry-run --allow-v2-beta-dry-run`
rehearses `update-index-v2.json` into `versions.json`, and the workflow verifies
both evidence files are non-empty before uploading `v2-release-dry-run-<tag>`.

Release jobs share a non-canceling `release-publish` concurrency group, so two
tags cannot publish concurrently. `release-telegram-recovery.yml` supports
recovering Telegram notifications for both 1.x tags (dispatched from `main`,
verifying the 3 required immutable 1.x files plus optional `-ja.md` when
present) and published v2 Beta tags (dispatched from `v2`, verifying all 4
immutable v2 files including `-ja.md`).
Telegram delivery is deliberately non-blocking after the GitHub Release is
created. The job summary records `sent`, `skipped-config`,
`skipped-missing-post`, `skipped-invalid-thread`, or `failed-delivery` without
exposing secret values. A failed notification never rolls back a successful
release. Automatic Telegram delivery runs only during workflow attempt 1, so a
full workflow rerun cannot resend an already delivered post. The Bot API
`sendMessage` request itself is attempted once because it is non-idempotent; an
ambiguous network failure is handled as a possible delivery and requires the
explicit recovery workflow rather than an automatic HTTP retry.

Recovery rules:

1. If pre-tag dry-run fails, fix the source or release files, repeat the Release
   PR/promotion as needed, and rerun the dry-run before creating a tag.
2. Never rerun a completed successful tagged run. If a tagged run fails because
   the immutable source is invalid, fix it under a new version and create a new
   tag; never move the failed tag. For a transient asset or Docker failure,
   first identify which registries or Release stages already changed state,
   then obtain explicit recovery approval before rerunning the same tag. A rerun
   may fill only missing Release assets whose already-published siblings still
   match the checked payload exactly and whose Release remains mutable. An
   incomplete immutable Release requires a new version or separately approved
   administrative recovery. Publishing across registries is deterministic but
   not transactional.
3. If GitHub Release succeeds and Telegram fails, repair the secret/post,
   verify whether a message may already have been delivered, and explicitly
   dispatch `Recover Telegram Release Notification` with its resend confirmation.
   Dispatch it from `main`. The recovery job validates the historical tag and
   complete published Release, extracts the post from the tag, and sends it with
   the current protected `main` helper. Do not recover Telegram by rerunning the
   complete release workflow.

For Actions monitoring, use the run-level state as the canonical decision
surface. Require `status=completed`, a terminal conclusion, and the same
`run_attempt` on a second observation after a 30-60 second stabilization
interval. Job-level state may provide detail but must not override a completed
successful run.

Before enabling production releases, repository administrators must enforce
the remote controls that local files cannot provide: protected `dev` and
`main` branches, a tag ruleset that permits only the release automation to
create `v*` tags, and immutable GitHub Releases/tags. Never delete, retarget,
or overwrite a published release tag as a recovery step.

## Writing Template

Chinese is the authored source. Other languages should preserve the same
structure, links, and statistics. Language switch links must be tag-pinned
GitHub blob URLs under `docs/release-notes/` because GitHub Releases render the
curated note body outside that directory.

```markdown
# CPAMP <version>

> <n> commits · <files> files changed · +<added> / -<deleted>

> [English ->](https://github.com/cpamp-hq/cpamp/blob/<version>/docs/release-notes/<version>-en.md) · [日本語 ->](https://github.com/cpamp-hq/cpamp/blob/<version>/docs/release-notes/<version>-ja.md)

## Overview

<One short paragraph describing the release theme and context.>

## Highlights

### Features

- <User-facing capability description> (`<scope>`)

### Fixes

- <What was fixed and the affected scope>

<Keep only non-empty groups as needed: Performance / Refactor / Docs / Chore / CI / Build. Drop merge commits and noise.>

## Upgrade Notes

<Breaking changes, migration steps, or risk notes. Use "None" if not applicable.>

## Acknowledgements

<List external contributors only. Omit the section when there are none.>

- @<contributor> - <one sentence summarizing the contribution>

## Feedback

<!-- zh: include GitHub Issues (https://github.com/cpamp-hq/cpamp/issues), Telegram (https://t.me/cpa_mp), and QQ (https://qm.qq.com/q/p75iBd47Xc). en/ja: include GitHub Issues only; omit Telegram and QQ links. -->

---

**Full Changelog**: https://github.com/cpamp-hq/cpamp/compare/<previous tag>...<version>
```

## Commit Type Groups

| Type     | Group       |
| -------- | ----------- |
| feat     | Features    |
| fix      | Fixes       |
| perf     | Performance |
| refactor | Refactor    |
| docs     | Docs        |
| chore    | Chore       |
| ci       | CI          |
| build    | Build       |

## v2 image licenses and component provenance

All three v2 Dockerfiles require explicit `VERSION` and `SOURCE_COMMIT` build
arguments. Every stage that performs network or build work — including the
`cpa-v8-download` stage, the base-image stages and the
evidence stages — validates both before its first `apk add`, `apt-get`,
`wget`, `npm ci`/`npm run build`, or `go mod download`/`go build`:
`VERSION` must be 1-128 characters starting alphanumeric and limited
to `[A-Za-z0-9._+-]`, must not be `unknown` (case-insensitive), and
`SOURCE_COMMIT` must be an exact lowercase 40-hex commit. Empty, `unknown`, and
malformed values therefore stop the build in the earliest guard instead of at
the evidence stage. For example, from a clean, reviewed source tree:

```sh
docker buildx build --platform linux/amd64 \
  --build-arg VERSION=2.0.0-beta.1 \
  --build-arg SOURCE_COMMIT="$(git rev-parse HEAD)" \
  -f Dockerfile.ingress .
```

The same arguments are required for `Dockerfile.manager-server` and every final
target of `Dockerfile.runtime`. The Compose profiles forward `VERSION` (default
`dev`) and `SOURCE_COMMIT` (no default, so Compose builds fail closed); export
`SOURCE_COMMIT="$(git rev-parse HEAD)"` before `docker compose build`,
`docker compose -f docker-compose.manager.yml up --build`, or the
`docker-compose.fresh-auth-proof.yml` proof profile. `build-embedded-candidate.sh`
forwards both to every image, not just Manager.

Each final image sets the OCI version, revision,
and source labels and includes `/usr/local/share/cpamp/provenance.json` (schema
version 1). That JSON identifies the image role, platform, product version,
repository, source commit, and SHA256 of each packaged component: Manager and
the Full Web file-set manifest; Ingress; or Supervisor and the independently
versioned CPA executable/artifact. CPA provenance links its upstream release;
it does not misattribute CPA to CPAMP's source commit.

`collect-third-party-licenses.py` performs deterministic, offline collection
after the normal locked dependency installation. Original Go module licenses,
nested NOTICE/copyright files, Go standard-library/vendor notices, and the Web
production dependency closure (including installed peers and optional packages)
are copied unchanged into `/usr/local/share/licenses/<component>/`. Docs and
Web development-only dependencies are not shipped in this collection. Module
replacements, unavailable declared modules, missing required npm dependencies,
locked-version mismatches, and missing originals fail the build. Registry
integrity is recorded when present in the lock; absent integrity is recorded as
absent, never invented or described as independently verified artifact integrity.

Five npm distributions omit original license files. Their exact upstream texts
are vendored under `bin/release/third-party-license-sources/`, with immutable
source URLs, SHA256, package version and available integrity in `manifest.json`.
The two UIW notices match the registry's exact gitHead. For
`html-parse-stringify@3.0.1`, upstream added the original LICENSE in the immediate
child of its registry gitHead (license-only change, upstream issue #61). Both
revisions and this distinction are recorded; no release-era notice is fabricated.
`https-proxy-agent@5.0.1` and `agent-base@6.0.2` (the proxy support `axios@1.20.0`
adds to the Web dependency closure) publish no license file at all: their
registry gitHead trees carry only an MIT declaration and the grant text inside
the shipped README. Their pins are the first LICENSE files upstream committed for
those packages (license-only commit `5923589`, upstream #251) in the upstream
monorepo, recorded together with the release-era `packageSourceCommit`.
Changing these package versions requires collecting and reviewing new originals,
not copying a generic MIT template.

The base-image component records **every package installed in the final base**,
before installing audit-only tools in a separate stage. Debian records preserve
the original packaged copyright files and fail the build when one is missing.
Go modules and the standard library, the Web dependency closure, and Debian base
packages therefore enforce full original-text coverage fail-closed.

Alpine base packages (`alpine:3.21` in Manager and Ingress) are an explicit,
approved Scope 2 boundary rather than a claim of complete upstream license
texts. Each package records its exact installed version and the APK `L:` SPDX
license expression, and states which evidence it actually has:

- `installed-apk-database-metadata-only`: the APK database carries an SPDX
  expression and the base image ships no packaged original text.
- `installed-apk-database-and-packaged-notices`: the base image also ships
  original files under `/usr/share/licenses/<package>/`; every copied file is
  hashed and verified on disk.

The Alpine component inventory and the aggregate inventory/provenance record the
policy `apk-license-metadata-and-available-packaged-notices`
(`available-packaged-notices-only`) with counts of metadata-only and
original-notice packages. The verifier binds the base-image `ecosystem` to the
image role (Manager and Ingress are Alpine, Runtime is Debian), so a runtime
image cannot be relabelled as Alpine metadata, and every Alpine notice path must
live under its own package's `packaged-notices/<package>/` directory. A record
that claims packaged notices without any, points at another package's notice, or
lacks an SPDX expression fails validation. Audit Python and its dependencies
never enter the final image or its base-package inventory. Every image retains
CPAMP's original MIT license at
`/usr/local/share/licenses/cpamp/LICENSE`; every runtime target also retains the
archive's original CPA license at
`/usr/local/share/licenses/cli-proxy-api/LICENSE`.

Each component has a nonempty `inventory.json` with dependency identities and
SHA256 of copied originals. The aggregate
`/usr/local/share/cpamp/release/third-party-inventory.txt` is JSON despite its
historical filename: `VERIFIED_LICENSE_COLLECTION` means collection, identity,
source-input and copied-byte checks passed, **not legal approval**. It asserts
full original-text coverage for Go modules and the standard library, the Web
dependency closure, and Debian base packages; for Alpine base packages it
asserts only the APK SPDX metadata plus available packaged originals boundary
described above, with the metadata-only and original-notice counts recorded in
`licenseCoverage`. Its hash is bound into provenance. The checked-in file of the
same name is the deterministic source-manifest ledger, embedded separately as
`source-dependency-inventory.json`;
it is not a pre-generated claim about mutable base-image packages. Regenerate it
when the Go/Web manifests or lock change:

```sh
python3 bin/release/collect-third-party-licenses.py source-inventory --root . \
  --output bin/release/embedded-third-party-inventory.txt
```

`verify-embedded-candidate.py` reads final OCI filesystem bytes without running
entrypoints, verifies all inventoried notice hashes and declared module coverage,
compares the source ledger with the checked source, and checks provenance against
labels, packaged binary/Web-manifest hashes and the pinned CPA artifact. Existing
`go version -m` binary/module and Manager linker-stamp checks remain enforced.
Unsigned component source claims do not replace protected-producer attestations,
independent legal acceptance, or release/readiness authorization.

Focused offline tests (also wired into `npm run test:repo`):

```sh
python3 -m unittest discover -s tests -p image_evidence_test.py
python3 -m unittest discover -s tests -p embedded_candidate_contract_test.py
python3 bin/ci/test-check-v2-private-candidate.py
```

