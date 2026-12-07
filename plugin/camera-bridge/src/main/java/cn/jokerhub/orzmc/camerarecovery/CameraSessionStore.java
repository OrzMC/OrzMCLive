package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class CameraSessionStore {
    private final JavaPlugin plugin;
    private final File file;
    private YamlConfiguration yaml;

    CameraSessionStore(JavaPlugin plugin) {
        this.plugin = plugin;
        this.file = new File(plugin.getDataFolder(), "sessions.yml");
        reload();
    }

    synchronized void reload() {
        if (!plugin.getDataFolder().exists()) plugin.getDataFolder().mkdirs();
        yaml = YamlConfiguration.loadConfiguration(file);
    }

    synchronized void save(Map<String, Object> session) {
        String id = (String) session.get("id");
        yaml.set("sessions." + id, session);
        persist();
    }

    synchronized List<Map<String, Object>> sessions() {
        List<Map<String, Object>> result = new ArrayList<>();
        ConfigurationSection section = yaml.getConfigurationSection("sessions");
        if (section == null) return result;
        for (String key : section.getKeys(false)) {
            ConfigurationSection row = section.getConfigurationSection(key);
            if (row != null) result.add(row.getValues(false));
        }
        return result;
    }

    synchronized Map<String, Object> byOperator(UUID uuid) {
        return find("operator", uuid);
    }

    synchronized Map<String, Object> byTarget(UUID uuid) {
        return find("target", uuid);
    }

    private Map<String, Object> find(String field, UUID uuid) {
        for (Map<String, Object> session : sessions()) {
            if (uuid.toString().equals(session.get(field))
                    && !"RESTORED".equals(session.get("phase"))) return session;
        }
        return null;
    }

    private void persist() {
        try {
            yaml.save(file);
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to persist camera recovery session ledger", exception);
        }
    }
}