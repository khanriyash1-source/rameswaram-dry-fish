package com.rameswaram.dryfish.presentation.admin

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import coil.compose.AsyncImage
import com.rameswaram.dryfish.domain.model.Order
import com.rameswaram.dryfish.domain.model.OrderStatus
import com.rameswaram.dryfish.domain.model.PaymentMethod
import com.rameswaram.dryfish.domain.model.User
import com.rameswaram.dryfish.utils.formatDate
import com.rameswaram.dryfish.utils.toRupees

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminOrdersScreen(
    viewModel: AdminViewModel,
    onBack: () -> Unit
) {
    val uiState by viewModel.uiState.collectAsState()

    LaunchedEffect(Unit) {
        viewModel.loadOrders()
        viewModel.loadUsers() // Load users along with orders
    }

    var selectedFilter by remember { mutableStateOf<OrderStatus?>(null) }
    var searchQuery by remember { mutableStateOf("") }

    val filteredOrders = if (selectedFilter == null) uiState.orders
    else uiState.orders.filter { it.status == selectedFilter }

    val searchedOrders = remember(filteredOrders, searchQuery) {
        if (searchQuery.isBlank()) filteredOrders
        else filteredOrders.filter { order ->
            order.shippingAddress.name.contains(searchQuery, ignoreCase = true) ||
            order.shippingAddress.phone.contains(searchQuery, ignoreCase = true) ||
            order.orderNumber.contains(searchQuery, ignoreCase = true) ||
            order.shippingAddress.city.contains(searchQuery, ignoreCase = true) ||
            order.items.any { it.productName.contains(searchQuery, ignoreCase = true) }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Orders") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    IconButton(onClick = { viewModel.loadOrders() }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    titleContentColor = MaterialTheme.colorScheme.onPrimary,
                    navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
                    actionIconContentColor = MaterialTheme.colorScheme.onPrimary
                )
            )
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            // Filter chips (horizontally scrollable)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                FilterChip(
                    selected = selectedFilter == null,
                    onClick = { selectedFilter = null },
                    label = { Text("All", fontSize = 12.sp) }
                )
                OrderStatus.entries.forEach { status ->
                    FilterChip(
                        selected = selectedFilter == status,
                        onClick = { selectedFilter = status },
                        label = { Text(status.name, fontSize = 12.sp) }
                    )
                }
            }

            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Search by name, phone, order#...") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                trailingIcon = {
                    if (searchQuery.isNotEmpty())
                        IconButton(onClick = { searchQuery = "" }) {
                            Icon(Icons.Default.Clear, contentDescription = "Clear")
                        }
                },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)
                )
            )

            uiState.error?.let { error ->
                Text(
                    text = error,
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                )
            }

            if (uiState.isLoading && uiState.orders.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator()
                }
            } else if (searchedOrders.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        if (selectedFilter == null) "No orders yet."
                        else "No ${selectedFilter?.name?.lowercase()} orders.",
                        modifier = Modifier.padding(32.dp),
                        color = Color.Gray
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(searchedOrders, key = { it.id }) { order ->
                        OrderCard(
                            order = order,
                            users = uiState.users,
                            onStatusChange = { status ->
                                viewModel.updateOrderStatus(order.id, status)
                            },
                            onCollectCod = {
                                viewModel.collectCodPayment(order.id)
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderCard(
    order: Order,
    users: List<User>,
    onStatusChange: (OrderStatus) -> Unit,
    onCollectCod: () -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    var showStatusMenu by remember { mutableStateOf(false) }

    val customerUser = remember(order.userId, users) {
        users.find { it.id == order.userId }
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(order.orderNumber, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    customerUser?.let { user ->
                        Text("Customer: ${user.name}", fontSize = 13.sp, color = Color.Gray)
                    }
                }
                OrderStatusChip(order.status)
            }

            Spacer(Modifier.height(8.dp))
            Text("Total: ${order.total.toRupees()}", fontSize = 14.sp)
            val itemsText = if (order.items.isEmpty()) "Items data not available" else "Items: ${order.items.size}"
            Text(itemsText, fontSize = 13.sp, color = Color.Gray)
            Text("Payment: ${order.paymentMethod.displayName()} • ${order.paymentStatus}", fontSize = 13.sp, color = Color.Gray)
            if (order.paymentMethod == PaymentMethod.COD) {
                Text("COD Status: ${order.cod?.status ?: order.paymentStatus}", fontSize = 13.sp, color = Color.Gray)
            }
            Text("Ordered: ${order.createdAt.formatDate()}", fontSize = 12.sp, color = Color.Gray)

            if (order.paymentMethod == PaymentMethod.COD && order.paymentStatus == "PENDING") {
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = onCollectCod,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Mark COD Payment Collected")
                }
            }

            Spacer(Modifier.height(8.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(onClick = { expanded = !expanded }) {
                    Text(if (expanded) "Hide Details" else "Show Details")
                }

                Box {
                    TextButton(onClick = { showStatusMenu = true }) {
                        Text("Update Status", color = Color(0xFF1565C0))
                    }
                    DropdownMenu(
                        expanded = showStatusMenu,
                        onDismissRequest = { showStatusMenu = false }
                    ) {
                        OrderStatus.entries.forEach { status ->
                            DropdownMenuItem(
                                text = { Text(status.displayName()) },
                                onClick = {
                                    onStatusChange(status)
                                    showStatusMenu = false
                                }
                            )
                        }
                    }
                }
            }

            if (expanded) {
                // Customer Details
                Spacer(Modifier.height(12.dp))
                Text("Customer Details", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Spacer(Modifier.height(4.dp))
                Column {
                    Text("Name: ${order.shippingAddress.name}", fontSize = 13.sp, color = Color.Gray)
                    Text("Phone: ${order.shippingAddress.phone}", fontSize = 13.sp, color = Color.Gray)
                    customerUser?.email?.let { email ->
                        Text("Email: $email", fontSize = 13.sp, color = Color.Gray)
                    }
                }

                // Shipping Address
                Spacer(Modifier.height(12.dp))
                Text("Shipping Address", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Spacer(Modifier.height(4.dp))
                Text(order.shippingAddress.formattedForDisplay, fontSize = 13.sp, color = Color.Gray)

                // Items
                Spacer(Modifier.height(12.dp))
                Text("Items", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Spacer(Modifier.height(4.dp))
                order.items.forEach { item ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        AsyncImage(
                            model = item.productImage,
                            contentDescription = null,
                            modifier = Modifier.size(56.dp).clip(RoundedCornerShape(8.dp)),
                            contentScale = ContentScale.Crop
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.productName, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${item.weight} × ${item.quantity} @ ${item.price.toRupees()}/item",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Text(
                            (item.price * item.quantity).toRupees(),
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }

                // Order Summary (Financials & Details)
                Spacer(Modifier.height(12.dp))
                Text("Order Summary", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Spacer(Modifier.height(4.dp))
                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("Subtotal:", fontSize = 13.sp, color = Color.Gray)
                        Text(order.subtotal.toRupees(), fontSize = 13.sp, color = Color.Gray)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("Delivery Charge:", fontSize = 13.sp, color = Color.Gray)
                        Text(order.deliveryCharge.toRupees(), fontSize = 13.sp, color = Color.Gray)
                    }
                    if (order.discount > 0) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Discount:", fontSize = 13.sp, color = Color.Gray)
                            Text("- ${order.discount.toRupees()}", fontSize = 13.sp, color = Color.Gray)
                        }
                    }
                    Divider(modifier = Modifier.padding(vertical = 4.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("Total:", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(order.total.toRupees(), fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    }
                    order.couponApplied?.let {
                        Text("Coupon: $it", fontSize = 12.sp, color = Color.Green)
                    }
                    order.paymentId?.let {
                        Text("Payment ID: $it", fontSize = 12.sp, color = Color.Gray)
                    }
                    order.cod?.let { cod ->
                        Text("COD Status: ${cod.status}", fontSize = 12.sp, color = Color.Gray)
                        cod.collectedAt?.let { collectedAt ->
                            Text("COD Collected: ${collectedAt.formatDate()}", fontSize = 12.sp, color = Color.Gray)
                        }
                    }
                    order.notes?.let {
                        Text("Notes: $it", fontSize = 12.sp, color = Color.Gray)
                    }
                    order.estimatedDelivery?.let {
                        Text("Estimated Delivery: ${it.formatDate()}", fontSize = 12.sp, color = Color.Gray)
                    }
                    Text("Last Updated: ${order.updatedAt.formatDate()}", fontSize = 12.sp, color = Color.Gray)
                }
            }
        }
    }
}


@Composable
private fun OrderStatusChip(status: OrderStatus) {
    val color = when (status) {
        OrderStatus.PENDING -> Color(0xFFF57F17)
        OrderStatus.CONFIRMED -> Color(0xFF1565C0)
        OrderStatus.PROCESSING -> Color(0xFF6A1B9A)
        OrderStatus.SHIPPED -> Color(0xFF2E7D32)
        OrderStatus.DELIVERED -> Color(0xFF1B5E20)
        OrderStatus.CANCELLED -> Color(0xFFC62828)
        OrderStatus.RETURNED -> Color(0xFFE65100)
    }
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = color.copy(alpha = 0.15f)
    ) {
        Text(
            status.name,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            color = color,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold
        )
    }
}
