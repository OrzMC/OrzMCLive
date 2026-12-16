package cn.jokerhub.orzmc.permissionfixture;

import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.permissions.PermissionAttachment;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * TEST ONLY. Grants a fixed permission set to named players so the isolated Paper job can prove that a
 * non-OP operator works with exactly the documented permissions.
 *
 * <p>It exists because CameraOperator 2.1.1 declares {@code cameraoperator.admin} as {@code default: op},
 * which makes "no OP" impossible to verify with OP accounts. This plugin must never be installed on a real
 * server: it bypasses the normal permission source of truth.
 */
public final class PermissionFixturePlugin extends JavaPlugin implements Listener {
    private final Map<String, List<String>> grants = new LinkedHashMap<>();

    @Override
    public void onEnable() {
        saveDefaultConfig();
        ConfigurationSection section = getConfig().getConfigurationSection("grants");
        if (section != null) {
            for (String player : section.getKeys(false)) {
                grants.put(player.toLowerCase(Locale.ROOT), new ArrayList<>(getConfig().getStringList("grants." + player)));
            }
        }
        getServer().getPluginManager().registerEvents(this, this);
        for (Player online : Bukkit.getOnlinePlayers()) apply(online);
        getLogger().warning("TEST ONLY: granting configured permissions from config.yml."
                + " Never install this plugin on a production server.");
        getLogger().info("OrzMCPermissionFixture enabled; configured players=" + grants.keySet());
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (args.length != 2 || !args[0].equalsIgnoreCase("apply")) {
            sender.sendMessage("Usage: /permissionfixture apply <player>");
            return true;
        }
        Player player = Bukkit.getPlayerExact(args[1]);
        if (player == null) {
            sender.sendMessage("Player must be online.");
            return true;
        }
        apply(player);
        sender.sendMessage("Applied permission fixture grants to " + player.getName() + ".");
        return true;
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        apply(event.getPlayer());
    }

    private void apply(Player player) {
        List<String> permissions = grants.get(player.getName().toLowerCase(Locale.ROOT));
        if (permissions == null || permissions.isEmpty()) {
            getLogger().info("PERMISSION_FIXTURE_NO_GRANT player=" + player.getName());
            return;
        }
        PermissionAttachment attachment = player.addAttachment(this);
        for (String permission : permissions) attachment.setPermission(permission, true);
        player.recalculatePermissions();
        getLogger().info("PERMISSION_FIXTURE_GRANTED player=" + player.getName()
                + " op=" + player.isOp()
                + " perms=" + String.join(",", permissions)
                + " cameraoperator.admin=" + player.hasPermission("cameraoperator.admin")
                + " orzmc.camera.manage=" + player.hasPermission("orzmc.camera.manage"));
    }
}
