package com.rameswaram.dryfish.data.api

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.rameswaram.dryfish.BuildConfig
import com.rameswaram.dryfish.utils.Constants
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.tasks.await
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object RetrofitClient {

    private var apiService: ApiService? = null
    private var tokenProvider: (() -> String?)? = null
    private var prefs: SharedPreferences? = null
    private val apiHost: String by lazy { Uri.parse(Constants.BASE_URL).host.orEmpty() }

    fun init(context: Context) {
        val sharedPrefs = context.getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
        prefs = sharedPrefs
        tokenProvider = { sharedPrefs.getString(Constants.KEY_AUTH_TOKEN, null) }
    }

    private fun freshFirebaseToken(): String? {
        return try {
            runBlocking {
                FirebaseAuth.getInstance().currentUser?.getIdToken(false)?.await()?.token
            }?.takeIf { it.isNotBlank() }
        } catch (e: Exception) {
            Log.w("RetrofitClient", "Could not refresh Firebase ID token: ${e.message}")
            null
        }
    }

    private val authInterceptor = Interceptor { chain ->
        val original = chain.request()
        val isApiRequest = original.url.host.equals(apiHost, ignoreCase = true)
        val token = if (isApiRequest) {
            freshFirebaseToken() ?: tokenProvider?.invoke()?.takeIf { it.isNotBlank() }
        } else {
            null
        }
        val requestBuilder = original.newBuilder()
        if (isApiRequest) {
            requestBuilder
                .header("X-App-Platform", "android")
                .header("X-App-Version-Code", BuildConfig.VERSION_CODE.toString())
                .header("X-App-Version-Name", BuildConfig.VERSION_NAME)
        }
        if (!token.isNullOrEmpty()) {
            if (token != prefs?.getString(Constants.KEY_AUTH_TOKEN, null)) {
                prefs?.edit()?.putString(Constants.KEY_AUTH_TOKEN, token)?.apply()
            }
            requestBuilder.header("Authorization", "Bearer $token")
        }
        chain.proceed(requestBuilder.build())
    }

    private val loggingInterceptor = HttpLoggingInterceptor().apply {
        redactHeader("Authorization")
        level = if (android.util.Log.isLoggable("OkHttp", android.util.Log.DEBUG))
            HttpLoggingInterceptor.Level.BASIC else HttpLoggingInterceptor.Level.NONE
    }

    val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .addInterceptor(authInterceptor)
            .addInterceptor(loggingInterceptor)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    private val retrofit: Retrofit by lazy {
        Retrofit.Builder()
            .baseUrl(Constants.BASE_URL)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }

    fun getApiService(): ApiService {
        if (apiService == null) {
            apiService = retrofit.create(ApiService::class.java)
        }
        return apiService ?: retrofit.create(ApiService::class.java)
    }
}
