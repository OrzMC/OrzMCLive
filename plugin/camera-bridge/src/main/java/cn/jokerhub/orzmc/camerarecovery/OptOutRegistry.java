package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Privacy exit state. Two sources are combined (ADR-0004 option C):
 *
 * <ul>
 *   <li>an administrator list in {@code config.yml} ({@code optout.uuids} / {@code optout.names}), which also
 *       covers players who are offline;</li>
 *   <li>a self-service state written by {@code /camera-recovery optout|optin} into {@code optout.yml}.</li>
 * </ul>
 *
 * <p>Rows are stored as scalar keys only, never as raw maps, to avoid the in-memory section mismatch that
 * broke the session ledger.
 */
final class OptOutRegistry {
    static final String SOURCE_CONFIG = "config";
    static final String SOURCE_SELF = "self";
    static final String SOURCE_ADMIN = "admin";

    private final File file;
    private final Logger logger;
    private final YamlConfiguration yaml;
    private final Map<UUID, Row> rows = new LinkedHashMap<>();
    private final Set<UUID> configUuids = new LinkedHashSet<>();
    private final Set<String> configNames = new LinkedHashSet<>();

    private record Row(String name, long at, String by) {}

    OptOutRegistry(JavaPlugin plugin) {
        this.file = new File(plugin.getDataFolder(), "optout.yml");
        this.logger = plugin.getLogger();
        plugin.saveDefaultConfig();
        ConfigurationSection section = plugin.getConfig().getConfigurationSection("optout");
        if (section != null) {
            for (String raw : section.getStringList("uuids")) {
                try {
                    configUuids.add(UUID.fromString(raw.trim()));
                } catch (IllegalArgumentException exception) {
                    logger.warning("CAMERA_RECOVERY_OPTOUT_CONFIG_INVALID_UUID value=" + raw);
                }
            }
            for (String raw : section.getStringList("names")) {
                if (!raw.isBlank()) configNames.add(raw.trim().toLowerCase(Locale.ROOT));
            }
        }
        this.yaml = YamlConfiguration.loadConfiguration(file);
        loadRows();
        logger.info("CAMERA_RECOVERY_OPTOUT_READY path=" + file.getAbsolutePath()
                + " selfRows=" + rows.size()
                + " configUuids=" + configUuids.size()
                + " configNames=" + configNames.size());
    }

    private void loadRows() {
        ConfigurationSection section = yaml.getConfigurationSection("optedOut");
        if (section == null) return;
        for (String key : section.getKeys(false)) {
            UUID uuid;
            try {
                uuid = UUID.fromString(key);
            } catch (IllegalArgumentException exception) {
                logger.warning("CAMERA_RECOVERY_OPTOUT_ROW_UNREADABLE key=" + key);
                continue;
            }
            String name = section.getString(key + ".name", "");
            rows.put(uuid, new Row(name, section.getLong(key + ".at", 0L), section.getString(key + ".by", SOURCE_SELF)));
        }
    }

    /** Returns the source that excludes the player ({@code config}/{@code self}/{@code admin}), or null. */
    synchronized String sourceOf(UUID uuid, String name) {
        if (uuid != null && configUuids.contains(uuid)) return SOURCE_CONFIG;
        if (name != null && configNames.contains(name.toLowerCase(Locale.ROOT))) return SOURCE_CONFIG;
        if (uuid == null) return null;
        Row row = rows.get(uuid);
        return row == null ? null : row.by();
    }

    synchronized boolean isOptedOut(UUID uuid, String name) {
        return sourceOf(uuid, name) != null;
    }

    synchronized boolean setOptedOut(UUID uuid, String name, boolean optedOut, String by) {
        boolean changed;
        if (optedOut) {
            Row previous = rows.put(uuid, new Row(name == null ? "" : name, System.currentTimeMillis(), by));
            changed = previous == null;
            yaml.set("optedOut." + uuid + ".name", name == null ? "" : name);
            yaml.set("optedOut." + uuid + ".at", System.currentTimeMillis());
            yaml.set("optedOut." + uuid + ".by", by);
        } else {
            changed = rows.remove(uuid) != null;
            yaml.set("optedOut." + uuid, null);
        }
        persist();
        logger.info("CAMERA_RECOVERY_OPTOUT_CHANGED target=" + uuid
                + " name=" + (name == null ? "" : name)
                + " optedOut=" + optedOut
                + " by=" + by
                + " changed=" + changed
                + " effective=" + isOptedOut(uuid, name));
        return changed;
    }

    synchronized List<String> describe(UUID uuid, String name) {
        List<String> lines = new ArrayList<>();
        for (UUID configured : configUuids) {
            lines.add(configured + " source=config");
        }
        for (String configured : configNames) {
            lines.add(configured + " source=config-by-name");
        }
        for (Map.Entry<UUID, Row> entry : rows.entrySet()) {
            Row row = entry.getValue();
            lines.add(entry.getKey() + " source=" + row.by() + " name=" + row.name());
        }
        return lines;
    }

    File file() {
        return file;
    }

    private void persist() {
        try {
            yaml.save(file);
        } catch (IOException exception) {
            logger.log(Level.SEVERE, "Unable to persist camera opt-out state to " + file.getAbsolutePath(), exception);
        }
    }
}
