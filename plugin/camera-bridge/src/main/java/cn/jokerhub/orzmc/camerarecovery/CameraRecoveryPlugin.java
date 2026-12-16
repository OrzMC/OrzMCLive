package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerRespawnEvent;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.logging.Level;

public final class CameraRecoveryPlugin extends JavaPlugin implements Listener {
    private static final String PERMISSION = "orzmc.camera.manage";
    private static final String OPT_OUT_PERMISSION = "orzmc.camera.optout";

    private CameraSessionStore store;
    private OptOutRegistry optOut;

    @Override
    public void onEnable() {
        store = new CameraSessionStore(this);
        optOut = new OptOutRegistry(this);
        Plugin cameraOperator = Bukkit.getPluginManager().getPlugin("CameraOperator");
        if (cameraOperator == null || !cameraOperator.isEnabled()) {
            getLogger().severe("CameraOperator is required and must be enabled before this adapter; disabling recovery adapter.");
            Bukkit.getPluginManager().disablePlugin(this);
            return;
        }
        getLogger().info("CameraOperator dependency ready: " + cameraOperator.getDescription().getVersion());
        getServer().getPluginManager().registerEvents(this, this);
        // Only interrupted sessions are queued. A completed session must stay terminal.
        int queued = 0;
        for (Map<String, Object> session : store.sessions()) {
            if ("RESTORED".equals(session.get("phase"))) continue;
            session.put("phase", "RECOVERY_PENDING");
            store.save(session);
            queued++;
        }
        getLogger().info("Camera recovery adapter enabled; interrupted sessions queued for recovery: " + queued
                + " ledger=" + store.file().getAbsolutePath()
                + " sessions=" + store.sessions().size());
    }

    @Override
    public void onDisable() {
        if (store == null) return;
        for (Map<String, Object> session : store.sessions()) {
            if ("RESTORED".equals(session.get("phase"))) continue;
            Player target = playerOf(session.get("target"));
            if (target != null) restore(target, session, "plugin-disable");
            else {
                session.put("phase", "RECOVERY_PENDING");
                store.save(session);
            }
        }
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!(sender instanceof Player operator)) {
            sender.sendMessage("This command must be run by an authorized player.");
            return true;
        }
        if (args.length >= 1 && args[0].equalsIgnoreCase("optout")) {
            return handleOptOut(operator, args, true);
        }
        if (args.length >= 1 && args[0].equalsIgnoreCase("optin")) {
            return handleOptOut(operator, args, false);
        }
        if (!operator.hasPermission(PERMISSION)) {
            operator.sendMessage("You do not have permission.");
            return true;
        }
        if (args.length == 1 && args[0].equalsIgnoreCase("status")) {
            Map<String, Object> session = store.byOperator(operator.getUniqueId());
            getLogger().info("CAMERA_RECOVERY_STATUS operator=" + operator.getUniqueId()
                    + " session=" + (session == null ? "none" : session.get("id"))
                    + " phase=" + (session == null ? "none" : session.get("phase"))
                    + " target=" + (session == null ? "none" : session.get("target"))
                    + " sessions=" + store.sessions().size());
            operator.sendMessage(session == null ? "No active recovery session." :
                    "Camera session " + session.get("id") + " phase=" + session.get("phase"));
            return true;
        }
        if (args.length == 1 && args[0].equalsIgnoreCase("clear")) {
            Map<String, Object> session = store.byOperator(operator.getUniqueId());
            if (session == null) {
                operator.sendMessage("No active recovery session.");
                return true;
            }
            releaseUpstream(operator, session, "operator-clear");
            Player target = playerOf(session.get("target"));
            if (target != null) restore(target, session, "operator-clear");
            else {
                session.put("phase", "RECOVERY_PENDING");
                store.save(session);
            }
            return true;
        }
        if (args.length == 2 && args[0].equalsIgnoreCase("start")) {
            Player target = Bukkit.getPlayerExact(args[1]);
            if (target == null) {
                operator.sendMessage("Target must be online.");
                return true;
            }
            if (target.equals(operator)) {
                operator.sendMessage("Operator and camera player must be different players.");
                return true;
            }
            if (store.byOperator(operator.getUniqueId()) != null || store.byTarget(target.getUniqueId()) != null) {
                Map<String, Object> busy = store.byOperator(operator.getUniqueId());
                if (busy == null) busy = store.byTarget(target.getUniqueId());
                getLogger().warning("CAMERA_RECOVERY_START_REJECTED operator=" + operator.getUniqueId()
                        + " target=" + target.getUniqueId()
                        + " reason=operator-or-target-busy"
                        + " activeSession=" + (busy == null ? "none" : busy.get("id") + "/" + busy.get("phase")));
                operator.sendMessage("Operator or target already belongs to a recovery session.");
                return true;
            }
            // CameraOperator 2.1.1 keeps a single global operator/camera pair, so the adapter must never run
            // two concurrent sessions: a second assignment would silently release the first camera player.
            String optOutSource = optOut.sourceOf(target.getUniqueId(), target.getName());
            if (optOutSource != null) {
                getLogger().info("CAMERA_RECOVERY_START_REJECTED operator=" + operator.getUniqueId()
                        + " target=" + target.getUniqueId()
                        + " reason=target-opted-out source=" + optOutSource);
                operator.sendMessage("Target has opted out of camera observation.");
                return true;
            }
            Map<String, Object> active = activeSession();
            if (active != null) {
                getLogger().warning("CAMERA_RECOVERY_START_REJECTED operator=" + operator.getUniqueId()
                        + " target=" + target.getUniqueId()
                        + " reason=other-session-active"
                        + " activeSession=" + active.get("id") + "/" + active.get("phase"));
                operator.sendMessage("Another camera recovery session is still " + active.get("phase")
                        + "; finish or clear it first.");
                return true;
            }
            Map<String, Object> session;
            try {
                session = PlayerSnapshot.capture(operator, target);
            } catch (RuntimeException exception) {
                getLogger().log(Level.SEVERE, "Camera recovery snapshot capture failed; no camera assignment made."
                        + " operator=" + operator.getUniqueId() + " target=" + target.getUniqueId(), exception);
                operator.sendMessage("Could not capture the target state; the camera was not assigned.");
                return true;
            }
            session.put("id", UUID.randomUUID().toString());
            session.put("operator", operator.getUniqueId().toString());
            session.put("target", target.getUniqueId().toString());
            session.put("phase", "PREPARED");
            session.put("createdAt", System.currentTimeMillis());
            try {
                store.save(session);
            } catch (RuntimeException exception) {
                getLogger().log(Level.SEVERE, "Camera recovery ledger write failed; no camera assignment made."
                        + " session=" + session.get("id"), exception);
                operator.sendMessage("Could not persist the recovery session; the camera was not assigned.");
                return true;
            }
            boolean dispatched;
            try {
                dispatched = Bukkit.dispatchCommand(operator, "cam camera " + target.getName());
            } catch (RuntimeException exception) {
                getLogger().log(Level.SEVERE, "CameraOperator dispatch failed", exception);
                dispatched = false;
            }
            if (!dispatched) {
                restore(target, session, "dispatch-failed");
                operator.sendMessage("Camera assignment command was rejected; target state restored.");
                return true;
            }
            session.put("phase", "ACTIVE");
            store.save(session);
            getLogger().info("CAMERA_RECOVERY_START session=" + session.get("id")
                    + " operator=" + session.get("operator")
                    + " target=" + session.get("target"));
            operator.sendMessage("Recovery session started: " + session.get("id"));
            return true;
        }
        operator.sendMessage("Usage: /camera-recovery <start <target>|clear|status>");
        return true;
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        UUID departed = event.getPlayer().getUniqueId();
        getLogger().info("CAMERA_RECOVERY_QUIT player=" + departed + " name=" + event.getPlayer().getName());
        Map<String, Object> operated = store.byOperator(departed);
        getLogger().info("CAMERA_RECOVERY_QUIT_LOOKUP player=" + departed
                + " operatorSession=" + (operated == null ? "none" : operated.get("id") + "/" + operated.get("phase"))
                + " ledgerSessions=" + store.sessions().size());
        if (operated != null) {
            // Ask CameraOperator to release its own camera assignment while the operator is still connected.
            releaseUpstream(event.getPlayer(), operated, "operator-quit");
            Player target = playerOf(operated.get("target"));
            getLogger().info("CAMERA_RECOVERY_QUIT_TARGET session=" + operated.get("id") + " online=" + (target != null));
            if (target != null) restore(target, operated, "operator-quit");
            else {
                operated.put("phase", "RECOVERY_PENDING");
                store.save(operated);
            }
        }
        Map<String, Object> targeted = store.byTarget(departed);
        if (targeted != null) {
            targeted.put("phase", "RECOVERY_PENDING");
            store.save(targeted);
            getLogger().info("CAMERA_RECOVERY_TARGET_OFFLINE session=" + targeted.get("id")
                    + " target=" + departed + " phase=RECOVERY_PENDING");
        }
    }

    /**
     * A camera player can die (a command such as {@code /kill} ignores spectator invulnerability). The respawn
     * event is the only place where that is observable, and the recovery deliberately restores control state
     * only: the death penalty and the respawn point stay in effect (ADR-0003 option B).
     */
    @EventHandler
    public void onRespawn(PlayerRespawnEvent event) {
        Player player = event.getPlayer();
        Map<String, Object> session = store.byTarget(player.getUniqueId());
        if (session == null) return;
        Location respawn = event.getRespawnLocation().clone();
        getLogger().info("CAMERA_RECOVERY_RESPAWN target=" + player.getUniqueId()
                + " session=" + session.get("id")
                + " phase=" + session.get("phase")
                + " respawn=" + formatLocation(respawn));
        // Let the client finish the respawn before changing mode and visibility.
        Bukkit.getScheduler().runTask(this, () -> recoverAfterRespawn(player, respawn));
    }

    private void recoverAfterRespawn(Player target, Location respawn) {
        Map<String, Object> session = store.byTarget(target.getUniqueId());
        if (session == null) {
            getLogger().info("CAMERA_RECOVERY_RESPAWN_SKIPPED target=" + target.getUniqueId() + " reason=no-pending-session");
            return;
        }
        if ("RESTORED".equals(session.get("phase"))) {
            getLogger().info("CAMERA_RECOVERY_RESPAWN_SKIPPED session=" + session.get("id") + " reason=already-restored");
            return;
        }
        if (!target.isOnline()) {
            getLogger().info("CAMERA_RECOVERY_RESPAWN_SKIPPED session=" + session.get("id") + " reason=target-offline");
            return;
        }
        Player operator = playerOf(session.get("operator"));
        if (operator != null) releaseUpstream(operator, session, "target-respawn");
        else getLogger().warning("CAMERA_RECOVERY_RESPAWN_UPSTREAM_SKIPPED session=" + session.get("id")
                + " reason=operator-offline");
        getLogger().info("CAMERA_RECOVERY_RESTORE_START session=" + session.get("id")
                + " target=" + target.getUniqueId() + " reason=target-respawn scope=control-state");
        try {
            PlayerSnapshot.restoreControlState(this, target, session);
            // Keep the respawn point instead of rolling the position back to the pre-death snapshot.
            if (respawn.getWorld() != null && respawn.distanceSquared(target.getLocation()) > 0.05) {
                target.teleport(respawn);
            }
            List<String> mismatches = PlayerSnapshot.verifyControlState(session, target);
            getLogger().info("CAMERA_RECOVERY_VERIFY session=" + session.get("id")
                    + " reason=target-respawn scope=control-state"
                    + " match=" + mismatches.isEmpty()
                    + " gameMode=" + target.getGameMode()
                    + " expectedGameMode=" + session.get("gameMode")
                    + " invisible=" + target.isInvisible()
                    + " collidable=" + target.isCollidable()
                    + " gravity=" + target.hasGravity()
                    + " allowFlight=" + target.getAllowFlight()
                    + " pos=" + formatLocation(target.getLocation())
                    + " mismatch=" + (mismatches.isEmpty() ? "none" : String.join(",", mismatches)));
            if (!mismatches.isEmpty()) {
                throw new IllegalStateException("post-respawn verification failed: " + String.join(",", mismatches));
            }
            session.put("phase", "RESTORED");
            session.put("respawnedAt", System.currentTimeMillis());
            session.put("restoreReason", "target-respawn");
            store.save(session);
            target.sendMessage("Camera recovery restored your player mode after respawn.");
            getLogger().info("CAMERA_RECOVERY_RESTORED session=" + session.get("id")
                    + " target=" + target.getUniqueId() + " reason=target-respawn scope=control-state");
        } catch (RuntimeException exception) {
            session.put("phase", "RECOVERY_PENDING");
            store.save(session);
            getLogger().log(Level.SEVERE, "Camera respawn recovery failed; session retained for retry."
                    + " session=" + session.get("id"), exception);
        }
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        Player player = event.getPlayer();
        if (store.byTarget(player.getUniqueId()) == null) return;
        Bukkit.getScheduler().runTaskLater(this, () -> {
            Map<String, Object> current = store.byTarget(player.getUniqueId());
            if (current != null && player.isOnline()) restore(player, current, "target-rejoin");
        }, 1L);
    }

    private boolean handleOptOut(Player sender, String[] args, boolean optedOut) {
        String action = optedOut ? "optout" : "optin";
        Player subject = sender;
        if (args.length >= 2) {
            if (!sender.hasPermission(PERMISSION)) {
                sender.sendMessage("You do not have permission to change another player's setting.");
                return true;
            }
            subject = Bukkit.getPlayerExact(args[1]);
            if (subject == null) {
                sender.sendMessage("Target must be online.");
                return true;
            }
        } else if (!sender.hasPermission(OPT_OUT_PERMISSION)) {
            sender.sendMessage("You do not have permission.");
            return true;
        }
        String by = subject.equals(sender) ? OptOutRegistry.SOURCE_SELF : sender.getUniqueId().toString();
        optOut.setOptedOut(subject.getUniqueId(), subject.getName(), optedOut, by);
        String source = optOut.sourceOf(subject.getUniqueId(), subject.getName());
        subject.sendMessage(optedOut
                ? "You will no longer be used as a camera player."
                : "You can be used as a camera player again.");
        if (!subject.equals(sender)) {
            sender.sendMessage("Camera observation " + action + " for " + subject.getName()
                    + (source == null ? " cleared." : " stored (source=" + source + ")."));
        }
        if (optedOut) endSessionForOptOut(subject);
        return true;
    }

    /** A player opting out while acting as the camera player must be released immediately (ADR-0004). */
    private void endSessionForOptOut(Player target) {
        Map<String, Object> session = store.byTarget(target.getUniqueId());
        if (session == null) return;
        getLogger().info("CAMERA_RECOVERY_OPTOUT_ENDS_SESSION session=" + session.get("id")
                + " target=" + target.getUniqueId());
        Player operator = playerOf(session.get("operator"));
        if (operator != null) releaseUpstream(operator, session, "target-optout");
        else getLogger().warning("CAMERA_RECOVERY_OPTOUT_UPSTREAM_SKIPPED session=" + session.get("id")
                + " reason=operator-offline");
        restore(target, session, "target-optout");
    }

    private void restore(Player target, Map<String, Object> session, String reason) {
        if ("RESTORED".equals(session.get("phase"))) {
            getLogger().info("CAMERA_RECOVERY_RESTORE_SKIPPED session=" + session.get("id")
                    + " reason=already-restored trigger=" + reason);
            return;
        }
        getLogger().info("CAMERA_RECOVERY_RESTORE_START session=" + session.get("id")
                + " target=" + target.getUniqueId() + " reason=" + reason);
        try {
            PlayerSnapshot.restore(this, target, session);
            List<String> mismatches = PlayerSnapshot.verify(this, target, session);
            getLogger().info("CAMERA_RECOVERY_VERIFY session=" + session.get("id")
                    + " reason=" + reason
                    + " match=" + mismatches.isEmpty()
                    + " gameMode=" + target.getGameMode()
                    + " expectedGameMode=" + session.get("gameMode")
                    + " world=" + target.getWorld().getName()
                    + " pos=" + formatLocation(target.getLocation())
                    + " invisible=" + target.isInvisible()
                    + " health=" + target.getHealth()
                    + " food=" + target.getFoodLevel()
                    + " level=" + target.getLevel()
                    + " mismatch=" + (mismatches.isEmpty() ? "none" : String.join(",", mismatches)));
            if (!mismatches.isEmpty()) {
                throw new IllegalStateException("post-restore verification failed: " + String.join(",", mismatches));
            }
            session.put("phase", "RESTORED");
            session.put("restoredAt", System.currentTimeMillis());
            session.put("restoreReason", reason);
            store.save(session);
            target.sendMessage("Camera recovery restored your original player state.");
            getLogger().info("CAMERA_RECOVERY_RESTORED session=" + session.get("id")
                    + " target=" + target.getUniqueId() + " reason=" + reason);
        } catch (RuntimeException exception) {
            session.put("phase", "RECOVERY_PENDING");
            store.save(session);
            getLogger().log(Level.SEVERE, "Camera target restore failed; session retained for retry."
                    + " session=" + session.get("id") + " reason=" + reason, exception);
        }
    }

    /**
     * Releases CameraOperator's own camera assignment through its documented command path. CameraOperator
     * 2.1.1 only clears the operator on operator quit, so without this call the camera player stays assigned
     * (spectator mode, hidden from everyone) until a later assignment happens to release it.
     */
    private void releaseUpstream(Player operator, Map<String, Object> session, String reason) {
        boolean dispatched = false;
        try {
            dispatched = Bukkit.dispatchCommand(operator, "cam camera clear");
        } catch (RuntimeException exception) {
            getLogger().log(Level.SEVERE, "CameraOperator release dispatch failed session=" + session.get("id"), exception);
        }
        getLogger().info("CAMERA_RECOVERY_RELEASE_DISPATCH session=" + session.get("id")
                + " reason=" + reason + " dispatched=" + dispatched);
    }

    private Map<String, Object> activeSession() {
        for (Map<String, Object> session : store.sessions()) {
            if (!"RESTORED".equals(session.get("phase"))) return session;
        }
        return null;
    }

    private static String formatLocation(org.bukkit.Location location) {
        return String.format(java.util.Locale.ROOT, "%.2f,%.2f,%.2f", location.getX(), location.getY(), location.getZ());
    }

    private static Player playerOf(Object rawUuid) {
        if (rawUuid == null) return null;
        try {
            return Bukkit.getPlayer(UUID.fromString(String.valueOf(rawUuid).trim()));
        } catch (IllegalArgumentException exception) {
            return null;
        }
    }
}
