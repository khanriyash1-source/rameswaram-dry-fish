package com.rameswaram.dryfish.data.firebase

internal object NotificationPermissionPolicy {
    private const val ANDROID_13_API_LEVEL = 33

    fun canPostNotification(
        sdkInt: Int,
        hasPostNotificationsPermission: Boolean,
        notificationsEnabled: Boolean
    ): Boolean {
        if (!notificationsEnabled) return false
        return sdkInt < ANDROID_13_API_LEVEL || hasPostNotificationsPermission
    }
}
