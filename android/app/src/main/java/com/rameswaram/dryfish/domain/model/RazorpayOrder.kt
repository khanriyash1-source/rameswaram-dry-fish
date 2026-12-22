package com.rameswaram.dryfish.domain.model

data class RazorpayOrderResponse(
    val orderId: String,
    val amount: Long,
    val currency: String,
    val keyId: String
)
