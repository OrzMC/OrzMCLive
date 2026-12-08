# Local Agent Handoff — OrzMCLive Camera Recovery P0

> Updated: 2026-12-07 (Asia/Shanghai)  
> Status: **Ledger root cause fixed; isolated P0 lifecycle regression is green (Run #47851359971). Remaining items are listed in section 12. PR #4 stays Draft; do not merge.**

## 1. Goal

Take over the isolated recovery-adapter work for `OrzMC/OrzMCLive`. The immediate objective is to make the CameraOperator independent camera-player session recover the target player's original state when the operator disconnects, then prove the lifecycle with isolated Paper tests.

This is a narrow P0 recovery task. Do not expand into OBS, streaming, multi-platform broadcasting, automatic camera direction, or unrelated features.

## 2. Repository and current Git state

- Repository: https://github.com/OrzMC/OrzMCLive
- Working branch: `feat/cameraoperator-recovery-adapter`
- Base branch: `design/camera-p0-validation-rebased`
- PR: https://github.com/OrzMC/OrzMCLive/pull/4
- PR #4 must remain **Draft** and must not be merged.
- Latest known branch commit: `323408a3f57b6a337f8d39ccb884dc7a232d3c21`
- Latest adapter source file: `plugin/camera-bridge/src/main/java/cn/jokerhub/orzmc/camerarecovery/CameraRecoveryPlugin.java`
- New adapter module: `plugin/camera-bridge`
- Plugin name: `OrzMCCameraRecovery`
- Main class: `cn.jokerhub.orzmc.camerarecovery.CameraRecoveryPlugin`

Start by fetching the latest remote branch and checking the working tree. Do not reset or overwrite uncommitted local work without inspecting it.

```bash
git fetch origin
git switch feat/cameraoperator-recovery-adapter
git pull --ff-only
git status --short --branch
git log -5 --oneline --decorate
```

## 3. Hard authorization and safety boundaries

The project owner explicitly authorized:
- Adding and modifying an independent recovery adapter inside `OrzMC/OrzMCLive`.
- Running GitHub Actions and temporary, isolated Paper test servers.
- Inspecting logs, screenshots, artifacts, and repairing adapter/test/CI code in this repository.

Strictly prohibited:
- **Do not modify `OrzMC/OrzMCPlugin`.**
- **Do not modify `OrzMC/RealTime`.**
- **Do not connect to, change, or test against the production Minecraft server.**
- Do not give camera accounts OP or broaden permissions as a workaround.
- Do not add arbitrary command-string execution or RCON exposure to the adapter.
- Do not merge PR #4 or PR #2. Both remain Draft.

All runtime tests must use ephemeral GitHub Actions Paper 26.2 / Java 25 servers only.

## 4. Product scope and acceptance direction

P0 priority:
1. Operator starts a recovery session for a different online target.
2. The target is assigned as CameraOperator's independent camera player.
3. If the operator disconnects, the target is restored to its original player state.
4. Recovery is safe and idempotent.
5. Pending recovery survives target disconnect/rejoin and server restart.
6. Normal clear works and repeated clear/recovery does not corrupt state.

P0 must not be declared complete based only on compilation, plugin loading, or a success chat message. Verify actual target state after recovery.

Previously agreed first-release camera scope:
- Native first-person observation is required.
- Fixed preset cameras and preset rails are sufficient for the first release.
- Privacy/exit behavior is required.
- Keep the implementation focused on this path.

## 5. Existing evidence and test history

### Native Minecraft POV (not CameraOperator)

Run #26: https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230

- Paper 26.2 build 135 / Java 25.
- T0 passed.
- T1 passed for vanilla `/spectate`: target rotation followed; observer could exit with Shift.
- This proves vanilla POV behavior only. It does **not** prove CameraOperator recovery.

### CameraOperator baseline

- Plugin: CameraOperator 2.1.1.
- Fixture: `game-test/fixtures/cameraoperator/CameraOperator-Spigot-2.1.1.jar`
- SHA-256: `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`
- Upstream: https://github.com/acorik/MultiCamStreamMC
- `/cam` requires an authorized player sender; do not rely on RCON/console for the player-only camera operation.
- `/cam camera <player>` assigns the independent camera player. It is not vanilla POV spectating.
- CameraOperator has no known supported public session API in the audited JAR; do not use reflection/private fields.

Earlier isolated baseline runs:
- T2 smoke #6: https://github.com/OrzMC/OrzMCLive/actions/runs/47493611418 — plugin loaded, permissions checked.
- Run #10: fixed preset camera create/list/play and normal state path passed.
- Run #13: 8-second rail interpolation passed.
- Run #14: operator disconnect left camera target in spectator/HUD-hidden state; recovery failed.
- Run #47519096721: fresh-server reproduction; operator kicked, target not restored.

### Recovery adapter CI

- Run #47785855546: Maven compile/package passed only.
- Runs #47786042150 and #47786152916: adapter disabled because it loaded before CameraOperator. These are dependency-order/harness failures, not valid recovery behavior tests.
- `plugin.yml` was corrected with `depend: [CameraOperator]`.
- Latest relevant run #47790573291: https://github.com/OrzMC/OrzMCLive/actions/runs/47790573291
- Artifact ID: `16047100864`; artifact name `orzmc-camera-recovery-paper-26.2`.
- Run result: **failed**, 0 passed / 1 failed. Compile/package and plugin assembly passed. Paper 26.2 build 135 / Java 25 launched; both plugins enabled in correct order.

### Critical diagnosis from Run #47790573291

Artifact `result.json` and `logs/sessions/0/server.log` show:

1. CameraOperator enabled first.
2. OrzMCCameraRecovery enabled second.
3. Log confirmed `CameraOperator dependency ready: 2.1.1`.
4. Operator issued `/camera-recovery start cam_rec_target`.
5. Target client log matched CameraOperator's Spanish success message (`Ahora eres la cámara de emisión`); therefore camera assignment was reached.
6. Server kicked `cam_rec_op`.
7. The adapter's `PlayerQuitEvent` handler definitely ran:
   `CAMERA_RECOVERY_QUIT player=c66201dd-ff5e-3ac2-a5f7-f74abff7bc12 name=cam_rec_op`
8. **The handler's session lookup returned none:**
   `CAMERA_RECOVERY_QUIT_LOOKUP player=c66201dd-ff5e-3ac2-a5f7-f74abff7bc12 operatorSession=none`
9. Therefore no `CAMERA_RECOVERY_RESTORED` event was emitted and the scenario failed waiting for it.

This narrows the immediate defect to session-ledger persistence/lookup or identity mapping, not plugin load order and not failure to fire PlayerQuitEvent. Do not guess at a fix before inspecting the actual stored YAML and in-memory map lifecycle.

Artifact:
https://github.com/OrzMC/OrzMCLive/actions/runs/47790573291/artifacts/16047100864

Useful artifact files:
- `result.json`
- `logs/sessions/0/server.log`
- `logs/sessions/0/clients/cam_rec_op.log`
- `logs/sessions/0/clients/cam_rec_target.log`
- screenshots under `tests/camera-recovery-operator-disconnect/screenshots/`

## 6. Immediate code review targets

Read these files first:
- `plugin/camera-bridge/src/main/java/cn/jokerhub/orzmc/camerarecovery/CameraRecoveryPlugin.java`
- `plugin/camera-bridge/src/main/java/cn/jokerhub/orzmc/camerarecovery/CameraSessionStore.java`
- `plugin/camera-bridge/src/main/java/cn/jokerhub/orzmc/camerarecovery/PlayerSnapshot.java`
- `plugin/camera-bridge/src/main/resources/plugin.yml`
- `game-test/scenarios/camera-recovery-operator-disconnect.json`
- `.github/workflows/camera-recovery-adapter.yml`
- `docs/decisions/0003-cameraoperator-disconnect-recovery.md`
- relevant roadmap/README files.

### Highest priority: why does byOperator() return none?

Current implementation writes a session in `start`:
- creates snapshot map
- sets `id`, `operator`, `target`, `phase=PREPARED`, `createdAt`
- calls `store.save(session)`
- dispatches `cam camera <target>`
- sets `phase=ACTIVE` and calls `store.save(session)`

Quit handler then calls `store.byOperator(departedUUID)`, which scans `sessions()` and matches the `operator` string unless phase is RESTORED.

Investigate and prove:
- Whether `sessions.yml` exists and contains the session after start.
- Whether Bukkit `YamlConfiguration` serializes the nested Location, ItemStack arrays, Vector, effects list and primitive fields as expected.
- Whether `ConfigurationSection#getValues(false)` returns the nested session fields in the exact shape assumed by `find`.
- Whether the `operator` field is persisted as a UUID string or overwritten/omitted.
- Whether `store.save(session)` throws or logs any serialization exception; inspect the server log immediately after command execution.
- Whether the two `save` calls mutate/reuse different Map instances.
- Whether session map key names and YAML path are stable.
- Add narrow diagnostics at save/read time: session ID, operator UUID, target UUID, phase, file path, and discovered session count. Avoid dumping inventory contents or sensitive data.
- Add an automated store round-trip test if possible, or an isolated plugin test that reads back the saved record immediately after writing.

Do not merely add retries around `byOperator`; fix the source of the missing ledger record.

### Other correctness issues to address after the primary bug

1. `clear` currently dispatches `cam camera clear` but does not verify that CameraOperator actually accepted/finished the clear before restoring the target.
2. `Bukkit.dispatchCommand` returning true generally proves command dispatch, not that CameraOperator accepted the operation. Current `start` can mark a session ACTIVE even if CameraOperator rejects the assignment. Use reliable evidence (e.g. scoped success feedback captured from the target/operator or a supported observable state) without brittle timing assumptions.
3. `onJoin` currently restores target state but does not explicitly clear CameraOperator's stale camera assignment. Determine whether CameraOperator cleans its reference when the target disconnects; test and clean it safely if necessary.
4. On server restart, non-RESTORED sessions are marked RECOVERY_PENDING. Verify YAML deserialization and target rejoin recovery.
5. Snapshot restore must be validated for location/world, game mode, allowFlight/flying, invulnerability, collidable, gravity, invisibility, health, food/saturation/exhaustion, XP, fire/fall state, velocity, inventory/armor/offhand, potion effects, and HUD/visibility.
6. Consider whether restoring health after game mode and effects is safe; handle missing worlds and missing attributes/effects defensively.
7. Ensure failures leave a durable pending state and do not falsely mark RESTORED.

## 7. Required test progression

Keep each scenario isolated and reproducible. Recommended order:

### T1 — start and ledger round-trip
- Set target to a deliberately non-default state.
- Start recovery session.
- Assert success evidence and persisted ledger fields.
- Assert operator UUID is findable from the store.
- No disconnect needed until this passes.

### T2 — operator disconnect
- Kick operator via server command.
- Assert quit event fired and session found.
- Assert recovery log includes `reason=operator-quit`.
- Assert target client receives restore message.
- Assert screenshot/HUD is restored.
- Assert state snapshot fields, inventory and position match the original values.

### T3 — normal clear and idempotence
- Start, clear once, assert restored.
- Clear again; must be safe and must not mutate another session.
- Repeat recovery callback; no duplicate harmful restore.

### T4 — target disconnect/rejoin
- Start, disconnect target, confirm RECOVERY_PENDING.
- Rejoin target, clear any stale CameraOperator state safely, restore snapshot.
- Confirm ledger reaches RESTORED.

### T5 — server restart recovery
- Start session, stop/restart the isolated server.
- Rejoin target.
- Restore from durable session ledger.
- Confirm completed sessions remain terminal across another restart.

### T6 — multi-session isolation
- Only add if required for P0 confidence: two independent operator/target pairs.
- Confirm one operator quit cannot restore or clear another pair's target.

## 8. Build and isolated test commands

Compile locally:
```bash
mvn --batch-mode --no-transfer-progress clean verify
```

The GitHub Actions workflow is:
`.github/workflows/camera-recovery-adapter.yml`

It uses:
- Paper 26.2 stable (build 135 observed)
- Java 25
- pinned fukurou action commit `d2834e454bd6541db83bb646465f3ef565b0675c`
- CameraOperator fixture with SHA-256 verification
- temporary isolated server and client instances
- uploaded logs, screenshots and result.json

Use the workflow for runtime validation. Never point it at production.

## 9. Definition of done

P0 recovery is not accepted until all of the following are true:
- [x] Ledger round-trip and operator lookup pass (offline `CameraSessionStoreTest` 10/10; live `CAMERA_RECOVERY_STATUS` / `QUIT_LOOKUP` assertions).
- [x] CameraOperator assignment is positively verified: the target receives CameraOperator's own assignment message before any recovery assertion, and the upstream release is proven by the target's release message.
- [x] Operator disconnect restores the target's original state (`CAMERA_RECOVERY_VERIFY ... match=true`, plus server-side `execute store ... run data get` equality against the pre-session baseline).
- [~] Target disconnect keeps a durable `RECOVERY_PENDING` session (T4a PASS); the rejoin restore runs after a cold server start (T5 PASS). A pure client reconnect still needs harness support.
- [~] Server restart recovery passes through a cross-process ledger transfer; a true in-process restart is not expressible with the pinned harness (section 12).
- [x] Normal clear and duplicate clear/recovery are idempotent (T3, two cycles).
- [~] State assertions cover game mode, position, world, inventory, armor, off-hand, visibility, health, food, level and flight; HUD is covered by screenshots.
- [x] CI artifacts preserve result.json, server/client logs and screenshots (one artifact per scenario).
- [x] ADR, roadmap and PR description match the actual evidence.
- [x] PR #4 remains Draft until owner review.

## 10. Owner communication / handoff protocol

- Keep the owner informed with concise evidence-based updates.
- Clearly distinguish compile success, harness/config failure, real runtime behavior failure, and verified runtime pass.
- Do not claim P0 complete while any required lifecycle test is missing.
- Do not ask the owner to repeat authorization already granted above.
- If a change would cross the stated repository/production boundaries, stop and ask first.
- When ready for review, provide the exact commit SHA, workflow run links, artifact links, test matrix and remaining risks.

## 11. Current next action

The ledger defect from Run #47790573291 is fixed and covered by tests; the isolated P0 lifecycle regression is green. See section 12 for the remaining work. The highest-value next items are target death/respawn, dimension change, and least-privilege verification for the camera account.

## 12. 2026-12-07 progress (ledger root cause, fix, evidence)

### 12.1 Root cause (proved, not guessed)

`YamlConfiguration#set("sessions.<id>", Map)` keeps the raw `Map` inside the in-memory configuration tree; it is not converted to a `ConfigurationSection`. `CameraSessionStore.sessions()` only accepted `ConfigurationSection` rows, so it discovered zero rows and `byOperator()` returned `null` — exactly the `operatorSession=none` line in Run #47790573291. The same data on disk reloads correctly, which is why the artifact looked healthy and the defect only appeared inside a running server.

Offline reproduction (real `paper-api-26.2.build.129-stable` `YamlConfiguration`, no server started):

- after `set(session)` the row is a `java.util.HashMap`, `getConfigurationSection(row) == null`, discovered rows `= 0`;
- after `save` + reload the same row reads back with `operator` matching.

The pre-fix implementation fails 7 of the 10 new unit tests (`save() must produce exactly one readable ledger row ==> expected: <1> but was: <0>`).

### 12.2 Fixes landed on `feat/cameraoperator-recovery-adapter`

- `CameraSessionStore`: explicit section writes (memory tree == disk tree), tolerant reads (raw-map rows, legacy object values, rows without `id`), case-insensitive UUID matching, a `degraded` mode that refuses to overwrite an unreadable ledger, per-write diagnostics, and a `File`-based constructor for tests.
- `PlayerSnapshot`: schema v2 — plain location/velocity maps plus Base64 `ItemStack` blobs, so ledger loading never touches worlds or item registries; restore accepts both new and legacy shapes; empty off-hand is stored as `""` (Paper refuses to serialize empty stacks — that was a second real crash in Run #47843818607).
- `CameraRecoveryPlugin`: post-restore `CAMERA_RECOVERY_VERIFY` comparison that keeps the session `RECOVERY_PENDING` on mismatch; upstream `cam camera clear` release on operator quit and on clear; single-session enforcement (CameraOperator 2.1.1 has one global operator/camera pair); snapshot or ledger failures no longer hand the player to CameraOperator without a durable record.
- Tests/CI: `CameraSessionStoreTest` (10 offline cases); the workflow is split into a build + unit-test job, a scenario matrix, and a two-process restart job.

### 12.3 Verified runs

- [Run #47842851728](https://github.com/OrzMC/OrzMCLive/actions/runs/47842851728) — first scenario matrix run; revealed that RCON command output never reaches `server.log`.
- [Run #47843818607](https://github.com/OrzMC/OrzMCLive/actions/runs/47843818607) — `/camera-recovery start` threw on empty off-hand serialization.
- [Run #47846179503](https://github.com/OrzMC/OrzMCLive/actions/runs/47846179503) — T1/T2, T3 and T4a pass.
- [Run #47848896102](https://github.com/OrzMC/OrzMCLive/actions/runs/47848896102) — restart job; join invulnerability was flagged as a verification mismatch.
- [Run #47851359971](https://github.com/OrzMC/OrzMCLive/actions/runs/47851359971) — all jobs green: build + 10 unit tests, operator-disconnect (T1/T2), operator-clear (T3), target-offline (T4a), restart seed + recover (T5).

Harness facts discovered along the way are recorded in `docs/architecture/isolated-test-harness.md` section 8 (RCON output is not logged, the `wait_for_log` window starts at test start, `fresh-server` still runs reset commands, there is no restart or reconnect action, and `fresh-server` wipes `server/`).

### 12.4 Remaining work

- Target death/respawn and dimension-change recovery are not verified.
- Least privilege: whether the camera account can work without OP is unverified; the operator account is OP in tests because `cameraoperator.admin` defaults to OP.
- A true in-process server restart and a pure client reconnect need harness support (the pinned fukurou cannot express them). T5 covers the durable-ledger code path with a cross-process ledger transfer.
- Multi-camera is out of P0 scope: CameraOperator 2.1.1 supports a single global operator/camera pair, and the adapter rejects a second concurrent session.
- Production deployment is not approved.

## 13. 2026-12-08 progress (respawn, cross-dimension, least privilege)

All jobs green in [Run #47967021232](https://github.com/OrzMC/OrzMCLive/actions/runs/47967021232) (9/9).

- **Respawn recovery implemented (ADR-0003 option B).** `PlayerRespawnEvent` is handled, the upstream assignment is released through the operator when it is online, and only control state is restored (game mode, visibility, collision, gravity, flight, invulnerability, hide state). Inventory, health, food, experience and position are untouched; the player keeps the respawn point. Verified by `camera-recovery-target-respawn` including `scope=control-state` verification and an `assert_no_log` proving a later operator quit does not restore twice.
- **Cross-dimension recovery verified** by `camera-recovery-cross-dimension` (nether target, `world=fukurou-world_nether`, vanilla `Dimension` check).
- **Least privilege verified** by `camera-recovery-least-privilege` using a new test-only fixture plugin `plugin/permission-fixture` (`OrzMCPermissionFixture`). All players stay `op=false`; the operator holds only `cameraoperator.admin` + `orzmc.camera.manage`; an ungranted player is rejected for both the adapter command and `/cam camera clear`. The job fails if any player was opped. The fixture prints a TEST ONLY warning and must never be deployed.
- **Privacy exit is still unimplemented** and is now specified as [ADR-0004](../decisions/0004-camera-privacy-optout.md) (PROPOSED). It is the only remaining P0 requirement that is neither implemented nor verified.
- Known limitation: if a respawn recovery fails and stays `RECOVERY_PENDING`, a later target rejoin uses the full snapshot restore, which would roll back the inventory. Not verified; documented in ADR-0003.

Next action: get a decision on ADR-0004 (recommended option C), implement it, and then request P0 exit review.

## 14. 2026-12-08 final state (privacy opt-out implemented, P0 checklist)

- Privacy exit implemented per [ADR-0004](../decisions/0004-camera-privacy-optout.md) (option C): administrator list in `config.yml`, self-service `/camera-recovery optout|optin` in `optout.yml`, `start` rejection with `reason=target-opted-out source=config|self`, and immediate release/restore when the active camera player opts out.
- Opt-out persistence across a cold server start verified through a two-process job (`selfRows=1` on the new process, still rejected before `optin`).
- Latest full run: [Run #47999717586](https://github.com/OrzMC/OrzMCLive/actions/runs/47999717586) — 11/11 jobs green. P0 exit checklist is recorded in `docs/roadmap/README.md`.
- P0 technical route approved by the owner on 2026-12-08. Remaining: production deployment is not approved; P1 (OBS/Bilibili/YouTube) needs its own explicit authorisation. Multi-camera is unsupported upstream; pure client reconnect and in-process restart cannot be expressed with the pinned harness and are covered by equivalent paths.
