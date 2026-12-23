package com.rameswaram.dryfish.presentation.checkout

import com.rameswaram.dryfish.data.api.ApiService
import com.rameswaram.dryfish.data.repository.AdminRepository
import com.rameswaram.dryfish.data.repository.OrderRepository
import com.rameswaram.dryfish.domain.model.PaymentMethod
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.http.POST

class CheckoutCodRemovalTest {

    @Test
    fun checkoutUiStateHasNoSelectablePaymentMethod() {
        val fieldNames = CheckoutUiState::class.java.declaredFields.map { it.name }
        assertFalse(fieldNames.any { it.contains("paymentMethod", ignoreCase = true) })
    }

    @Test
    fun checkoutViewModelHasNoCodSelectionOrPlacementPath() {
        val methodNames = CheckoutViewModel::class.java.declaredMethods.map { it.name }
        assertFalse(methodNames.any { it.contains("cod", ignoreCase = true) })
        assertFalse(methodNames.contains("selectPaymentMethod"))
        assertTrue(methodNames.contains("placeOrder"))
        assertTrue(methodNames.contains("confirmPayment"))
    }

    @Test
    fun apiServiceExposesOnlyRazorpayCheckoutCreationEndpoint() {
        val postPaths = ApiService::class.java.declaredMethods.mapNotNull { method ->
            method.getAnnotation(POST::class.java)?.value
        }
        assertTrue(postPaths.contains("checkout/create-payment"))
        assertTrue(postPaths.none { it.contains("cod", ignoreCase = true) })
        assertTrue(ApiService::class.java.declaredMethods.none { it.name.contains("Cod", ignoreCase = true) })
    }

    @Test
    fun repositoriesHaveNoCodCreationOrCollectionMethods() {
        assertTrue(OrderRepository::class.java.declaredMethods.none { it.name.contains("Cod", ignoreCase = true) })
        assertTrue(AdminRepository::class.java.declaredMethods.none { it.name.contains("Cod", ignoreCase = true) })
    }

    @Test
    fun historicalCodPaymentMethodRemainsReadableForExistingOrders() {
        assertEquals("COD", PaymentMethod.COD.name)
        assertEquals("Cash on Delivery", PaymentMethod.COD.displayName())
        assertEquals("RAZORPAY", PaymentMethod.RAZORPAY.name)
        assertEquals("Razorpay", PaymentMethod.RAZORPAY.displayName())
    }
}
