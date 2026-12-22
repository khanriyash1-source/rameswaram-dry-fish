package com.rameswaram.dryfish.presentation.checkout

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rameswaram.dryfish.data.api.CheckoutResult
import com.rameswaram.dryfish.data.repository.AuthRepository
import com.rameswaram.dryfish.data.repository.CartRepository
import com.rameswaram.dryfish.data.repository.FirestoreRepository
import com.rameswaram.dryfish.data.repository.OrderRepository
import com.rameswaram.dryfish.data.repository.RazorpayEvent
import com.rameswaram.dryfish.data.repository.RazorpayPaymentBus
import com.rameswaram.dryfish.domain.model.Address
import com.rameswaram.dryfish.domain.model.CartItem
import com.rameswaram.dryfish.domain.model.CheckoutDraft
import com.rameswaram.dryfish.domain.model.CheckoutDraftAddress
import com.rameswaram.dryfish.domain.model.CheckoutDraftItem
import com.rameswaram.dryfish.domain.model.Order
import com.rameswaram.dryfish.domain.model.PaymentMethod
import com.rameswaram.dryfish.domain.model.PaymentVerificationRequest
import com.rameswaram.dryfish.domain.model.RazorpayOrderResponse
import com.rameswaram.dryfish.utils.Constants
import com.rameswaram.dryfish.utils.Resource
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import java.util.UUID

data class CheckoutUiState(
    val isLoading: Boolean = false,
    val isPlacingOrder: Boolean = false,
    val addresses: List<Address> = emptyList(),
    val selectedAddress: Address? = null,
    val selectedPaymentMethod: PaymentMethod = PaymentMethod.RAZORPAY,
    val subtotal: Double = 0.0,
    val deliveryCharge: Double = Constants.DELIVERY_CHARGE,
    val discount: Double = 0.0,
    val cartItems: List<CartItem> = emptyList(),
    val orderPlaced: Order? = null,
    val showAddAddressSheet: Boolean = false,
    val showPaymentDialog: Boolean = false,
    val pendingBackendOrderId: String? = null,
    val pendingRazorpayOrder: RazorpayOrderResponse? = null,
    val pendingAmount: Double? = null,
    val error: String? = null,
    val errorCode: String? = null,
    val updateUrl: String? = null,
    val paymentStep: String = ""
) {
    val total: Double get() = subtotal + deliveryCharge - discount
    val isFreeDelivery: Boolean get() = subtotal >= Constants.FREE_DELIVERY_MIN
}

private data class AttemptReservation(
    val orderId: String,
    val recovering: Boolean
)

class CheckoutViewModel(
    private val cartRepository: CartRepository,
    private val orderRepository: OrderRepository,
    private val authRepository: AuthRepository,
    private val firestoreRepository: FirestoreRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(CheckoutUiState())
    val uiState: StateFlow<CheckoutUiState> = _uiState.asStateFlow()

    private var paymentJob: Job? = null
    private var attemptOrderId: String? = null
    private var attemptKey: String? = null
    private var lastVerificationRequest: PaymentVerificationRequest? = null

    private val terminalAttemptCodes = setOf(
        "INTENT_FAILED",
        "INTENT_STATE_INVALID",
        "ORDER_NOT_FOUND",
        "ORDER_ID_CONFLICT",
        "PAYMENT_METHOD_CONFLICT",
        "PAYMENT_FAILED",
        "PAYMENT_RECONCILIATION"
    )

    init {
        loadCheckoutData()
    }

    private fun loadCheckoutData() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true)

            val items = cartRepository.getCartItems().firstOrNull() ?: emptyList()
            val total = items.sumOf { it.subtotal }
            _uiState.value = _uiState.value.copy(
                cartItems = items,
                subtotal = total,
                deliveryCharge = if (total >= Constants.FREE_DELIVERY_MIN) 0.0 else Constants.DELIVERY_CHARGE,
            )

            val uid = authRepository.getSavedUid()
            if (uid != null) {
                when (val result = firestoreRepository.loadAddresses(uid)) {
                    is Resource.Success -> {
                        val addresses = result.data
                        _uiState.value = _uiState.value.copy(
                            addresses = addresses,
                            selectedAddress = addresses.find { it.isDefault } ?: addresses.firstOrNull(),
                            isLoading = false
                        )
                    }
                    is Resource.Error -> {
                        _uiState.value = _uiState.value.copy(isLoading = false)
                    }
                    else -> {}
                }
            } else {
                _uiState.value = _uiState.value.copy(isLoading = false)
            }
        }
    }

    fun selectAddress(address: Address) {
        _uiState.value = _uiState.value.copy(selectedAddress = address)
    }

    fun selectPaymentMethod(method: PaymentMethod) {
        _uiState.value = _uiState.value.copy(selectedPaymentMethod = method)
    }

    fun showAddAddress() {
        _uiState.value = _uiState.value.copy(showAddAddressSheet = true)
    }

    fun hideAddAddress() {
        _uiState.value = _uiState.value.copy(showAddAddressSheet = false)
    }

    fun updateAddress(address: Address) {
        val updatedList = _uiState.value.addresses.map { if (it.id == address.id) address else it }
        _uiState.value = _uiState.value.copy(
            addresses = updatedList,
            selectedAddress = address,
            showAddAddressSheet = false
        )
        viewModelScope.launch {
            val uid = authRepository.getSavedUid() ?: return@launch
            firestoreRepository.saveAddresses(uid, updatedList)
        }
    }

    fun addAddress(address: Address) {
        val updatedList = _uiState.value.addresses + address
        _uiState.value = _uiState.value.copy(
            addresses = updatedList,
            selectedAddress = address,
            showAddAddressSheet = false
        )
        viewModelScope.launch {
            val uid = authRepository.getSavedUid() ?: return@launch
            firestoreRepository.saveAddresses(uid, updatedList)
        }
    }

    private fun buildDraft(state: CheckoutUiState, address: Address): CheckoutDraft? {
        if (state.cartItems.isEmpty()) return null
        return CheckoutDraft(
            paymentMethod = state.selectedPaymentMethod.name,
            currency = "INR",
            items = state.cartItems.map { cartItem ->
                CheckoutDraftItem(
                    productId = cartItem.productId,
                    skuId = cartItem.selectedSkuId,
                    quantity = cartItem.quantity
                )
            },
            shippingAddress = CheckoutDraftAddress(
                name = address.name,
                phone = address.phone,
                street = address.street,
                city = address.city,
                state = address.state,
                pincode = address.pincode
            ),
            notes = ""
        )
    }

    private fun attemptKeyFor(
        draft: CheckoutDraft,
        address: Address,
        orderItems: List<CartItem>
    ): String {
        val itemsKey = orderItems
            .map { "${it.productId}:${it.selectedSkuId}:${it.quantity}" }
            .sorted()
            .joinToString("|")
        return listOf(
            draft.paymentMethod,
            address.id,
            address.name,
            address.phone,
            address.street,
            address.city,
            address.state,
            address.pincode,
            itemsKey
        ).joinToString("~")
    }

    private fun reserveOrderId(draft: CheckoutDraft, address: Address, state: CheckoutUiState): AttemptReservation {
        val key = attemptKeyFor(draft, address, state.cartItems)
        val storedOrderId = authRepository.getCheckoutAttempt(key)
        if (attemptOrderId == null || attemptKey != key) {
            attemptOrderId = storedOrderId ?: UUID.randomUUID().toString()
            attemptKey = key
            lastVerificationRequest = null
            authRepository.saveCheckoutAttempt(key, attemptOrderId!!)
            return AttemptReservation(attemptOrderId!!, recovering = storedOrderId != null)
        }
        authRepository.saveCheckoutAttempt(key, attemptOrderId!!)
        return AttemptReservation(attemptOrderId!!, recovering = true)
    }

    private fun clearAttempt() {
        attemptOrderId = null
        attemptKey = null
        lastVerificationRequest = null
        authRepository.clearCheckoutAttempt()
    }

    private fun orderReference(message: String, orderId: String?): String {
        if (orderId.isNullOrBlank() || message.contains(orderId)) return message
        return "$message Order reference: $orderId"
    }

    private fun showError(
        message: String,
        orderId: String? = null,
        clearAttempt: Boolean = false,
        code: String? = null,
        updateUrl: String? = null
    ) {
        if (clearAttempt) clearAttempt()
        _uiState.value = _uiState.value.copy(
            isPlacingOrder = false,
            paymentStep = "",
            showPaymentDialog = false,
            pendingBackendOrderId = null,
            pendingRazorpayOrder = null,
            pendingAmount = null,
            error = orderReference(message, orderId),
            errorCode = code,
            updateUrl = updateUrl
        )
    }

    private suspend fun delayForRetry(retryAfterMs: Long) {
        kotlinx.coroutines.delay(retryAfterMs.coerceIn(500L, 5_000L))
    }

    fun placeOrder() {
        val state = _uiState.value
        if (state.isPlacingOrder) return
        val address = state.selectedAddress ?: run {
            _uiState.value = state.copy(error = "Please select a shipping address", errorCode = null, updateUrl = null)
            return
        }
        val draft = buildDraft(state, address) ?: run {
            _uiState.value = state.copy(error = "Your cart is empty", errorCode = null, updateUrl = null)
            return
        }
        val reservation = reserveOrderId(draft, address, state)
        val orderId = reservation.orderId

        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(
                isPlacingOrder = true,
                error = null,
                errorCode = null,
                updateUrl = null,
                showPaymentDialog = false,
                pendingBackendOrderId = null,
                pendingRazorpayOrder = null,
                pendingAmount = null,
                paymentStep = if (draft.paymentMethod == "COD") "Creating order..." else "Creating payment order..."
            )

            if (draft.paymentMethod == "COD") {
                placeCodOrder(orderId, draft)
                return@launch
            }

            val existingVerification = lastVerificationRequest
            if (existingVerification != null && existingVerification.orderId == orderId) {
                _uiState.value = _uiState.value.copy(paymentStep = "Verifying payment...")
                verifyAndFinalize(orderId, existingVerification)
            } else {
                if (reservation.recovering && !recoverExistingAttempt(orderId)) return@launch
                initializeRazorpayPayment(orderId, draft)
            }
        }
    }

    private suspend fun recoverExistingAttempt(orderId: String): Boolean {
        return when (val result = orderRepository.getCheckoutStatus(orderId)) {
            is CheckoutResult.Success -> {
                val status = result.data
                when (status.state) {
                    "FINALIZED" -> {
                        val order = status.order ?: fetchFinalizedOrder(orderId)
                        if (order != null) {
                            finishPlacedOrder(orderId, order)
                        } else {
                            showError(
                                "Payment was already verified. Please check your orders in a moment.",
                                orderId = orderId
                            )
                        }
                        false
                    }
                    "PAYMENT_CAPTURED", "PAYMENT_AUTHORIZED" -> {
                        showError(
                            "Your payment is still being confirmed. Please wait a moment and try again; do not pay again.",
                            orderId = orderId,
                            code = "PAYMENT_VERIFICATION_PENDING"
                        )
                        false
                    }
                    "FAILED" -> {
                        showError(
                            if (status.reason == "UNPAID_GRACE_EXPIRED") {
                                "This payment was not completed in time."
                            } else {
                                "This payment could not be completed."
                            },
                            orderId = orderId,
                            clearAttempt = true,
                            code = "PAYMENT_FAILED"
                        )
                        false
                    }
                    "RECONCILIATION" -> {
                        showError(
                            "Payment verification needs manual review. Please contact support.",
                            orderId = orderId,
                            clearAttempt = true,
                            code = "PAYMENT_RECONCILIATION"
                        )
                        false
                    }
                    else -> true
                }
            }
            is CheckoutResult.Pending -> {
                showError(result.message, orderId = orderId, code = result.code)
                false
            }
            is CheckoutResult.Error -> {
                if (result.code == "ORDER_NOT_FOUND") {
                    clearAttempt()
                    true
                } else {
                    showError(result.message, orderId = orderId, code = result.code, updateUrl = result.updateUrl)
                    false
                }
            }
        }
    }

    private suspend fun initializeRazorpayPayment(orderId: String, draft: CheckoutDraft) {
        var attempt = 0
        while (true) {
            attempt++
            when (val result = orderRepository.createCheckoutPayment(orderId, draft)) {
                is CheckoutResult.Success -> {
                    val data = result.data
                    if (data.orderId != orderId) {
                        clearAttempt()
                        showError("Payment initialization returned an unexpected order reference.")
                        return
                    }
                    if (data.state == "FINALIZED") {
                        _uiState.value = _uiState.value.copy(paymentStep = "Confirming order...")
                        val order = fetchFinalizedOrder(orderId)
                        if (order != null) {
                            finishPlacedOrder(orderId, order)
                        } else {
                            showError(
                                "Payment was already verified. Please check your orders in a moment.",
                                orderId = orderId
                            )
                        }
                        return
                    }
                    val razorpayOrderId = data.razorpayOrderId
                    val amount = data.amount
                    val keyId = data.keyId
                    if (razorpayOrderId.isNullOrBlank() || amount == null || amount <= 0 || keyId.isNullOrBlank()) {
                        clearAttempt()
                        showError("Payment initialization returned an incomplete response.")
                        return
                    }
                    _uiState.value = _uiState.value.copy(
                        isPlacingOrder = false,
                        paymentStep = "",
                        error = null,
                        showPaymentDialog = true,
                        pendingBackendOrderId = orderId,
                        pendingRazorpayOrder = RazorpayOrderResponse(
                            orderId = razorpayOrderId,
                            amount = amount,
                            currency = data.currency ?: "INR",
                            keyId = keyId
                        ),
                        pendingAmount = amount.toDouble()
                    )
                    return
                }
                is CheckoutResult.Pending -> {
                    if (attempt >= 3) {
                        showError(
                            result.message,
                            orderId = orderId
                        )
                        return
                    }
                    _uiState.value = _uiState.value.copy(paymentStep = "Contacting payment gateway...")
                    delayForRetry(result.retryAfterMs)
                }
                is CheckoutResult.Error -> {
                    val shouldClear = result.code in terminalAttemptCodes
                    showError(
                        result.message,
                        orderId = orderId,
                        clearAttempt = shouldClear,
                        code = result.code,
                        updateUrl = result.updateUrl
                    )
                    return
                }
            }
        }
    }

    private suspend fun placeCodOrder(orderId: String, draft: CheckoutDraft) {
        var attempt = 0
        while (true) {
            attempt++
            when (val result = orderRepository.createCodOrder(orderId, draft)) {
                is CheckoutResult.Success -> {
                    val data = result.data
                    val order = data.order
                    if (order != null && (data.state == "COD_PENDING" || data.state == "COD_COLLECTED")) {
                        finishPlacedOrder(orderId, order)
                    } else {
                        val fetched = fetchOrder(orderId)
                        if (fetched != null) {
                            finishPlacedOrder(orderId, fetched)
                        } else {
                            showError(
                                "Cash on Delivery order could not be confirmed.",
                                orderId = orderId
                            )
                        }
                    }
                    return
                }
                is CheckoutResult.Pending -> {
                    if (attempt >= 3) {
                        showError(
                            result.message,
                            orderId = orderId
                        )
                        return
                    }
                    _uiState.value = _uiState.value.copy(paymentStep = "Creating order...")
                    delayForRetry(result.retryAfterMs)
                }
                is CheckoutResult.Error -> {
                    showError(
                        result.message,
                        orderId = orderId,
                        clearAttempt = result.code in terminalAttemptCodes,
                        code = result.code,
                        updateUrl = result.updateUrl
                    )
                    return
                }
            }
        }
    }

    fun confirmPayment(): RazorpayOrderResponse? {
        if (paymentJob?.isActive == true) return null

        val state = _uiState.value
        val razorpayOrder = state.pendingRazorpayOrder ?: return null
        val appOrderId = state.pendingBackendOrderId ?: return null

        _uiState.value = state.copy(
            showPaymentDialog = false,
            isPlacingOrder = true,
            paymentStep = ""
        )

        paymentJob?.cancel()
        RazorpayPaymentBus.clear()
        paymentJob = viewModelScope.launch {
            val event = try {
                withTimeout(300_000L) { RazorpayPaymentBus.events.firstOrNull() }
            } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
                null
            } ?: RazorpayEvent.Error(-1, "Payment timed out")

            when (event) {
                is RazorpayEvent.Success -> {
                    Log.d("DryFishCheckout", "onPaymentSuccess")
                    if (event.paymentId.isBlank()) {
                        showError(
                            "Payment callback missing payment ID. Please try again.",
                            orderId = appOrderId
                        )
                        return@launch
                    }
                    val gatewayOrderId = event.razorpayOrderId.ifBlank { razorpayOrder.orderId }
                    if (event.signature.isBlank()) {
                        lastVerificationRequest = null
                        showError(
                            "Payment signature is missing. Please contact support.",
                            orderId = appOrderId
                        )
                        return@launch
                    }
                    val verificationRequest = PaymentVerificationRequest(
                        orderId = appOrderId,
                        razorpay_order_id = gatewayOrderId,
                        razorpay_payment_id = event.paymentId,
                        razorpay_signature = event.signature
                    )
                    lastVerificationRequest = verificationRequest
                    _uiState.value = _uiState.value.copy(paymentStep = "Verifying payment...")
                    verifyAndFinalize(appOrderId, verificationRequest)
                }
                is RazorpayEvent.Error -> {
                    lastVerificationRequest = null
                    onPaymentError(event, appOrderId)
                }
            }
        }

        return razorpayOrder
    }

    private suspend fun verifyAndFinalize(
        orderId: String,
        request: PaymentVerificationRequest
    ) {
        var lastMessage = "Payment verification is still pending."

        for (step in 1..6) {
            Log.d("DryFishCheckout", "verify attempt $step/6")
            when (val verifyResult = orderRepository.verifyCheckoutPayment(request)) {
                is CheckoutResult.Success -> {
                    val data = verifyResult.data
                    if (data.state == "FINALIZED" && data.orderId == orderId) {
                        val order = data.order ?: fetchOrder(orderId)
                        if (order != null) {
                            finishPlacedOrder(orderId, order)
                        } else {
                            showError(
                                "Payment verified, but order details are not ready yet.",
                                orderId = orderId
                            )
                        }
                        return
                    }
                    lastMessage = "Payment verification is still pending."
                }
                is CheckoutResult.Pending -> {
                    lastMessage = verifyResult.message
                }
                is CheckoutResult.Error -> {
                    val shouldClearAttempt = verifyResult.code in terminalAttemptCodes
                    if (!shouldClearAttempt) {
                        lastVerificationRequest = null
                    }
                    showError(
                        verifyResult.message,
                        orderId = orderId,
                        clearAttempt = shouldClearAttempt,
                        code = verifyResult.code,
                        updateUrl = verifyResult.updateUrl
                    )
                    return
                }
            }

            when (val statusResult = orderRepository.getCheckoutStatus(orderId)) {
                is CheckoutResult.Success -> {
                    val status = statusResult.data
                    when (status.state) {
                        "FINALIZED" -> {
                            val order = status.order ?: fetchFinalizedOrder(orderId)
                            if (order != null) {
                                finishPlacedOrder(orderId, order)
                            } else {
                                showError(
                                    "Payment verified, but order details are not ready yet.",
                                    orderId = orderId
                                )
                            }
                            return
                        }
                        "FAILED" -> {
                            val message = if (status.reason == "UNPAID_GRACE_EXPIRED") {
                                "This payment was not completed in time."
                            } else {
                                "This payment could not be completed."
                            }
                            showError(message, orderId = orderId, clearAttempt = true)
                            return
                        }
                        "RECONCILIATION" -> {
                            showError(
                                "Payment verification needs manual review. Please contact support.",
                                orderId = orderId,
                                clearAttempt = true
                            )
                            return
                        }
                        "PAYMENT_CAPTURED", "PAYMENT_AUTHORIZED" -> {
                            lastMessage = "Payment is awaiting confirmation."
                            if (step == 6) {
                                delayForRetry(status.retryAfterMs ?: 1_500L)
                            }
                        }
                        else -> {
                            lastMessage = if (status.state == "PENDING") {
                                "Payment confirmation is still pending."
                            } else {
                                "Payment verification is still pending."
                            }
                            delayForRetry(status.retryAfterMs ?: 1_500L)
                        }
                    }
                }
                is CheckoutResult.Pending -> {
                    lastMessage = statusResult.message
                    delayForRetry(statusResult.retryAfterMs)
                }
                is CheckoutResult.Error -> {
                    if (statusResult.code in terminalAttemptCodes) {
                        showError(
                            statusResult.message,
                            orderId = orderId,
                            clearAttempt = true,
                            code = statusResult.code,
                            updateUrl = statusResult.updateUrl
                        )
                        return
                    }
                    lastMessage = statusResult.message
                    delayForRetry(1_500L)
                }
            }
        }

        showError(
            "$lastMessage Please check your orders again in a moment.",
            orderId = orderId
        )
    }

    private suspend fun fetchOrder(orderId: String): Order? {
        repeat(2) { index ->
            when (val result = orderRepository.getOrderDetails(orderId)) {
                is Resource.Success -> return result.data
                is Resource.Error -> {
                    if (index == 0) delay(300L)
                }
                else -> {}
            }
        }
        return null
    }

    private suspend fun fetchFinalizedOrder(orderId: String): Order? {
        fetchOrder(orderId)?.let { return it }
        return when (val status = orderRepository.getCheckoutStatus(orderId)) {
            is CheckoutResult.Success -> if (status.data.state == "FINALIZED") status.data.order else null
            else -> null
        }
    }

    private suspend fun finishPlacedOrder(orderId: String, order: Order) {
        when (val clearResult = cartRepository.clearCart()) {
            is Resource.Error -> Log.w(
                "DryFishCheckout",
                "Order $orderId finalized, but cart clearing reported: ${clearResult.message}"
            )
            else -> {}
        }
        clearAttempt()
        _uiState.value = _uiState.value.copy(
            isPlacingOrder = false,
            paymentStep = "",
            showPaymentDialog = false,
            pendingBackendOrderId = null,
            pendingRazorpayOrder = null,
            pendingAmount = null,
            orderPlaced = order,
            error = null,
            errorCode = null,
            updateUrl = null
        )
    }

    private fun onPaymentError(event: RazorpayEvent.Error, orderId: String) {
        Log.e("DryFishCheckout", "onPaymentError: code=${event.code}")
        val message = when (event.code) {
            0 -> "Network error. Please check your internet and try again."
            -1, 2 -> "Payment cancelled."
            1 -> "Payment failed. Please try again."
            4 -> "Payment timeout. Please try again."
            else -> event.response
                .replace("[", "").replace("]", "")
                .replace("\"", "")
                .take(120)
        }
        showError(message, orderId = orderId)
    }

    fun dismissPaymentDialog() {
        _uiState.value = _uiState.value.copy(
            showPaymentDialog = false,
            pendingBackendOrderId = null,
            pendingRazorpayOrder = null,
            pendingAmount = null
        )
    }

    fun clearError() {
        _uiState.value = _uiState.value.copy(
            error = null,
            errorCode = null,
            updateUrl = null,
            pendingBackendOrderId = null,
            pendingRazorpayOrder = null,
            pendingAmount = null
        )
    }

    override fun onCleared() {
        super.onCleared()
        paymentJob?.cancel()
    }
}
