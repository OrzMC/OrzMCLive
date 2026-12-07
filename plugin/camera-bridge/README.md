# Camera Recovery Adapter

Independent Paper plugin for the CameraOperator 2.1.1 camera-player lifecycle.

## Build

Requires Java 25 and Maven. The API dependency is pinned to Paper 26.2 stable.

```bash
mvn --batch-mode clean verify
```

Output: `target/OrzMCCameraRecovery.jar`.

## Runtime dependency

- Paper 26.2 / Java 25.
- CameraOperator 2.1.1 must be installed and enabled.
- The player issuing the adapter command must have `orzmc.camera.manage` and CameraOperator's `cameraoperator.admin` permission. The target camera player does not need OP.
- Do not invoke `/cam camera <player>` directly. Camera-player assignment must go through this adapter so the state snapshot and session ledger are written first.

## Commands

- `/camera-recovery start <target>` — persist the target's state, then dispatch CameraOperator's camera assignment as the authorized operator.
- `/camera-recovery status` — show the operator's active session.
- `/camera-recovery clear` — ask CameraOperator to clear the camera, then restore the original snapshot.

## Recovery behavior

The adapter persists session data in `plugins/OrzMCCameraRecovery/sessions.yml`. Operator quit restores an online target immediately. A target who disconnects remains in `RECOVERY_PENDING` and is restored after reconnect. Interrupted sessions are queued after restart; completed `RESTORED` entries remain terminal. Restore is idempotent and emits:

`CAMERA_RECOVERY_RESTORED session=<uuid> target=<uuid> reason=<reason>`

## Safety and current limitations

- No reflection or CameraOperator private-field access.
- No RCON, arbitrary command forwarding, or public control endpoint.
- No OP is granted to the target player.
- Snapshot coverage includes location, game mode, flight, invulnerability, collision, gravity, invisibility, health, hunger, XP, fire/fall state, velocity, inventory, armor, offhand and active potion effects.
- This is an isolated validation implementation, not yet production-approved. Snapshot coverage must be compared against CameraOperator's exact mutations and tested across restart, reconnect, plugin disable and interactions with other player-state plugins.
- Do not assign real players as camera players until the fresh-server recovery regression and state-fidelity checks pass.
