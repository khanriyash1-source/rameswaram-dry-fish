package com.rameswaram.dryfish.domain.model

data class CheckoutDraftItem(
    val productId: String,
    val skuId: String,
    val quantity: Int
)

data class CheckoutDraftAddress(
    val name: String,
    val phone: String,
    val street: String,
    val city: String,
    val state: String,
    val pincode: String
)

data class CheckoutDraft(
    val paymentMethod: String,
    val currency: String = "INR",
    val items: List<CheckoutDraftItem>,
    val shippingAddress: CheckoutDraftAddress,
    val notes: String = ""
)

data class CheckoutStartRequest(
    val orderId: String,
    val draft: CheckoutDraft
)

data class PaymentInitResponse(
    val state: String? = null,
    val orderId: String = "",
    val razorpayOrderId: String? = null,
    val amount: Long? = null,
    val currency: String? = null,
    val keyId: String? = null
)

data class PaymentVerificationRequest(
    val orderId: String,
    val razorpay_order_id: String,
    val razorpay_payment_id: String,
    val razorpay_signature: String
)

data class PaymentVerifiedData(
    val state: String,
    val orderId: String,
    val razorpayOrderId: String? = null,
    val paymentId: String? = null,
    val paymentMethod: String? = null,
    val paymentStatus: String? = null,
    val orderStatus: String? = null,
    val total: Long? = null,
    val currency: String? = null,
    val alreadyFinalized: Boolean = false,
    val order: Order? = null
)

data class CodOrderData(
    val state: String,
    val orderId: String,
    val orderNumber: String? = null,
    val paymentMethod: String? = null,
    val paymentStatus: String? = null,
    val orderStatus: String? = null,
    val total: Long? = null,
    val currency: String? = null,
    val order: Order? = null
)

data class CheckoutOrderStatusData(
    val state: String,
    val orderId: String? = null,
    val intentStatus: String? = null,
    val paymentMethod: String? = null,
    val paymentStatus: String? = null,
    val orderStatus: String? = null,
    val total: Long? = null,
    val currency: String? = null,
    val retryAfterMs: Long? = null,
    val retryable: Boolean? = null,
    val reason: String? = null,
    val capturedPaymentId: String? = null,
    val action: String? = null,
    val order: Order? = null
)

data class AdminOrderStatusRequest(
    val status: String
)

data class AdminOrderStatusData(
    val orderId: String,
    val status: String? = null,
    val paymentMethod: String? = null,
    val paymentStatus: String? = null,
    val order: Order? = null
)
