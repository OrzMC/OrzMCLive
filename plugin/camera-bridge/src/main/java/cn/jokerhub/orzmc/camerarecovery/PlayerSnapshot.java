package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.bukkit.util.Vector;

import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Captures and restores the camera player's own player state.
 *
 * <p>{@link #capture} stores only primitives, lists and Base64 item blobs, so the ledger always deserializes
 * without touching the world or item registries. A missing world or an unreadable item can therefore never
 * break ledger loading; it only degrades a single restore field.
 *
 * <p>{@link #restore} still accepts the earlier object-shaped values ({@link Location}, {@link Vector},
 * {@code ItemStack[]}) so that rows written by older adapter builds stay recoverable.
 */
final class PlayerSnapshot {
    static final int SCHEMA_VERSION = 2;

    private PlayerSnapshot() {}

    static Map<String, Object> capture(Player operator, Player target) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("snapshotVersion", SCHEMA_VERSION);
        data.put("location", location(target.getLocation()));
        data.put("gameMode", target.getGameMode().name());
        data.put("allowFlight", target.getAllowFlight());
        data.put("flying", target.isFlying());
        data.put("invulnerable", target.isInvulnerable());
        data.put("collidable", target.isCollidable());
        data.put("gravity", target.hasGravity());
        data.put("invisible", target.isInvisible());
        data.put("health", target.getHealth());
        data.put("food", target.getFoodLevel());
        data.put("saturation", target.getSaturation());
        data.put("exhaustion", target.getExhaustion());
        data.put("level", target.getLevel());
        data.put("exp", target.getExp());
        data.put("totalExperience", target.getTotalExperience());
        data.put("fireTicks", target.getFireTicks());
        data.put("fallDistance", target.getFallDistance());
        Vector velocity = target.getVelocity();
        data.put("velocity", vector(velocity));
        PlayerInventory inventory = target.getInventory();
        data.put("inventory", itemsBlob(inventory.getContents()));
        data.put("armor", itemsBlob(inventory.getArmorContents()));
        data.put("offhand", itemBlob(inventory.getItemInOffHand()));
        List<Map<String, Object>> effects = new ArrayList<>();
        for (PotionEffect effect : target.getActivePotionEffects()) {
            Map<String, Object> row = new HashMap<>();
            row.put("type", effect.getType().getKey().toString());
            row.put("duration", effect.getDuration());
            row.put("amplifier", effect.getAmplifier());
            row.put("ambient", effect.isAmbient());
            row.put("particles", effect.hasParticles());
            row.put("icon", effect.hasIcon());
            effects.add(row);
        }
        data.put("effects", effects);
        return data;
    }

    static void restore(CameraRecoveryPlugin plugin, Player target, Map<String, Object> data) {
        String session = String.valueOf(data.get("id"));
        Location saved = locationOf(plugin, session, data.get("location"));
        if (saved != null) {
            target.teleport(saved);
        }
        GameMode gameMode = gameModeOf(data.get("gameMode"));
        if (gameMode != null) target.setGameMode(gameMode);
        target.setAllowFlight(asBoolean(data.get("allowFlight"), false));
        target.setFlying(false);
        target.setInvulnerable(asBoolean(data.get("invulnerable"), false));
        target.setCollidable(asBoolean(data.get("collidable"), true));
        target.setGravity(asBoolean(data.get("gravity"), true));
        target.setInvisible(asBoolean(data.get("invisible"), false));
        target.setFoodLevel(asInt(data.get("food"), 20));
        target.setSaturation((float) asDouble(data.get("saturation"), 5.0));
        target.setExhaustion((float) asDouble(data.get("exhaustion"), 0.0));
        target.setLevel(asInt(data.get("level"), 0));
        target.setExp((float) asDouble(data.get("exp"), 0.0));
        target.setTotalExperience(asInt(data.get("totalExperience"), 0));
        target.setFireTicks(asInt(data.get("fireTicks"), 0));
        target.setFallDistance((float) asDouble(data.get("fallDistance"), 0.0));
        Vector velocity = vectorOf(data.get("velocity"));
        if (velocity != null) target.setVelocity(velocity);

        PlayerInventory inventory = target.getInventory();
        ItemStack[] contents = itemsOf(plugin, session, "inventory", data.get("inventory"));
        ItemStack[] armor = itemsOf(plugin, session, "armor", data.get("armor"));
        if (contents != null || armor != null) inventory.clear();
        if (contents != null) inventory.setContents(contents);
        if (armor != null) inventory.setArmorContents(armor);
        ItemStack offhand = itemOf(plugin, session, data.get("offhand"));
        if (offhand != null) inventory.setItemInOffHand(offhand);

        for (PotionEffect effect : target.getActivePotionEffects()) target.removePotionEffect(effect.getType());
        for (Map<String, Object> row : effectRows(data.get("effects"))) {
            NamespacedKey key = NamespacedKey.fromString(String.valueOf(row.get("type")));
            PotionEffectType type = key == null ? null : Bukkit.getRegistry(PotionEffectType.class).get(key);
            if (type == null) {
                plugin.getLogger().warning("CAMERA_RECOVERY_RESTORE_EFFECT_UNKNOWN session=" + session
                        + " type=" + row.get("type"));
                continue;
            }
            target.addPotionEffect(new PotionEffect(type,
                    asInt(row.get("duration"), 1),
                    asInt(row.get("amplifier"), 0),
                    asBoolean(row.get("ambient"), false),
                    asBoolean(row.get("particles"), true),
                    asBoolean(row.get("icon"), true)));
        }

        double health = asDouble(data.get("health"), target.getHealth());
        AttributeInstance maxHealth = target.getAttribute(Attribute.MAX_HEALTH);
        double upperBound = maxHealth == null ? health : maxHealth.getValue();
        target.setHealth(Math.max(0.1, Math.min(health, upperBound)));

        target.setFlying(asBoolean(data.get("flying"), false) && target.getAllowFlight());
        showHiddenState(target);
    }

    /**
     * Restores only the state that decides whether the player can play normally again. Used after a respawn,
     * where the snapshot inventory, health, food, experience and position must not be rolled back: the death
     * penalty has to stay in effect and the player has to keep the respawn point.
     */
    static void restoreControlState(CameraRecoveryPlugin plugin, Player target, Map<String, Object> data) {
        GameMode gameMode = gameModeOf(data.get("gameMode"));
        if (gameMode != null) target.setGameMode(gameMode);
        target.setInvisible(asBoolean(data.get("invisible"), false));
        target.setCollidable(asBoolean(data.get("collidable"), true));
        target.setGravity(asBoolean(data.get("gravity"), true));
        target.setAllowFlight(asBoolean(data.get("allowFlight"), false));
        target.setFlying(false);
        target.setInvulnerable(asBoolean(data.get("invulnerable"), false));
        showHiddenState(target);
    }

    private static void showHiddenState(Player target) {
        // Remove only CameraOperator's own hide-player state.
        org.bukkit.plugin.Plugin camera = Bukkit.getPluginManager().getPlugin("CameraOperator");
        if (camera != null) {
            for (Player viewer : Bukkit.getOnlinePlayers()) viewer.showPlayer(camera, target);
        }
    }

    // --- verification ---------------------------------------------------------------------------------

    /**
     * Compares the live player against the stored snapshot and returns the names of the fields that do not
     * match. Used so that a restore failure keeps the session pending instead of silently marking it RESTORED.
     */
    static List<String> verify(CameraRecoveryPlugin plugin, Player target, Map<String, Object> data) {
        String session = String.valueOf(data.get("id"));
        List<String> mismatches = verifyControlState(data, target);
        if (target.getFoodLevel() != asInt(data.get("food"), 20)) mismatches.add("food");
        if (target.getLevel() != asInt(data.get("level"), 0)) mismatches.add("level");
        if (Math.abs(target.getHealth() - asDouble(data.get("health"), target.getHealth())) > 1.0E-6) {
            mismatches.add("health");
        }
        Location expected = locationOf(plugin, session, data.get("location"));
        if (expected != null) {
            if (!expected.getWorld().equals(target.getWorld())) mismatches.add("world");
            else if (expected.distanceSquared(target.getLocation()) > 0.05) mismatches.add("position");
        }
        if (mismatchBlob(data.get("inventory"), itemsBlob(target.getInventory().getContents()))) {
            mismatches.add("inventory");
        }
        if (mismatchBlob(data.get("armor"), itemsBlob(target.getInventory().getArmorContents()))) {
            mismatches.add("armor");
        }
        if (mismatchBlob(data.get("offhand"), itemBlob(target.getInventory().getItemInOffHand()))) {
            mismatches.add("offhand");
        }
        return mismatches;
    }

    /**
     * Compares only the control-state fields that a respawn recovery restores. Position, inventory, health,
     * food and experience are intentionally excluded so a death penalty is never rolled back.
     */
    static List<String> verifyControlState(Map<String, Object> data, Player target) {
        List<String> mismatches = new ArrayList<>();
        GameMode expectedMode = gameModeOf(data.get("gameMode"));
        if (expectedMode != null && target.getGameMode() != expectedMode) mismatches.add("gameMode");
        if (target.isInvisible() != asBoolean(data.get("invisible"), false)) mismatches.add("invisible");
        if (target.isCollidable() != asBoolean(data.get("collidable"), true)) mismatches.add("collidable");
        if (target.hasGravity() != asBoolean(data.get("gravity"), true)) mismatches.add("gravity");
        if (target.getAllowFlight() != asBoolean(data.get("allowFlight"), false)) mismatches.add("allowFlight");
        // Server join protection and respawn grace set invulnerable for a short window, so only a missing
        // granted flag is an error.
        if (asBoolean(data.get("invulnerable"), false) && !target.isInvulnerable()) mismatches.add("invulnerable");
        return mismatches;
    }

    private static boolean mismatchBlob(Object stored, String actual) {
        if (!(stored instanceof String blob)) return false;
        return !blob.equals(actual);
    }

    // --- persistence shapes ---------------------------------------------------------------------------

    private static Map<String, Object> location(Location location) {
        Map<String, Object> row = new LinkedHashMap<>();
        World world = location.getWorld();
        if (world != null) {
            row.put("world", world.getUID().toString());
            row.put("worldName", world.getName());
        }
        row.put("x", location.getX());
        row.put("y", location.getY());
        row.put("z", location.getZ());
        row.put("yaw", (double) location.getYaw());
        row.put("pitch", (double) location.getPitch());
        return row;
    }

    private static Map<String, Object> vector(Vector vector) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("x", vector.getX());
        row.put("y", vector.getY());
        row.put("z", vector.getZ());
        return row;
    }

    private static String itemsBlob(ItemStack[] items) {
        if (items == null || items.length == 0) return "";
        return Base64.getEncoder().encodeToString(ItemStack.serializeItemsAsBytes(items));
    }

    private static String itemBlob(ItemStack item) {
        // Paper rejects empty stacks in serializeAsBytes, and air is the normal off-hand value.
        if (item == null || item.getType().isAir()) return "";
        return Base64.getEncoder().encodeToString(item.serializeAsBytes());
    }

    // --- tolerant readers -----------------------------------------------------------------------------

    private static Location locationOf(CameraRecoveryPlugin plugin, String session, Object raw) {
        if (raw instanceof Location location) {
            return resolveWorld(plugin, session, location);
        }
        if (!(raw instanceof Map<?, ?> row)) return null;
        String worldName = row.get("worldName") == null ? null : String.valueOf(row.get("worldName"));
        String worldId = row.get("world") == null ? null : String.valueOf(row.get("world"));
        World world = null;
        if (worldId != null) {
            try {
                world = Bukkit.getWorld(UUID.fromString(worldId));
            } catch (IllegalArgumentException ignored) {
                // published by an older build with a name in the world field
                world = Bukkit.getWorld(worldId);
            }
        }
        if (world == null && worldName != null) world = Bukkit.getWorld(worldName);
        if (world == null) {
            plugin.getLogger().warning("CAMERA_RECOVERY_RESTORE_WORLD_MISSING session=" + session
                    + " world=" + worldName + " worldId=" + worldId + "; position not restored");
            return null;
        }
        return new Location(world,
                asDouble(row.get("x"), 0.0),
                asDouble(row.get("y"), 0.0),
                asDouble(row.get("z"), 0.0),
                (float) asDouble(row.get("yaw"), 0.0),
                (float) asDouble(row.get("pitch"), 0.0));
    }

    private static Location resolveWorld(CameraRecoveryPlugin plugin, String session, Location location) {
        if (location.getWorld() == null) return null;
        World world = Bukkit.getWorld(location.getWorld().getUID());
        if (world == null) world = Bukkit.getWorld(location.getWorld().getName());
        if (world == null) {
            plugin.getLogger().warning("CAMERA_RECOVERY_RESTORE_WORLD_MISSING session=" + session
                    + " world=" + location.getWorld().getName() + "; position not restored");
            return null;
        }
        Location copy = location.clone();
        copy.setWorld(world);
        return copy;
    }

    private static Vector vectorOf(Object raw) {
        if (raw instanceof Vector vector) return vector.clone();
        if (!(raw instanceof Map<?, ?> row)) return null;
        return new Vector(asDouble(row.get("x"), 0.0), asDouble(row.get("y"), 0.0), asDouble(row.get("z"), 0.0));
    }

    private static ItemStack[] itemsOf(CameraRecoveryPlugin plugin, String session, String field, Object raw) {
        if (raw instanceof ItemStack[] items) return items.clone();
        if (raw instanceof List<?> list) {
            ItemStack[] items = new ItemStack[list.size()];
            for (int index = 0; index < list.size(); index++) {
                items[index] = list.get(index) instanceof ItemStack item ? item : null;
            }
            return items;
        }
        if (!(raw instanceof String blob)) return null;
        if (blob.isBlank()) return new ItemStack[0];
        try {
            return ItemStack.deserializeItemsFromBytes(Base64.getDecoder().decode(blob));
        } catch (RuntimeException exception) {
            plugin.getLogger().warning("CAMERA_RECOVERY_RESTORE_ITEMS_UNREADABLE session=" + session
                    + " field=" + field + " error=" + exception.getMessage());
            return null;
        }
    }

    private static ItemStack itemOf(CameraRecoveryPlugin plugin, String session, Object raw) {
        if (raw instanceof ItemStack item) return item;
        if (!(raw instanceof String blob) || blob.isBlank()) return null;
        try {
            return ItemStack.deserializeBytes(Base64.getDecoder().decode(blob));
        } catch (RuntimeException exception) {
            plugin.getLogger().warning("CAMERA_RECOVERY_RESTORE_ITEMS_UNREADABLE session=" + session
                    + " field=offhand error=" + exception.getMessage());
            return null;
        }
    }

    private static List<Map<String, Object>> effectRows(Object raw) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return rows;
        for (Object element : list) {
            if (!(element instanceof Map<?, ?> map)) continue;
            Map<String, Object> row = new HashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() != null) row.put(String.valueOf(entry.getKey()), entry.getValue());
            }
            rows.add(row);
        }
        return rows;
    }

    private static GameMode gameModeOf(Object raw) {
        if (raw == null) return null;
        String name = String.valueOf(raw).trim();
        for (GameMode mode : GameMode.values()) {
            if (mode.name().equalsIgnoreCase(name)) return mode;
        }
        return null;
    }

    private static boolean asBoolean(Object raw, boolean fallback) {
        if (raw instanceof Boolean value) return value;
        if (raw instanceof String text) {
            if (text.equalsIgnoreCase("true")) return true;
            if (text.equalsIgnoreCase("false")) return false;
        }
        return fallback;
    }

    private static int asInt(Object raw, int fallback) {
        return raw instanceof Number number ? number.intValue() : fallback;
    }

    private static double asDouble(Object raw, double fallback) {
        return raw instanceof Number number ? number.doubleValue() : fallback;
    }
}
