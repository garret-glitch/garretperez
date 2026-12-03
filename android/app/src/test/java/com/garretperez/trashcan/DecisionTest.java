package com.garretperez.trashcan;

import static org.junit.Assert.*;

import org.junit.Test;

public class DecisionTest {
    private static final long H = 60L * 60 * 1000;
    private static final long NOW = 1_800_000_000_000L;

    @Test public void remindsOnTrashDayWhenNotDone() { assertTrue(Decision.shouldNotify(true, false, 0, NOW)); }
    @Test public void silentWhenNotTrashDay() { assertFalse(Decision.shouldNotify(false, false, 0, NOW)); }
    @Test public void silentWhenAlreadyDone() { assertFalse(Decision.shouldNotify(true, true, 0, NOW)); }
    @Test public void silentWithinCooldown() { assertFalse(Decision.shouldNotify(true, false, NOW - 2 * H, NOW)); }
    @Test public void remindsAgainAfterCooldown() { assertTrue(Decision.shouldNotify(true, false, NOW - 3 * H, NOW)); }

    @Test public void extractsKeyFromFullLink() {
        assertEquals("k_ABCDEFGHIJKLMNOPQRSTUV", Decision.extractKey("see https://www.garretperez.com/trash#key=k_ABCDEFGHIJKLMNOPQRSTUV ok"));
    }
    @Test public void extractsBareKey() { assertEquals("p_abcdefghijklmnopqrstuv", Decision.extractKey("  p_abcdefghijklmnopqrstuv\n")); }
    @Test public void rejectsGarbage() { assertNull(Decision.extractKey("hello")); assertNull(Decision.extractKey(null)); assertNull(Decision.extractKey("k_short")); }
}
