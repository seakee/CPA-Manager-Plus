# Fresh production consumer record

`consumer.json` is the sole build-bound Fresh qualification authority. It is
needed because the original immutable AQ manifests describe evidence and
fixture profiles, not independently accepted Fresh production consumers. The
record references those original hashes/runner HEADs; it does not replace their
reports, create a second AQ ledger, or grant whole-profile/Beta qualification.

**All four consumers are accepted only for the exact scope and implementation pinned below.**
The accepted scope is bounded to the four Phase4-03 consumer paths.
Original r4 Stage capability remains `limited`; dedicated CI resource and
Legacy transition chains provide the separate live-process proof.
The single build-bound `consumer.json` controls authorization. No fixture, CI
job, request, environment variable or Runtime observation can change it in a
running Manager.

The current [dual-architecture CPA v8.1.12 scoped acceptance](evidence/16aca29a2613d479db10d8bab5cf97fa6fadb999203ea65ad2ae1c1d678e496b.md)
binds the actual source and destination executions to official CPA `v8.1.12`
across both `linux/amd64` and `linux/arm64` under `consumer.json`
`schemaVersion: 2`. The loader validates both platform sets completely on every
call before selecting `"linux/" + runtime.GOARCH`, so drift or corruption on
either architecture fails closed everywhere.

Both real-process Go producers passed from immutable implementation
`5a4a780863268f8ecc3c7266675845a2b7fb71be`
(tree `614139dcb0bc3d8c0740de9f89d675ccb5f2f798`, `git archive` SHA-256
`86dfa4897dea3e8471f329b1c9876e5482a15dccf6abf955f2892128624d59f3`): `linux/amd64`
inside an isolated `--network none` Linux container and `linux/arm64` natively
on an ARM64 Linux host under `unshare --net`. All six AQ profile runs
(`CPA8-MGMT-MIN-r1`, `CPA8-EXTERNAL-SAFETY-r1`, `CPA8-STAGE-r1` across both
architectures) passed all consumer-selected cases inside hardened `--network none`
`--read-only` `--cap-drop ALL` `--user 10001` containers built from immutable
`git archive aa7de6f63970512bf6bece56f2744f16f6e98965` (tree
`e4bf9ad4c9c14ca9464aa953c054e32897d9f6d9`, `git archive` SHA-256
`50e1fcc23225172358199f81c07c1e9b57b7c441800ee497a04e783cf3638973`), whose six
`bin/ci/` AQ tools remain byte-identical at `5a4a780863268f8ecc3c7266675845a2b7fb71be`.

Each private source profile carried 133 Client Keys. Both source and destination
were actual pinned CPA `v8.1.12` processes on their respective architectures; no
pre-v8 executable was mounted or run. Readback, effective client authentication,
destination identity, Supervisor restart and preserved source state were
verified. `gatewayPending` remains true. The private `legacy_managed` class
denotes a constrained legacy-layout v0 safe read on CPA `v8.1.12`, not a
supported pre-v8 runtime or public Fresh admission.

The current consumer implementation SHA-256 is
`8b86b33537163681ae5b4b2ad85dfb7190e553cf3ac66f7a0b41f90730e56227`.
The independently audited 11-file Runtime execution-chain pin remains
`d4d63b6042e210c76e5bbf918be0a51f30ee4713118e7eeaebd1de2ea40d4d46`.

| Platform | Chain | Report SHA-256 | Executed source |
| --- | --- | --- | --- |
| `linux/amd64` | network resources | `1be777cb151bf3f7a2eba7a0a406489866453bb411786e606dd9fbd75d54d9a6` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |
| `linux/amd64` | legacy-layout v8 resources | `7cdae03775bfdaaec0b3a883235efd53470e88d1ddb6e2ee0fad454d6dc57fe4` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |
| `linux/amd64` | legacy-managed v8 transition | `9daecad3b2fae41d94042241b13e34111c5ea4411818794734d3db0527e7733b` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |
| `linux/arm64` | network resources | `46cd423c6cf94894222ed155ca2ddda3842f11efa8f064cf27f01eb2451ad1a2` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |
| `linux/arm64` | legacy-layout v8 resources | `cd1f68181c47889b13feb2cc64cb8c2d7535d4414cae00c9bf4e671b3cbaec51` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |
| `linux/arm64` | legacy-managed v8 transition | `92970546b8d8bc77b52e3e4e5ffbf3e0a5813f162d68603c30475a3a13672e41` | `5a4a780863268f8ecc3c7266675845a2b7fb71be` |

Fifty distinct content-addressed raw producer outputs (`24` AQ + `26` Go; zero
shared cross-architecture digests) were byte-verified and imported unchanged.
All 138 previously tracked historical `v2` evidence files remain untouched,
including the superseded `v8.0.55`
[acceptance](evidence/50f91f00332cc9d4abb71d5451851d7ac7d6e0a6a7bd9eb9b8599e39fd203c22.md).
Independent read-only byte/provenance audit (`Wave3PrBAcceptanceAuditCarbon`,
actual runtime model `oracle-cpa/gemini-4-carbon-high`, `thinkingLevel: high`)
and independent delta code review (`Wave3PrBDeltaReviewHydrogen`, actual runtime
model `oracle-cpa/gemini-4-hydrogen-xhigh`, `thinkingLevel: xhigh`) both
completed with `GO` / `ACCEPTED` and zero findings.

This scoped dual-architecture renewal does not certify public Gateway
activation, five-mode UI, SSE/WebSocket, live provider/OAuth accounts, Native
installation, architectures other than `linux/amd64` and `linux/arm64`,
non-Linux operating systems, arbitrary External topology or future CPA major
versions.


To accept a consumer, independent review must first identify the exact original
case subset and explicitly accept its applicability to that consumer's actual
implementation. Acceptance is valid only for exactly the scope this build can
enforce: `applicability` must equal the enforced target/source-transport/
destination-transport/config/mode tuple, and `limitations` must exactly equal
the closed enforced set for that consumer. Free-text, missing, extra, duplicate
or unenforced limitations make the record unqualified. A review that needs a
restriction outside this closed scope must leave the consumer pending. Review
must separately accept legacy staging transition.

### Runtime-enforced applicability

| Dimension | Enforced values |
| --- | --- |
| `target` | `exact_cpa_v8_artifact`, `bounded_v8_management_surface`, `manager_owned_exact_v8_destination` |
| `sourceTransport` | `none`, `bounded_v8_direct_safe_read`, `pinned_legacy_cpa_v8_1_12_direct_safe_read` |
| `destinationTransport` | `external_connection`, `manager_runtime_private_v1` |
| `config` | `cpa_v8`, `cpa_v8_1_12_source_to_cpa_v8_destination` |
| `mode` | `fresh_new_managed`, `fresh_connect_external`, `fresh_adopt_network_existing`, `fresh_adopt_legacy_managed` |

The enforced limitation vocabulary is `management_generation_v8`,
`exact_cpa_v8_artifact_identity`, `read_only_bounded_safe_read`,
`direct_transport_no_proxy_no_redirect`, `client_api_keys_only`,
`legacy_source_profile_cpa_v8_1_12`, `source_preserved` and `gateway_pending`,
with a fixed set per consumer. These keys map to facts the code actually checks;
they are not review prose. `client_api_keys_only` is a `legacy_managed` limitation
only: a network adoption migrates credentials, gateway configuration and the
provider sections its evidence chain authorizes.

The following evidence restrictions cannot be checked by the running Manager and
therefore cannot be represented as accepted applicability. A review that relies
on one of them must keep the consumer pending:

- target host/topology class (loopback/private/remote, IPv6, reverse proxy or
  mediation) beyond the bounded safe-read operation itself;
- TLS/CA/mTLS specifics beyond normal certificate verification;
- CPA process platform/OS/arch beyond the exact artifact bytes;
- CPA configuration semantics beyond the checked config schema;
- deployment/operational modes the Manager does not observe;
- time-bound review validity.

Only then may the reviewed record name `status: accepted`, its original profile/
case/report/manifest/runner-HEAD bindings, independent review SHA-256, explicit
accepted limitations and invalidation conditions. `implementationSha256` binds
the compiled Fresh strategy/loader/adoption source bytes and the v8 safe-read/
destination verification source
digest; changing them requires renewed acceptance. It is independent of the
original evidence execution HEADs and avoids a commit containing its own SHA.

Referenced original manifests, reports, selected sanitized traces and the
independent review must be included unchanged under
`evidence/<sha256>.json` or `evidence/<sha256>.md`. The loader verifies the
actual bytes, report-to-manifest binding, observed archive/binary hashes,
resulting Runtime ArtifactID, exact runner HEAD, profile/case/run/trace bindings
and completed passing evidence. It does not rerun AQ or infer acceptance from
those observations. Evidence unavailable in the build, malformed canonical
record bytes or any binding mismatch grants no qualification to any consumer.
Git attributes preserve these bytes on Windows.

The four consumers are independent: New Managed, External, network adoption and
legacy adoption. Accepted source qualification still grants no resource replay,
destination ownership, Gateway activation or product completion. Both adoption
consumers reference original `CPA8-STAGE-r1` limited background evidence
separately from the real-process resource proof. `adoptionEvidence` binds the
independent class-specific `CPA8-ADOPT-RESOURCE-r1` manifest and its distinct
`readCaseRef`, `replayCaseRef` and `verifyCaseRef`. Only those separately
accepted completed/supported cases authorize the bounded `Migrate` decisions and
exact destination ArtifactID. The three traces each carry a per-kind count, and
a kind is authorized only when all three name it, so one kind's evidence can
never authorize another. External safe-read or the
original r4 `limited` observations cannot substitute for any resource proof.
Legacy transition acceptance remains separate from network adoption acceptance.

Legacy transition authority is separate from source/profile evidence and is a
complete chain, not a standalone observation. An accepted
`adopt_existing`/`legacy_managed` consumer must carry a `legacyTransition`
binding with the accepted `CPA8-STAGE-r1` profile, the checked-in transition
case `fresh-legacy-managed-stage-v8-r1`, the manifest/report/implementation-head
digests and the observation digest. The loader verifies:

```
consumer binding
  -> transition manifest (case, profile, exact pinned v8 legacy-layout source, target)
  -> transition report (manifest, runner head, completed PASS result, evidence ref)
  -> transition observation (source profile, exact target, implementation digest, facts)
```

The checked-in per-platform transition manifests are content-addressed under
`evidence/c9aaf5d4df0d2a6f3a2c205c61577bd2b912d8e3409bf584bbbc054a96b0911f.json`
(`linux/amd64`) and
`evidence/0783cabf13e4d4958e15a49eede8225088fe4e20bb1703e278eb9e5050dff6df.json`
(`linux/arm64`).
The per-run report and sanitized observation are generated by the exact-CPA CI
job as `fresh-legacy-transition-report.json` and
`fresh-legacy-transition.json`; acceptance must pin those exact bytes. This case
is deliberately **not** inserted into, or required from, the retained original
r4 `CPA8-STAGE-r1` report case refs. `network_existing` must not carry the field,
and only a fully validated chain sets `StagingV8TransitionQualified`; ordinary
profile evidence never does.

The accepted legacy-managed source profile is exact per platform, not a version
range: CPA `v8.1.12` (`X-CPA-VERSION: 8.1.12`), archive SHA-256
`0632a5ddb077b2ed2e8be4545a555407d2117da2e976dd80ec200116817e42ec` / executable
`7ab39886b124b7841534de2473cb56d2e06f3a645d9833b4e6587beb62f89c74` (`linux/amd64`)
and archive SHA-256
`365bf58cf027b94e4d29dc478932bbd1e4ee909beba00c7c39ad04d922d534ab` / executable
`6dbfa3b75bdbf6cb7ac082e28e6c81f6824b0a6efb708ef320fe380fe866d385` (`linux/arm64`).
The adapter checks the authenticated endpoint's version header and constrained
legacy-shaped v0 response; it does not remotely attest executable bytes. The
binary hashes identify the CI executable, not arbitrary operator-selected
servers. Missing, pre-v8 and nonmatching headers fail closed before parsing any
body. The pinned v8 source is accepted only with this version and bounded body
shape; it does not gain the network source class's wider replay authority.

Client-key adoption resources use a separate, class-specific evidence chain
instead of the retained r4 report's case refs:

```
consumer.adoptionEvidence
  -> resource manifest (CPA8-ADOPT-RESOURCE-r1, exact v8 candidate, source class)
  -> resource report (manifest, runner HEAD, artifact observation)
  -> three distinct completed/supported cases and sanitized traces:
       source-read | destination-replay | destination-verify
  -> implementation head and compiled-consumer digest
```

The retained `CPA8-STAGE-r1` report and its `AQ04-S*` case refs remain
background profile evidence. They are **not** used to prove client-key replay,
and the new resource cases are not inserted into the immutable r4 report.
The checked-in per-platform resource manifests are
`evidence/3f4e622c92c4ec10efeb1930222d88c5a58f0fec0510ab027d971601f9fac3b2.json`
(`linux/amd64` network),
`evidence/4615c89c3ac62b3d07d4d350ddc515d8dc0ff7c61df57a84609c3a2d29c901cd.json`
(`linux/amd64` legacy),
`evidence/147fd6478ab19eedbc86a845138f293935a42edac3183aa9e9c66ddc15c237d8.json`
(`linux/arm64` network), and
`evidence/b1793ed716ae6fb10a707bab8d27ed364bc434bbd7a8490e880edf3429f955f3.json`
(`linux/arm64` legacy). CI emits per-class
`fresh-adoption-resource-{network,legacy}-{manifest,report,read,replay,verify,authority}.json`
from the real process run. Source read, destination replay, destination
verification and legacy staging transition are four separate proofs: a valid
one never grants another, and a resource chain for one source class cannot
authorize the other. Any missing/mismatched manifest, report, head, caseRef,
trace, source profile or target fails the whole record closed.

Accepted consumers also persist the bounded, non-secret
`adoptionResources` inventory discovered from the source. Every entry has
exactly one decision. A kind may be `Migrate` only when the resource chain's
three traces all name it, so `client-api-keys` and — for a `network_existing`
source — `cpa-auth-files`, `cpa-config-routing` and `provider-state-api-keys`
migrate, while the remaining sections stay explicit manual or unsupported
actions. The section item is a whole `api-keys.*` group or one of the copyable
`oauth.*` children, which are provider configuration rather than the source's
auth directory; both are gated under `provider-state-api-keys`. A `legacy_managed`
source uses a pinned CPA v8 legacy-layout safe-read profile whose accepted
evidence authorizes `client-api-keys` only; other kinds retain explicit manual
actions. Unknown upstream sections collapse to the fixed `cpa-config-unknown`
reference and never become durable upstream-controlled identities. The
inventory and its decisions are written through the existing Fresh CAS before
any destination mutation and are immutable afterwards.

**Honest status of the widened kinds (2026-10-29 waiver carried forward under `eedd3243`, `1eba18df`, `5e2c9dcc`, and `025f5175` on 2026-11-06).**
Historical acceptance `65eb659a` covered client API keys only. The network
consumer's migration of credentials, gateway configuration and provider sections
was introduced under a **maintainer waiver dated 2026-10-29** and carries
forward under the pre-Beta maintainer acceptance record
`eedd32432a0165e10d8993323500bd885a8a0d86272318e4e933874ccb6fdee5`, its
clean-source provenance re-emission addendum
`1eba18df2a5bb486e8f184ce4ba618f5d5a52097d7beb20c1a9b9d44df35e8d9`, the
superseded re-verification record
`5e2c9dcc9bf2ad453cd9c4d5312eac9a2f1e8f79d408c806e55c7b18ac9758e5`, and the
previous independent re-verification record
`025f517544f71ba83eac62b104c3ae381b454b5d07c29b7b46c86962fb562e3d`, followed by
the historical 2026-11-15 renewal
`1d9c68bc18ad51f8abf7955e9c25e9cc3262779b1b2ccd9e29eb53081c5f867c`, the
superseded CPA v8-only renewals `a8230400f8defdb46d7adb38b6be0872f7b7d337d6d69b63af56f341ad5e30a1`
and `41ab4005c260ef24064cd8fa6a7a9cee88b9a2644e77bd4c2e1f10290ba8f265`, the
superseded CPA `v8.0.55` acceptances `0368995912a8905784ac3ede6dd4900028da8737bba25f7b5e0891e01883bbd9`
and `50f91f00332cc9d4abb71d5451851d7ac7d6e0a6a7bd9eb9b8599e39fd203c22`, and the
current dual-architecture CPA `v8.1.12` acceptance
`16aca29a2613d479db10d8bab5cf97fa6fadb999203ea65ad2ae1c1d678e496b`, backed by
actual CPA `v8.1.12` source-read, destination-replay and verification evidence
across both `linux/amd64` and `linux/arm64`. The executor's per-item gate is what keeps the four-kind breadth of
`network_existing` honest: an item is copied only when the record's decision for
its own reference is `migrate`. The
record and the gate are computed from one pinned resolver,
`internal/service/cpa/adoption_ref.go` (its bytes and the `AdoptionUniverseDigest`
of every item-to-reference pair are part of the consumer digest):
`AdoptionItemRef(item)` classifies one item, and `AdoptionRootRefs(root)` is the
derived set every item under a discovered root carries. Discovery records a
decision for every reference in each reported root's set, so a root is no longer
one resource — `oauth` contributes `cpa-auth-files`, `provider-state-api-keys` and
`cpa-config-routing` (its refresh worker count and `providers` configuration),
shared host roots (`server`, `plugins`, `observability`) contribute both their
platform-managed host reference and `cpa-config-routing`, and the reader's
unknown catch-all (where `requests`/`multimedia`/`upstream`/`models`/`credentials`
arrive) contributes both `cpa-config-routing` and `cpa-config-unknown`.
No set contains a reference that no item under that root
produces, so an item is never recorded as manual work under one reference while
being copied under another, and the record never asks the operator to redo work
the executor never does. A source key that no copyable item carries is named in
the universe on purpose, and `TestEverySourceKeyIsCoveredByItsRoot` checks every
direct child key of every named section against that, so a key of the accepted CPA
v8 document cannot silently leave the adoption.

## Current acceptance-repair inputs

The bounded destination execution chain is pinned by
`runtime_destination_implementation.sha256`. The regression test recomputes
that digest over the Manager Runtime destination client/model and the Supervisor
destination/start/restart/recovery/private-protocol source files. The pin is part
of `consumerImplementationSHA256`, so changing that execution chain invalidates
any later accepted consumer record.

Controlled real-process CI for `legacy_managed` launches official pinned CPA
`v8.1.12` with a legacy-layout configuration. The source stays live and
byte-preserved while Fresh reads its authenticated v0 compatibility endpoint.
The existing Supervisor `StageDestination` child operation creates a separate
Manager-owned destination using the same exact v8 candidate; its ownership,
staging, readback and restart are independently verified. A class label or a
configuration echo cannot substitute for those two real processes and proofs.

Acceptance is based on the independently reviewed exact evidence bytes,
not on CI success alone. Any implementation drift invalidates the record.
