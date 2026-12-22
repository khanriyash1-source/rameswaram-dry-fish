package com.rameswaram.dryfish.data.firebase

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationPermissionPolicyTest {
    @Test
    fun olderAndroidAllowedWhenNotificationsEnabled() {
        assertTrue(NotificationPermissionPolicy.canPostNotification(32, false, true))
    }

    @Test
    fun android13AllowedWithPermission() {
        assertTrue(NotificationPermissionPolicy.canPostNotification(33, true, true))
    }

    @Test
    fun android13BlockedWithoutPermission() {
        assertFalse(NotificationPermissionPolicy.canPostNotification(33, false, true))
    }

    @Test
    fun notificationsBlockedWhenUserDisabledThem() {
        assertFalse(NotificationPermissionPolicy.canPostNotification(32, true, false))
        assertFalse(NotificationPermissionPolicy.canPostNotification(33, true, false))
    }
}
