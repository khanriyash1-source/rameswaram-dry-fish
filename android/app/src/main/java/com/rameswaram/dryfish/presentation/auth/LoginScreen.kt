package com.rameswaram.dryfish.presentation.auth

import android.app.Activity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.rameswaram.dryfish.R
import com.rameswaram.dryfish.utils.Constants
import kotlinx.coroutines.delay
import org.koin.androidx.compose.koinViewModel

@Composable
fun LoginScreen(
    onLoginSuccess: () -> Unit,
    viewModel: AuthViewModel = koinViewModel()
) {
    val uiState by viewModel.uiState.collectAsState()
    val context = LocalContext.current

    LaunchedEffect(uiState.isLoggedIn) {
        if (uiState.isLoggedIn) onLoginSuccess()
    }

    LaunchedEffect(uiState.isLoading) {
        if (uiState.isLoading) {
            delay(15000)
            viewModel.setError("Login timed out. Please try again.")
        }
    }

    val launcher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val task = GoogleSignIn.getSignedInAccountFromIntent(result.data)
            try {
                val account = task.getResult(ApiException::class.java)
                if (account != null) {
                    val token = account.idToken
                    if (token != null) {
                        viewModel.handleGoogleSignInResult(
                            idToken = token,
                            googleUserId = account.id,
                            displayName = account.displayName,
                            email = account.email,
                            photoUrl = account.photoUrl?.toString()
                        )
                    } else {
                        viewModel.setError(
                            "Google Sign-In failed. The app's signing certificate is not registered. " +
                            "Please reinstall from Play Store or contact support."
                        )
                    }
                }
            } catch (e: ApiException) {
                val msg = when (e.statusCode) {
                    12501 -> "Sign-in cancelled. Please try again."
                    12500 -> "Sign-in failed (12500). This is usually a Play Store signing certificate issue. Try reinstalling."
                    else -> "Google Sign-In error: ${e.localizedMessage ?: "Unknown error (${e.statusCode})"}"
                }
                viewModel.setError(msg)
            }
        }
    }

    val bgColor = androidx.compose.ui.graphics.Color(0xFF00B4D8)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(bgColor)
    ) {
        Image(
            painter = painterResource(id = R.drawable.login_screen),
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier.fillMaxSize()
        )

        // Clickable overlay aligned with purple button in image (bottom ~76-88% of screen)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(start = 24.dp, end = 24.dp)
                .padding(bottom = 90.dp),
            contentAlignment = Alignment.BottomCenter
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(135.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = !uiState.isLoading) {
                        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                            .requestIdToken(Constants.WEB_CLIENT_ID)
                            .requestEmail()
                            .build()
                        val signInClient = GoogleSignIn.getClient(context, gso)
                        launcher.launch(signInClient.signInIntent)
                    }
            ) {
                if (uiState.isLoading) {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(22.dp),
                            color = androidx.compose.ui.graphics.Color.White,
                            strokeWidth = 2.dp
                        )
                    }
                }
            }
        }

        if (uiState.error != null) {
            Surface(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(horizontal = 24.dp, vertical = 16.dp),
                shape = RoundedCornerShape(6.dp),
                color = androidx.compose.ui.graphics.Color(0xCC000000)
            ) {
                Text(
                    text = uiState.error ?: "",
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    color = androidx.compose.ui.graphics.Color.White,
                    fontSize = 14.sp
                )
            }
        }
    }
}
