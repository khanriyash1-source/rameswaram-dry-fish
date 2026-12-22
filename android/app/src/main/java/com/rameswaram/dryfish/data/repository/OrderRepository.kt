package com.rameswaram.dryfish.data.repository

import com.rameswaram.dryfish.data.api.ApiService
import com.rameswaram.dryfish.data.api.CheckoutResult
import com.rameswaram.dryfish.data.api.executeCheckoutCall
import com.rameswaram.dryfish.domain.model.*
import com.rameswaram.dryfish.utils.Resource

class OrderRepository(
    private val apiService: ApiService,
    private val authRepository: AuthRepository,
    private val firestoreRepository: FirestoreRepository
) {
    private fun currentUserId(): String = authRepository.getSavedUid().orEmpty()

    suspend fun getOrders(): Resource<List<Order>> {
        return firestoreRepository.loadOrders(currentUserId())
    }

    suspend fun getOrderDetails(orderId: String): Resource<Order> {
        return when (val firestoreResult = firestoreRepository.getOrder(currentUserId(), orderId)) {
            is Resource.Success -> {
                val order = firestoreResult.data
                if (order != null) Resource.Success(order) else Resource.Error("Order not found")
            }
            is Resource.Error -> Resource.Error(firestoreResult.message)
            is Resource.Loading -> Resource.Loading()
        }
    }

    suspend fun createCheckoutPayment(
        orderId: String,
        draft: CheckoutDraft
    ): CheckoutResult<PaymentInitResponse> {
        return executeCheckoutCall {
            apiService.createCheckoutPayment(CheckoutStartRequest(orderId = orderId, draft = draft))
        }
    }

    suspend fun verifyCheckoutPayment(
        request: PaymentVerificationRequest
    ): CheckoutResult<PaymentVerifiedData> {
        return executeCheckoutCall {
            apiService.verifyCheckoutPayment(request)
        }
    }

    suspend fun createCodOrder(
        orderId: String,
        draft: CheckoutDraft
    ): CheckoutResult<CodOrderData> {
        return executeCheckoutCall {
            apiService.createCodOrder(CheckoutStartRequest(orderId = orderId, draft = draft))
        }
    }

    suspend fun getCheckoutStatus(orderId: String): CheckoutResult<CheckoutOrderStatusData> {
        return executeCheckoutCall {
            apiService.getCheckoutStatus(orderId)
        }
    }
}
