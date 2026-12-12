package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Durable session ledger for the recovery adapter.
 *
 * <p>Rows are always written as explicit {@link ConfigurationSection}s. {@link YamlConfiguration#set}
 * stores a raw {@link Map} verbatim, and such a value is invisible to
 * {@link ConfigurationSection#getConfigurationSection} until the file is reloaded from disk. Keeping the
 * in-memory tree in the same shape as the on-disk tree is therefore required for {@link #byOperator} and
 * {@link #byTarget} to work right after a write (regression: Run #47790573291, {@code operatorSession=none}).
 *
 * <p>Reads additionally accept raw map rows and raw arrays so that legacy or hand-edited ledgers remain
 * readable, but new writes never depend on that tolerance.
 */
final class CameraSessionStore {
    static final String ROOT_KEY = "sessions";

    private final File dataFolder;
    private final File file;
    private final Logger logger;
    private YamlConfiguration yaml;
    private boolean degraded;

    CameraSessionStore(JavaPlugin plugin) {
        this(plugin.getDataFolder(), plugin.getLogger());
    }

    CameraSessionStore(File dataFolder, Logger logger) {
        this.dataFolder = dataFolder;
        this.file = new File(dataFolder, "sessions.yml");
        this.logger = logger;
        reload();
    }

    File file() {
        return file;
    }

    /**
     * Re-reads the ledger from disk. An unreadable ledger is never overwritten: writes are refused while
     * {@link #degraded()} is true so that a deserialization failure cannot silently destroy recovery data.
     */
    synchronized void reload() {
        if (!dataFolder.exists() && !dataFolder.mkdirs()) {
            logger.warning("CAMERA_RECOVERY_LEDGER_MKDIR_FAILED path=" + dataFolder.getAbsolutePath());
        }
        try {
            yaml = YamlConfiguration.loadConfiguration(file);
            degraded = false;
        } catch (RuntimeException exception) {
            yaml = new YamlConfiguration();
            degraded = true;
            logger.log(Level.SEVERE, "CAMERA_RECOVERY_LEDGER_LOAD_FAILED path=" + file.getAbsolutePath()
                    + " writesDisabled=true", exception);
        }
        logger.info("CAMERA_RECOVERY_LEDGER_READY path=" + file.getAbsolutePath()
                + " exists=" + file.isFile()
                + " sessions=" + sessions().size()
                + " degraded=" + degraded);
    }

    synchronized boolean degraded() {
        return degraded;
    }

    synchronized void save(Map<String, Object> session) {
        Object rawId = session.get("id");
        if (!(rawId instanceof String id) || id.isBlank()) {
            throw new IllegalArgumentException("Camera recovery session requires a non-blank string id");
        }
        if (degraded) {
            throw new IllegalStateException("Camera recovery ledger is unreadable; refusing to overwrite "
                    + file.getAbsolutePath());
        }
        ConfigurationSection root = rootSection();
        // Drop any previous row (including a legacy raw-map row) so that removed fields cannot linger.
        root.set(id, null);
        writeMap(root.createSection(id), session);
        if (root.getConfigurationSection(id) == null) {
            throw new IllegalStateException("Camera recovery ledger shape invariant violated for session " + id);
        }
        persist();
        logger.info("CAMERA_RECOVERY_LEDGER_SAVED session=" + id
                + " operator=" + session.get("operator")
                + " target=" + session.get("target")
                + " phase=" + session.get("phase")
                + " sessions=" + sessions().size()
                + " path=" + file.getAbsolutePath());
    }

    synchronized List<Map<String, Object>> sessions() {
        List<Map<String, Object>> result = new ArrayList<>();
        ConfigurationSection root = yaml.getConfigurationSection(ROOT_KEY);
        if (root == null) return result;
        for (String key : root.getKeys(false)) {
            Map<String, Object> row = asMap(root.get(key));
            if (row == null) {
                logger.warning("CAMERA_RECOVERY_LEDGER_ROW_UNREADABLE key=" + key);
                continue;
            }
            row.putIfAbsent("id", key);
            result.add(row);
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
        if (uuid == null) return null;
        for (Map<String, Object> session : sessions()) {
            if (!matchesUuid(session.get(field), uuid)) continue;
            if (isRestored(session)) continue;
            return session;
        }
        return null;
    }

    private static boolean isRestored(Map<String, Object> session) {
        Object phase = session.get("phase");
        return phase != null && "RESTORED".equalsIgnoreCase(String.valueOf(phase).trim());
    }

    private static boolean matchesUuid(Object raw, UUID expected) {
        if (raw == null) return false;
        if (raw instanceof UUID uuid) return expected.equals(uuid);
        return expected.toString().equalsIgnoreCase(String.valueOf(raw).trim());
    }

    private ConfigurationSection rootSection() {
        ConfigurationSection root = yaml.getConfigurationSection(ROOT_KEY);
        if (root == null) {
            yaml.set(ROOT_KEY, null);
            root = yaml.createSection(ROOT_KEY);
        }
        return root;
    }

    /**
     * Writes {@code values} into {@code section} as nested sections, so that the in-memory tree matches the
     * tree produced by reloading the persisted file.
     */
    private static void writeMap(ConfigurationSection section, Map<?, ?> values) {
        for (Map.Entry<?, ?> entry : values.entrySet()) {
            String key = String.valueOf(entry.getKey());
            Object value = entry.getValue();
            if (value instanceof Map<?, ?> nested) {
                section.set(key, null);
                writeMap(section.createSection(key), nested);
            } else {
                section.set(key, serializableValue(value));
            }
        }
    }

    /** Converts arrays to lists and UUIDs to strings so that a value reads back with the same shape. */
    private static Object serializableValue(Object value) {
        if (value == null) return null;
        if (value instanceof UUID uuid) return uuid.toString();
        if (value.getClass().isArray()) {
            int length = Array.getLength(value);
            List<Object> list = new ArrayList<>(length);
            for (int index = 0; index < length; index++) {
                list.add(serializableValue(Array.get(value, index)));
            }
            return list;
        }
        if (value instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object element : list) copy.add(serializableValue(element));
            return copy;
        }
        return value;
    }

    /** Accepts both section rows and raw map rows, returning a detached plain map. */
    private static Map<String, Object> asMap(Object raw) {
        if (raw instanceof ConfigurationSection section) return asMap(section.getValues(false));
        if (!(raw instanceof Map<?, ?> map)) return null;
        Map<String, Object> copy = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (entry.getKey() == null) continue;
            copy.put(String.valueOf(entry.getKey()), asValue(entry.getValue()));
        }
        return copy;
    }

    private static Object asValue(Object value) {
        if (value instanceof ConfigurationSection section) return asMap(section.getValues(false));
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() == null) continue;
                copy.put(String.valueOf(entry.getKey()), asValue(entry.getValue()));
            }
            return copy;
        }
        if (value instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object element : list) copy.add(asValue(element));
            return copy;
        }
        return value;
    }

    private void persist() {
        try {
            yaml.save(file);
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to persist camera recovery session ledger", exception);
        }
    }
}
