package cn.jokerhub.orzmc.camerarecovery;

import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Regression coverage for the session-ledger write/read mismatch that produced
 * {@code CAMERA_RECOVERY_QUIT_LOOKUP ... operatorSession=none} in Run #47790573291.
 *
 * <p>The defect: {@code YamlConfiguration#set(path, Map)} keeps the raw {@link Map} in the in-memory tree, so
 * {@code getConfigurationSection(key)} returned {@code null} for a row written by {@code save}. The ledger
 * therefore looked empty until the plugin was restarted, and the quit handler could not find the session.
 */
class CameraSessionStoreTest {
    private static final Logger LOGGER = Logger.getLogger("CameraSessionStoreTest");

    @TempDir
    Path tempDir;

    @Test
    void savedSessionIsImmediatelyVisibleToOperatorAndTargetLookups() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "PREPARED");

        store.save(session);

        List<Map<String, Object>> rows = store.sessions();
        assertEquals(1, rows.size(), "save() must produce exactly one readable ledger row");
        assertEquals(session.get("id"), rows.get(0).get("id"));

        Map<String, Object> byOperator = store.byOperator(operator);
        assertNotNull(byOperator, "byOperator() must find the session written by save() without a reload");
        assertEquals(session.get("id"), byOperator.get("id"));
        assertEquals("PREPARED", byOperator.get("phase"));

        Map<String, Object> byTarget = store.byTarget(target);
        assertNotNull(byTarget, "byTarget() must find the session written by save() without a reload");
        assertEquals(session.get("id"), byTarget.get("id"));
    }

    @Test
    void activePhaseUpdateIsVisibleWithoutReload() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "PREPARED");
        store.save(session);

        session.put("phase", "ACTIVE");
        store.save(session);

        Map<String, Object> stored = store.byOperator(operator);
        assertNotNull(stored);
        assertEquals("ACTIVE", stored.get("phase"));
        assertEquals(1, store.sessions().size(), "re-saving the same id must not duplicate the row");
    }

    @Test
    void ledgerRoundTripsThroughDiskIntoAFreshStore() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        Map<String, Object> session = session(operator, target, "ACTIVE");
        newStore().save(session);

        CameraSessionStore reopened = newStore();

        assertTrue(Files.isRegularFile(tempDir.resolve("sessions.yml")), "ledger file must exist");
        assertFalse(reopened.degraded(), "ledger must load cleanly");
        Map<String, Object> stored = reopened.byOperator(operator);
        assertNotNull(stored, "a persisted session must be found by operator UUID after reload");
        assertEquals(session.get("id"), stored.get("id"));
        assertEquals(operator.toString(), stored.get("operator"));
        assertEquals(target.toString(), stored.get("target"));
        assertEquals("ACTIVE", stored.get("phase"));
    }

    @Test
    void restoredSessionsAreTerminalAndNotReturned() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "RESTORED");
        store.save(session);

        assertNull(store.byOperator(operator), "a RESTORED session must not be treated as active");
        assertNull(store.byTarget(target));
        assertEquals(1, store.sessions().size(), "the terminal row must stay on disk");
    }

    @Test
    void snapshotArraysAreNormalisedSoFileAndMemoryAgree() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "ACTIVE");
        session.put("armor", new String[]{"helmet", "chestplate"});

        store.save(session);

        Object live = store.byOperator(operator).get("armor");
        Object reloaded = newStore().byOperator(operator).get("armor");
        assertEquals(List.of("helmet", "chestplate"), live, "in-memory shape must match the YAML shape");
        assertEquals(List.of("helmet", "chestplate"), reloaded, "YAML shape must match the in-memory shape");
    }

    @Test
    void nestedSnapshotValuesSurviveRoundTrip() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "ACTIVE");
        session.put("velocity", new Vector(0.25, 0.5, -0.75));
        Map<String, Object> effect = new HashMap<>();
        effect.put("type", "minecraft:speed");
        effect.put("duration", 200);
        effect.put("amplifier", 1);
        List<Map<String, Object>> effects = new ArrayList<>();
        effects.add(effect);
        session.put("effects", effects);
        store.save(session);

        Map<String, Object> stored = newStore().byOperator(operator);
        assertNotNull(stored);
        assertEquals(new Vector(0.25, 0.5, -0.75), stored.get("velocity"));
        List<?> storedEffects = (List<?>) stored.get("effects");
        assertEquals(1, storedEffects.size());
        assertEquals("minecraft:speed", ((Map<?, ?>) storedEffects.get(0)).get("type"));
        assertEquals(200, ((Map<?, ?>) storedEffects.get(0)).get("duration"));
    }

    @Test
    void legacyRowsWithUppercaseUuidRemainFindable() throws Exception {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        File file = tempDir.resolve("sessions.yml").toFile();
        YamlConfiguration legacy = new YamlConfiguration();
        legacy.set("sessions.legacy-row.operator", operator.toString().toUpperCase());
        legacy.set("sessions.legacy-row.target", target.toString().toUpperCase());
        legacy.set("sessions.legacy-row.phase", "RECOVERY_PENDING");
        legacy.save(file);

        CameraSessionStore store = newStore();

        assertNotNull(store.byOperator(operator), "UUID matching must be case-insensitive for legacy rows");
        assertNotNull(store.byTarget(target));
    }

    @Test
    void rowsWithoutIdFallBackToTheirKey() throws Exception {
        UUID operator = UUID.randomUUID();
        File file = tempDir.resolve("sessions.yml").toFile();
        YamlConfiguration legacy = new YamlConfiguration();
        legacy.set("sessions.row-keyed-only.operator", operator.toString());
        legacy.set("sessions.row-keyed-only.phase", "ACTIVE");
        legacy.save(file);

        Map<String, Object> stored = newStore().byOperator(operator);

        assertNotNull(stored);
        assertEquals("row-keyed-only", stored.get("id"));
    }

    @Test
    void saveRejectsSessionWithoutId() {
        CameraSessionStore store = newStore();
        Map<String, Object> session = new HashMap<>();
        session.put("phase", "PREPARED");

        assertThrows(IllegalArgumentException.class, () -> store.save(session));
        assertTrue(store.sessions().isEmpty());
    }

    @Test
    void saveKeepsOnlyPersistedFieldsAfterUpdate() {
        UUID operator = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        CameraSessionStore store = newStore();
        Map<String, Object> session = session(operator, target, "PREPARED");
        session.put("staleField", "drop-me");
        store.save(session);

        Map<String, Object> updated = store.byOperator(operator);
        assertNotNull(updated);
        updated.remove("staleField");
        updated.put("phase", "ACTIVE");
        store.save(updated);

        assertNull(store.byOperator(operator).get("staleField"), "removed fields must not linger in the ledger");
        assertEquals("ACTIVE", store.byOperator(operator).get("phase"));
    }

    private CameraSessionStore newStore() {
        return new CameraSessionStore(tempDir.toFile(), LOGGER);
    }

    private static Map<String, Object> session(UUID operator, UUID target, String phase) {
        Map<String, Object> session = new HashMap<>();
        session.put("id", UUID.randomUUID().toString());
        session.put("operator", operator.toString());
        session.put("target", target.toString());
        session.put("phase", phase);
        session.put("createdAt", System.currentTimeMillis());
        session.put("gameMode", "SURVIVAL");
        session.put("allowFlight", false);
        session.put("health", 20.0);
        session.put("food", 20);
        return session;
    }
}
