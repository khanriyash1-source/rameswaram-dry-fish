package com.rameswaram.dryfish.data.repository

import android.content.Context
import android.net.Uri
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.rameswaram.dryfish.data.api.ApiService
import com.rameswaram.dryfish.data.api.CheckoutResult
import com.rameswaram.dryfish.data.api.UploadResponse
import com.rameswaram.dryfish.data.api.executeCheckoutCall
import com.rameswaram.dryfish.domain.model.AdminOrderStatusRequest
import com.rameswaram.dryfish.domain.model.Order
import com.rameswaram.dryfish.domain.model.OrderStatus
import com.rameswaram.dryfish.domain.model.Product
import com.rameswaram.dryfish.domain.model.SKU
import com.rameswaram.dryfish.domain.model.User
import com.rameswaram.dryfish.utils.Constants
import com.rameswaram.dryfish.utils.Resource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlin.coroutines.resume
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.InputStream

class AdminRepository(
    private val firestore: FirebaseFirestore,
    private val context: Context,
    private val auth: FirebaseAuth,
    private val apiService: ApiService
) {
    companion object {
        private const val TAG = "DryFishAdmin"
        private const val AUTH_READY_TIMEOUT_MS = 10_000L
        private const val MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024
        private val ALLOWED_IMAGE_MIME_TYPES = setOf("image/jpeg", "image/png", "image/webp")
    }

    /**
     * Cold-start guard: FirebaseAuth restores the persisted session
     * asynchronously, so the first admin query can fire while
     * request.auth is still null and fail with PERMISSION_DENIED.
     * Returns immediately when already signed in (zero cost).
     */
    private suspend fun awaitAuthReady() {
        if (auth.currentUser != null) return
        try {
            withTimeout(AUTH_READY_TIMEOUT_MS) {
                suspendCancellableCoroutine<Unit> { cont ->
                    lateinit var listener: FirebaseAuth.AuthStateListener
                    listener = FirebaseAuth.AuthStateListener { firebaseAuth ->
                        if (firebaseAuth.currentUser != null && cont.isActive) {
                            auth.removeAuthStateListener(listener)
                            cont.resume(Unit)
                        }
                    }
                    auth.addAuthStateListener(listener)
                    cont.invokeOnCancellation { auth.removeAuthStateListener(listener) }
                    if (auth.currentUser != null && cont.isActive) {
                        auth.removeAuthStateListener(listener)
                        cont.resume(Unit)
                    }
                }
            }
        } catch (e: TimeoutCancellationException) {
            Log.w(TAG, "awaitAuthReady: timed out waiting for auth restore")
        }
    }

    private fun isPermissionDenied(e: Exception): Boolean =
        e is FirebaseFirestoreException && e.code == FirebaseFirestoreException.Code.PERMISSION_DENIED

    /** Runs a Firestore read after auth is ready; retries once on PERMISSION_DENIED. */
    private suspend fun <T> withAuthReady(block: suspend () -> T): T {
        awaitAuthReady()
        return try {
            block()
        } catch (e: Exception) {
            if (isPermissionDenied(e) && auth.currentUser != null) {
                Log.w(TAG, "withAuthReady: denied on first attempt, retrying once")
                delay(1500)
                awaitAuthReady()
                block()
            } else {
                throw e
            }
        }
    }

    suspend fun getProducts(): Resource<List<Product>> {
        return try {
            Log.d(TAG, "getProducts")

            // 1. Load local products from JSON
            val localJson = context.assets.open("products.json").bufferedReader().use { it.readText() }
            val localType = object : TypeToken<Map<String, List<Product>>>() {}.type
            val localResponse: Map<String, List<Product>> = Gson().fromJson(localJson, localType)
            val localProducts = (localResponse["products"] ?: emptyList()).map { p ->
                p.copy(images = p.images.map { "file:///android_asset/images/$it" })
            }

            // 2. Load Firestore products (isolated: failure doesn't block local products)
            val firestoreProducts = try {
                val docs = withAuthReady { firestore.collection("admin_products").get().await() }
                docs.mapNotNull { doc ->
                    val d = doc.data
                    val rawSkus = d["skus"] as? List<Map<String, Any>> ?: emptyList()
                    val skus = rawSkus.map { s ->
                        SKU(
                            id = s["id"] as? String ?: "",
                            weight = s["weight"] as? String ?: "",
                            price = (s["price"] as? Number)?.toDouble() ?: 0.0,
                            stock = (s["stock"] as? Number)?.toInt() ?: 0,
                            weightInGrams = (s["weightInGrams"] as? Number)?.toInt() ?: 0,
                            isAvailable = s["isAvailable"] as? Boolean ?: false,
                            mrp = (s["mrp"] as? Number)?.toDouble() ?: 0.0
                        )
                    }
                    Product(
                        id = d["id"] as? String ?: doc.id,
                        name = d["name"] as? String ?: "",
                        nameTamil = d["nameTamil"] as? String,
                        slug = d["slug"] as? String ?: "",
                        description = d["description"] as? String,
                        shortDesc = d["shortDesc"] as? String,
                        category = d["category"] as? String ?: "",
                        images = (d["images"] as? List<String>) ?: emptyList(),
                        skus = skus,
                        tags = (d["tags"] as? List<String>) ?: emptyList(),
                        isFeatured = d["isFeatured"] as? Boolean ?: false,
                        isBestseller = d["isBestseller"] as? Boolean ?: false,
                        rating = (d["rating"] as? Number)?.toDouble() ?: 0.0,
                        reviewCount = (d["reviewCount"] as? Number)?.toInt() ?: 0,
                        isEnabled = (d["isEnabled"] as? Boolean) ?: (d["enabled"] as? Boolean) ?: true
                    )
                }
            } catch (e: Exception) {
                Log.e(TAG, "getProducts: Firestore failed, using local only: ${e.message}", e)
                emptyList()
            }

            // 3. Merge: Firestore overrides local by product ID
            val merged = localProducts.associateBy { it.id }.toMutableMap()
            firestoreProducts.forEach { merged[it.id] = it }
            val allProducts = merged.values.toList()

            Log.d(TAG, "getProducts: local=${localProducts.size}, firestore=${firestoreProducts.size}, merged=${allProducts.size}")
            Resource.Success(allProducts)
        } catch (e: Exception) {
            Log.e(TAG, "getProducts: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to load products")
        }
    }

    suspend fun saveProduct(product: Product): Resource<Unit> {
        return try {
            Log.d(TAG, "saveProduct: id=${product.id}, name=${product.name}, skus=${product.skus.size}")
            product.skus.forEachIndexed { i, s ->
                Log.d(TAG, "  sku[$i]: id=${s.id}, weight=${s.weight}, price=${s.price}, stock=${s.stock}, mrp=${s.mrp}, grams=${s.weightInGrams}, avail=${s.isAvailable}")
            }
            firestore.collection("admin_products").document(product.id).set(product).await()
            Log.d(TAG, "saveProduct: SUCCESS for ${product.id}")
            Resource.Success(Unit)
        } catch (e: Exception) {
            Log.e(TAG, "saveProduct: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to save product")
        }
    }

    private fun readLimitedBytes(stream: InputStream, maxBytes: Int): ByteArray? {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val read = stream.read(buffer)
            if (read < 0) break
            total += read
            if (total > maxBytes) return null
            output.write(buffer, 0, read)
        }
        return output.toByteArray()
    }

    suspend fun uploadImage(uri: Uri): Resource<String> {
        return try {
            Log.d(TAG, "uploadImage: preparing authenticated upload")
            val declaredMime = context.contentResolver.getType(uri)?.lowercase()
            val mimeType = (when (declaredMime) {
                "image/jpg", "image/pjpeg" -> "image/jpeg"
                else -> declaredMime
            }) ?: return Resource.Error("Only JPEG, PNG, and WebP images are allowed.")
            if (mimeType !in ALLOWED_IMAGE_MIME_TYPES) {
                return Resource.Error("Only JPEG, PNG, and WebP images are allowed.")
            }

            val inputStream = withContext(Dispatchers.IO) {
                context.contentResolver.openInputStream(uri)
            } ?: return Resource.Error("Cannot open image")
            val bytes = withContext(Dispatchers.IO) {
                inputStream.use { readLimitedBytes(it, MAX_IMAGE_UPLOAD_BYTES) }
            } ?: return Resource.Error("Image must be 10 MB or smaller.")

            val extension = when (mimeType) {
                "image/png" -> "png"
                "image/webp" -> "webp"
                else -> "jpg"
            }
            val requestBody = bytes.toRequestBody(mimeType.toMediaTypeOrNull())
            val multipart = MultipartBody.Part.createFormData("image", "upload.$extension", requestBody)

            val response = apiService.uploadImage(multipart)
            if (!response.isSuccessful) {
                val errorBody = runCatching {
                    response.errorBody()?.string()?.let { Gson().fromJson(it, UploadResponse::class.java) }
                }.getOrNull()
                val message = when (response.code()) {
                    413 -> "Image must be 10 MB or smaller."
                    415 -> "Only JPEG, PNG, and WebP images are allowed."
                    429 -> "Too many uploads. Please wait and try again."
                    401, 403 -> "Admin sign-in required to upload images."
                    426 -> errorBody?.message ?: "Please update the app to upload images."
                    else -> errorBody?.message ?: "Upload failed (HTTP ${response.code()})"
                }
                Log.w(TAG, "uploadImage: failed HTTP ${response.code()} code=${errorBody?.code}")
                Resource.Error(message)
            } else {
                val body = response.body()
                val url = body?.data?.url
                if (body?.success == true && !url.isNullOrBlank()) {
                    Log.d(TAG, "uploadImage: SUCCESS")
                    Resource.Success(url)
                } else {
                    Resource.Error(body?.message ?: "Upload failed")
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "uploadImage: FAILED: ${e.message}")
            Resource.Error("Upload error: ${e.message ?: "Unknown error"}")
        }
    }

    suspend fun deleteProduct(productId: String): Resource<Unit> {
        return try {
            Log.d(TAG, "deleteProduct: id=$productId")
            firestore.collection("admin_products").document(productId).delete().await()
            Resource.Success(Unit)
        } catch (e: Exception) {
            Log.e(TAG, "deleteProduct: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to delete product")
        }
    }

    suspend fun getAllOrders(): Resource<List<Order>> {
        return try {
            Log.d(TAG, "getAllOrders")
            val docs = withAuthReady {
                firestore.collection("all_orders")
                    .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
                    .get().await()
            }
            val orders = docs.mapNotNull { it.toObject(Order::class.java) }
            Resource.Success(orders)
        } catch (e: Exception) {
            Log.e(TAG, "getAllOrders: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to load orders")
        }
    }

    suspend fun updateOrderStatus(orderId: String, status: OrderStatus): Resource<Unit> {
        return try {
            Log.d(TAG, "updateOrderStatus: orderId=$orderId, status=$status")
            when (
                val result = executeCheckoutCall {
                    apiService.updateAdminOrderStatus(
                        orderId = orderId,
                        body = AdminOrderStatusRequest(status = status.name)
                    )
                }
            ) {
                is CheckoutResult.Success -> Resource.Success(Unit)
                is CheckoutResult.Pending -> Resource.Error(result.message)
                is CheckoutResult.Error -> Resource.Error(result.message)
            }
        } catch (e: Exception) {
            Log.e(TAG, "updateOrderStatus: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to update order status")
        }
    }

    suspend fun collectCodPayment(orderId: String): Resource<Unit> {
        return try {
            Log.d(TAG, "collectCodPayment: orderId=$orderId")
            when (val result = executeCheckoutCall { apiService.collectAdminCodPayment(orderId) }) {
                is CheckoutResult.Success -> Resource.Success(Unit)
                is CheckoutResult.Pending -> Resource.Error(result.message)
                is CheckoutResult.Error -> Resource.Error(result.message)
            }
        } catch (e: Exception) {
            Log.e(TAG, "collectCodPayment: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to confirm Cash on Delivery collection")
        }
    }

    suspend fun getAllUsers(): Resource<List<User>> {
        return try {
            Log.d(TAG, "getAllUsers")
            val docs = withAuthReady { firestore.collection("users").get().await() }
            val users = docs.mapNotNull { doc ->
                val data = doc.data
                User(
                    id = data["id"] as? String ?: doc.id,
                    name = data["name"] as? String ?: "",
                    email = data["email"] as? String ?: "",
                    phone = data["phone"] as? String,
                    avatar = data["avatar"] as? String,
                    totalSpent = data["totalSpent"] as? Double ?: 0.0,
                    orderCount = (data["orderCount"] as? Long)?.toInt() ?: 0,
                    isTamilLanguage = data["isTamilLanguage"] as? Boolean ?: false,
                    createdAt = data["createdAt"] as? String ?: ""
                )
            }
            Resource.Success(users)
        } catch (e: Exception) {
            Log.e(TAG, "getAllUsers: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to load users")
        }
    }

    suspend fun getDashboardStats(): Resource<DashboardStats> {
        return try {
            val productsCount = withAuthReady { firestore.collection("admin_products").get().await() }.size()
            val ordersCount = withAuthReady { firestore.collection("all_orders").get().await() }.size()
            val usersCount = withAuthReady { firestore.collection("users").get().await() }.size()
            var totalRevenue = 0.0
            val orderDocs = withAuthReady { firestore.collection("all_orders").get().await() }
            for (doc in orderDocs) {
                totalRevenue += (doc.data["total"] as? Number)?.toDouble() ?: 0.0
            }
            Resource.Success(DashboardStats(productsCount, ordersCount, usersCount, totalRevenue))
        } catch (e: Exception) {
            Log.e(TAG, "getDashboardStats: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to load stats")
        }
    }

    suspend fun syncProductsFromAssets(): Resource<Int> {
        return try {
            Log.d(TAG, "syncProductsFromAssets: started")
            val json = context.assets.open("products.json").bufferedReader().use { it.readText() }
            val type = object : TypeToken<Map<String, List<Product>>>() {}.type
            val response: Map<String, List<Product>> = Gson().fromJson(json, type)
            val products = response["products"] ?: emptyList()
            val imageBase = Constants.BASE_URL.replace("/api/v1/", "") + "/images/"
            var count = 0
            for (product in products) {
                val existing = firestore.collection("admin_products").document(product.id).get().await()
                if (!existing.exists()) {
                    val updated = product.copy(
                        images = product.images.map { "$imageBase$it" }
                    )
                    firestore.collection("admin_products").document(updated.id).set(updated).await()
                    count++
                }
            }
            Log.d(TAG, "syncProductsFromAssets: added $count new products (skipped ${products.size - count} existing)")
            Resource.Success(count)
        } catch (e: Exception) {
            Log.e(TAG, "syncProductsFromAssets: FAILED: ${e.message}", e)
            Resource.Error(e.message ?: "Failed to sync products")
        }
    }
}

data class DashboardStats(
    val productsCount: Int = 0,
    val ordersCount: Int = 0,
    val usersCount: Int = 0,
    val totalRevenue: Double = 0.0
)
