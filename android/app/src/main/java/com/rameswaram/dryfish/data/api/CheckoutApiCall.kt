package com.rameswaram.dryfish.data.api

import com.google.gson.Gson
import retrofit2.Response
import java.io.IOException

data class CheckoutErrorDetails(
    val retryAfterMs: Long? = null,
    val retryable: Boolean? = null
)

data class CheckoutEnvelope<T>(
    val success: Boolean = false,
    val data: T? = null,
    val code: String? = null,
    val message: String? = null,
    val retryAfterMs: Long? = null,
    val retryable: Boolean? = null,
    val minVersionCode: Int? = null,
    val playStoreUrl: String? = null,
    val details: CheckoutErrorDetails? = null
)

data class CheckoutErrorPayload(
    val success: Boolean = false,
    val code: String? = null,
    val message: String? = null,
    val retryAfterMs: Long? = null,
    val retryable: Boolean? = null,
    val minVersionCode: Int? = null,
    val playStoreUrl: String? = null,
    val details: CheckoutErrorDetails? = null
)

private const val DEFAULT_RETRY_AFTER_MS = 1_500L

sealed class CheckoutResult<out T> {
    data class Success<T>(val data: T) : CheckoutResult<T>()
    data class Pending(
        val message: String,
        val retryAfterMs: Long = DEFAULT_RETRY_AFTER_MS,
        val code: String? = null
    ) : CheckoutResult<Nothing>()

    data class Error(
        val message: String,
        val code: String? = null,
        val updateUrl: String? = null
    ) : CheckoutResult<Nothing>()
}

private val gson = Gson()

private val retryableCodes = setOf(
    "INTENT_CREATING",
    "PAYMENT_INIT_PENDING",
    "PAYMENT_VERIFICATION_PENDING",
    "PAYMENT_CAPTURE_PENDING",
    "NETWORK_ERROR"
)

private val nonRetryableCodes = setOf(
    "ANDROID_UPDATE_REQUIRED",
    "CHECKOUT_MAINTENANCE",
    "LEGACY_CHECKOUT_MAINTENANCE",
    "LEGACY_CHECKOUT_RETIRED"
)

private fun clampRetryDelay(value: Long?): Long {
    val raw = value ?: DEFAULT_RETRY_AFTER_MS
    return raw.coerceIn(500L, 5_000L)
}

private fun safePlayStoreUrl(raw: String?): String? {
    if (raw.isNullOrBlank()) return null
    return try {
        val uri = java.net.URI(raw)
        val isHttps = uri.scheme?.equals("https", ignoreCase = true) == true
        val isPlayStore = uri.host?.equals("play.google.com", ignoreCase = true) == true
        raw.takeIf { isHttps && isPlayStore }
    } catch (_: Exception) {
        null
    }
}

private fun parseErrorPayload(response: Response<*>): CheckoutErrorPayload? {
    val raw = try {
        response.errorBody()?.string()
    } catch (_: Exception) {
        null
    }
    if (raw.isNullOrBlank()) return null
    return try {
        gson.fromJson(raw, CheckoutErrorPayload::class.java)
    } catch (_: Exception) {
        null
    }
}

private fun classifyCheckoutError(
    statusCode: Int,
    code: String?,
    message: String?,
    retryAfterMs: Long?,
    retryable: Boolean?,
    playStoreUrl: String?,
    details: CheckoutErrorDetails?
): CheckoutResult<Nothing> {
    val updateRequired = statusCode == 426 || code == "ANDROID_UPDATE_REQUIRED"
    val explicitlyNotRetryable =
        retryable == false ||
            details?.retryable == false ||
            (code != null && code in nonRetryableCodes)
    val shouldRetry =
        !updateRequired &&
            !explicitlyNotRetryable &&
            (
                statusCode == 202 ||
                    statusCode == 503 ||
                    retryable == true ||
                    details?.retryable == true ||
                    (code != null && code in retryableCodes)
                )
    val delayMs = clampRetryDelay(retryAfterMs ?: details?.retryAfterMs)
    val safeMessage = message?.takeIf { it.isNotBlank() }
        ?: when {
            updateRequired -> "Please update the app to continue checkout."
            code == "CHECKOUT_MAINTENANCE" || code == "LEGACY_CHECKOUT_MAINTENANCE" ->
                "Checkout is temporarily unavailable. Please try again later."
            code == "LEGACY_CHECKOUT_RETIRED" ->
                "This checkout method is no longer available. Please update the app."
            shouldRetry -> "Checkout is still processing. Please try again."
            else -> "Checkout request failed"
        }
    return if (shouldRetry) {
        CheckoutResult.Pending(message = safeMessage, retryAfterMs = delayMs, code = code)
    } else {
        CheckoutResult.Error(
            message = safeMessage,
            code = code,
            updateUrl = if (updateRequired) {
                safePlayStoreUrl(playStoreUrl)
            } else {
                null
            }
        )
    }
}

suspend fun <T> executeCheckoutCall(
    call: suspend () -> Response<CheckoutEnvelope<T>>
): CheckoutResult<T> {
    return try {
        val response = call()
        val body = response.body()
        if (response.isSuccessful && body?.success == true) {
            val data = body.data
            if (data != null) {
                CheckoutResult.Success(data)
            } else {
                CheckoutResult.Error("Checkout service returned an empty response", "EMPTY_RESPONSE")
            }
        } else {
            val error = if (body != null && (body.code != null || body.message != null || !body.success)) {
                CheckoutErrorPayload(
                    success = body.success,
                    code = body.code,
                    message = body.message,
                    retryAfterMs = body.retryAfterMs,
                    retryable = body.retryable,
                    minVersionCode = body.minVersionCode,
                    playStoreUrl = body.playStoreUrl,
                    details = body.details
                )
            } else {
                parseErrorPayload(response)
            }
            classifyCheckoutError(
                statusCode = response.code(),
                code = error?.code,
                message = error?.message,
                retryAfterMs = error?.retryAfterMs,
                retryable = error?.retryable,
                playStoreUrl = error?.playStoreUrl,
                details = error?.details
            )
        }
    } catch (_: IOException) {
        CheckoutResult.Pending(
            message = "Could not reach the checkout service. Please check your connection.",
            retryAfterMs = DEFAULT_RETRY_AFTER_MS,
            code = "NETWORK_ERROR"
        )
    } catch (e: Exception) {
        CheckoutResult.Error(
            message = e.message?.takeIf { it.isNotBlank() } ?: "Checkout request failed",
            code = "CHECKOUT_REQUEST_FAILED"
        )
    }
}
