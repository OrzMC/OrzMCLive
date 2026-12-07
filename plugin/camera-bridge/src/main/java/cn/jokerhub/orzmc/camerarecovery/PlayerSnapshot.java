package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.bukkit.inventory.PlayerInventory;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.bukkit.util.Vector;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class PlayerSnapshot {
    private PlayerSnapshot() {}

    static Map<String, Object> capture(Player operator, Player target) {
        Map<String, Object> data = new HashMap<>();
        data.put("location", target.getLocation().clone());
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
        data.put("velocity", target.getVelocity().clone());
        PlayerInventory inventory = target.getInventory();
        data.put("inventory", inventory.getContents());
        data.put("armor", inventory.getArmorContents());
        data.put("offhand", inventory.getItemInOffHand());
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

    @SuppressWarnings("unchecked")
    static void restore(CameraRecoveryPlugin plugin, Player target, Map<String, Object> data) {
        Location saved = (Location) data.get("location");
        World world = saved.getWorld() == null ? null : Bukkit.getWorld(saved.getWorld().getUID());
        if (world != null) {
            saved.setWorld(world);
            target.teleport(saved);
        }
        target.setGameMode(GameMode.valueOf((String) data.get("gameMode")));
        target.setAllowFlight((Boolean) data.get("allowFlight"));
        target.setFlying(false);
        target.setInvulnerable((Boolean) data.get("invulnerable"));
        target.setCollidable((Boolean) data.get("collidable"));
        target.setGravity((Boolean) data.get("gravity"));
        target.setInvisible((Boolean) data.get("invisible"));
        target.setFoodLevel((Integer) data.get("food"));
        target.setSaturation(((Number) data.get("saturation")).floatValue());
        target.setExhaustion(((Number) data.get("exhaustion")).floatValue());
        target.setLevel((Integer) data.get("level"));
        target.setExp(((Number) data.get("exp")).floatValue());
        target.setTotalExperience((Integer) data.get("totalExperience"));
        target.setFireTicks((Integer) data.get("fireTicks"));
        target.setFallDistance(((Number) data.get("fallDistance")).floatValue());
        target.setVelocity((Vector) data.get("velocity"));
        PlayerInventory inventory = target.getInventory();
        inventory.setContents((org.bukkit.inventory.ItemStack[]) data.get("inventory"));
        inventory.setArmorContents((org.bukkit.inventory.ItemStack[]) data.get("armor"));
        inventory.setItemInOffHand((org.bukkit.inventory.ItemStack) data.get("offhand"));
        for (PotionEffect effect : target.getActivePotionEffects()) target.removePotionEffect(effect.getType());
        for (Map<String, Object> row : (List<Map<String, Object>>) data.get("effects")) {
            NamespacedKey key = NamespacedKey.fromString((String) row.get("type"));
            PotionEffectType type = key == null ? null : RegistryAccess.effect(key);
            if (type != null) {
                target.addPotionEffect(new PotionEffect(type,
                        (Integer) row.get("duration"),
                        (Integer) row.get("amplifier"),
                        (Boolean) row.get("ambient"),
                        (Boolean) row.get("particles"),
                        (Boolean) row.get("icon")));
            }
        }
        double maxHealth = target.getAttribute(org.bukkit.attribute.Attribute.MAX_HEALTH).getValue();
        target.setHealth(Math.max(0.1, Math.min(((Number) data.get("health")).doubleValue(), maxHealth)));
        target.setFlying((Boolean) data.get("flying") && target.getAllowFlight());
        // Remove only CameraOperator's own hide-player state.
        org.bukkit.plugin.Plugin camera = Bukkit.getPluginManager().getPlugin("CameraOperator");
        if (camera != null) {
            for (Player viewer : Bukkit.getOnlinePlayers()) viewer.showPlayer(camera, target);
        }
    }

    private static final class RegistryAccess {
        static PotionEffectType effect(NamespacedKey key) {
            return Bukkit.getRegistry(PotionEffectType.class).get(key);
        }
    }
}