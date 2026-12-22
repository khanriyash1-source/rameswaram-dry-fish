package com.rameswaram.dryfish.data.api

import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Response

class CheckoutApiCallTest {
    private fun errorResponse(status: Int, json: String): Response<CheckoutEnvelope<String>> =
        Response.error(status, json.toResponseBody("application/json".toMediaType()))

    @Test
    fun maintenanceResponseIsTerminalAndNotPending() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                503,
                """{"success":false,"code":"CHECKOUT_MAINTENANCE","message":"Checkout is under maintenance","retryable":false}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        val error = result as CheckoutResult.Error
        assertEquals("CHECKOUT_MAINTENANCE", error.code)
        assertEquals("Checkout is under maintenance", error.message)
        assertNull(error.updateUrl)
    }

    @Test
    fun legacyMaintenanceCodeIsNotRetriedEvenWithoutRetryableFlag() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                503,
                """{"success":false,"code":"LEGACY_CHECKOUT_MAINTENANCE","message":"Try later"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        assertEquals("LEGACY_CHECKOUT_MAINTENANCE", (result as CheckoutResult.Error).code)
    }

    @Test
    fun updateRequiredResponseCarriesSafePlayStoreUrl() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                426,
                """{"success":false,"code":"ANDROID_UPDATE_REQUIRED","message":"Please update","minVersionCode":21,"playStoreUrl":"https://play.google.com/store/apps/details?id=com.rameswaram.dryfish"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        val error = result as CheckoutResult.Error
        assertEquals("ANDROID_UPDATE_REQUIRED", error.code)
        assertEquals(
            "https://play.google.com/store/apps/details?id=com.rameswaram.dryfish",
            error.updateUrl
        )
    }

    @Test
    fun updateRequiredResponseDropsNonHttpsPlayStoreUrl() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                426,
                """{"success":false,"code":"ANDROID_UPDATE_REQUIRED","message":"Please update","playStoreUrl":"javascript:alert(1)"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        assertNull((result as CheckoutResult.Error).updateUrl)
    }

    @Test
    fun updateRequiredResponseDropsNonPlayStoreHost() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                426,
                """{"success":false,"code":"ANDROID_UPDATE_REQUIRED","message":"Please update","playStoreUrl":"https://evil.example/store/apps/details?id=com.rameswaram.dryfish"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        assertNull((result as CheckoutResult.Error).updateUrl)
    }

    @Test
    fun updateRequiredResponseDropsLookalikePlayStoreHost() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                426,
                """{"success":false,"code":"ANDROID_UPDATE_REQUIRED","message":"Please update","playStoreUrl":"https://play.google.com.evil.example/store/apps/details?id=com.rameswaram.dryfish"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        assertNull((result as CheckoutResult.Error).updateUrl)
    }

    @Test
    fun updateRequiredResponseDropsInsecurePlayStoreUrl() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(
                426,
                """{"success":false,"code":"ANDROID_UPDATE_REQUIRED","message":"Please update","playStoreUrl":"http://play.google.com/store/apps/details?id=com.rameswaram.dryfish"}"""
            )
        }
        assertTrue(result is CheckoutResult.Error)
        assertNull((result as CheckoutResult.Error).updateUrl)
    }

    @Test
    fun genericServiceUnavailableStillRemainsPendingForBackwardCompatibility() = runBlocking {
        val result = executeCheckoutCall {
            errorResponse(503, """{"success":false,"message":"Temporary failure"}""")
        }
        assertTrue(result is CheckoutResult.Pending)
    }
}
