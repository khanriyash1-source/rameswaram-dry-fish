package com.rameswaram.dryfish.data.api

import com.rameswaram.dryfish.domain.model.*
import okhttp3.MultipartBody
import retrofit2.Response
import retrofit2.http.*

data class UploadData(
    val url: String = "",
    val publicId: String? = null
)

data class UploadResponse(
    val success: Boolean = false,
    val data: UploadData? = null,
    val code: String? = null,
    val message: String? = null
)

interface ApiService {

    @GET("products")
    suspend fun getProducts(
        @Query("page") page: Int = 1,
        @Query("limit") limit: Int = 20,
        @Query("category") category: String? = null,
        @Query("search") search: String? = null,
        @Query("sort") sort: String? = null
    ): Response<ApiResponse<List<Product>>>

    @GET("products/featured")
    suspend fun getFeaturedProducts(): Response<ApiResponse<List<Product>>>

    @GET("products/bestsellers")
    suspend fun getBestsellers(): Response<ApiResponse<List<Product>>>

    @GET("products/{slug}")
    suspend fun getProductBySlug(
        @Path("slug") slug: String
    ): Response<ApiResponse<Product>>

    @GET("categories")
    suspend fun getCategories(): Response<ApiResponse<List<Category>>>

    @GET("cart")
    suspend fun getCart(): Response<ApiResponse<List<CartItem>>>

    @POST("cart")
    suspend fun addToCart(@Body item: Map<String, @JvmSuppressWildcards Any>): Response<ApiResponse<CartItem>>

    @PUT("cart/{id}")
    suspend fun updateCartItem(
        @Path("id") id: String,
        @Body body: Map<String, @JvmSuppressWildcards Any>
    ): Response<ApiResponse<CartItem>>

    @DELETE("cart/{id}")
    suspend fun removeFromCart(@Path("id") id: String): Response<ApiResponse<Unit>>

    @POST("auth/login")
    suspend fun login(@Body body: Map<String, String>): Response<ApiResponse<User>>

    @POST("auth/register")
    suspend fun register(@Body body: Map<String, String>): Response<ApiResponse<User>>

    @Multipart
    @POST("upload")
    suspend fun uploadImage(
        @Part image: MultipartBody.Part
    ): Response<UploadResponse>

    @GET("wishlist")
    suspend fun getWishlist(): Response<ApiResponse<List<WishlistItem>>>

    @POST("wishlist")
    suspend fun addToWishlist(@Body body: Map<String, String>): Response<ApiResponse<WishlistItem>>

    @DELETE("wishlist/{productId}")
    suspend fun removeFromWishlist(@Path("productId") productId: String): Response<ApiResponse<Unit>>

    @GET("addresses")
    suspend fun getAddresses(): Response<ApiResponse<List<Address>>>

    @POST("addresses")
    suspend fun addAddress(@Body address: Address): Response<ApiResponse<Address>>

    @PUT("addresses/{id}")
    suspend fun updateAddress(
        @Path("id") id: String,
        @Body address: Address
    ): Response<ApiResponse<Address>>

    @DELETE("addresses/{id}")
    suspend fun deleteAddress(@Path("id") id: String): Response<ApiResponse<Unit>>

    @POST("checkout/create-payment")
    suspend fun createCheckoutPayment(
        @Body body: CheckoutStartRequest
    ): Response<CheckoutEnvelope<PaymentInitResponse>>

    @POST("checkout/verify-payment")
    suspend fun verifyCheckoutPayment(
        @Body body: PaymentVerificationRequest
    ): Response<CheckoutEnvelope<PaymentVerifiedData>>

    @POST("checkout/create-cod-order")
    suspend fun createCodOrder(
        @Body body: CheckoutStartRequest
    ): Response<CheckoutEnvelope<CodOrderData>>

    @GET("checkout/{orderId}/status")
    suspend fun getCheckoutStatus(
        @Path("orderId") orderId: String
    ): Response<CheckoutEnvelope<CheckoutOrderStatusData>>

    @PATCH("checkout/admin/orders/{orderId}/status")
    suspend fun updateAdminOrderStatus(
        @Path("orderId") orderId: String,
        @Body body: AdminOrderStatusRequest
    ): Response<CheckoutEnvelope<AdminOrderStatusData>>

    @POST("checkout/admin/orders/{orderId}/cod/collect")
    suspend fun collectAdminCodPayment(
        @Path("orderId") orderId: String
    ): Response<CheckoutEnvelope<CodOrderData>>
}
