import 'package:razorpay_flutter/razorpay_flutter.dart';
import '../core/api_client.dart';

class PaymentService {
  static final _razorpay = Razorpay();
  static String? _orderId;
  static String? _hostelId;
  static String? _residentId;
  static String? _planId;
  static bool _isSubscriptionPayment = false;
  static Function(Map<String, dynamic>)? _onSuccess;
  static Function(dynamic)? _onError;

  static void init() {
    _razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS, _handlePaymentSuccess);
    _razorpay.on(Razorpay.EVENT_PAYMENT_ERROR, _handlePaymentError);
    _razorpay.on(Razorpay.EVENT_EXTERNAL_WALLET, _handleExternalWallet);
  }

  static Future<void> initiatePayment({
    required String hostelId,
    required String residentId,
    required num amountRupees,
    required String residentName,
    required String residentPhone,
    required Function(Map<String, dynamic>) onSuccess,
    required Function(dynamic) onError,
  }) async {
    _hostelId = hostelId;
    _residentId = residentId;
    _planId = null;
    _isSubscriptionPayment = false;
    _onSuccess = onSuccess;
    _onError = onError;

    try {
      // Create order on backend
      final orderRes = await ApiClient.post('/payments/create-order', {
        'amountRupees': amountRupees,
      });

      _orderId = orderRes['orderId']?.toString();

      final options = {
        'key': 'rzp_test_Hz8PiNE5B8GHRY', // Your test key
        'order_id': _orderId,
        'amount': (amountRupees * 100).toInt(),
        'name': 'HostelFlow',
        'description': 'Hostel Rent Payment',
        'prefill': {
          'contact': residentPhone,
          'email': 'resident@hostelflow.com',
          'name': residentName,
        },
        'theme': {
          'color': '#1F2937',
        },
        'retry': {'enabled': true, 'max_count': 3},
        'timeout': 600,
      };

      _razorpay.open(options);
    } catch (e) {
      _onError?.call(e);
    }
  }

  /// Initiate subscription upgrade payment
  static Future<void> initiateSubscriptionPayment({
    required String planId,
    required String planName,
    required num amountRupees,
    required Function(Map<String, dynamic>) onSuccess,
    required Function(dynamic) onError,
  }) async {
    _planId = planId;
    _isSubscriptionPayment = true;
    _hostelId = null;
    _residentId = null;
    _onSuccess = onSuccess;
    _onError = onError;

    try {
      // Create subscription order on backend
      final orderRes = await ApiClient.post('/payments/subscription/create-order', {
        'planId': planId,
        'amountRupees': amountRupees,
      });

      _orderId = orderRes['orderId']?.toString();

      final options = {
        'key': 'rzp_test_Hz8PiNE5B8GHRY', // Your test key
        'order_id': _orderId,
        'amount': (amountRupees * 100).toInt(),
        'name': 'HostelFlow',
        'description': 'Plan Upgrade: $planName',
        'prefill': {
          'email': 'owner@hostelflow.com',
          'name': 'HostelFlow Owner',
        },
        'theme': {
          'color': '#4F46E5',
        },
        'retry': {'enabled': true, 'max_count': 3},
        'timeout': 600,
      };

      _razorpay.open(options);
    } catch (e) {
      _onError?.call(e);
    }
  }

  static void _handlePaymentSuccess(PaymentSuccessResponse response) async {
    try {
      if (_isSubscriptionPayment && _planId != null && _onSuccess != null) {
        // Handle subscription payment
        final result = await ApiClient.post('/payments/subscription/verify', {
          'orderId': _orderId,
          'paymentId': response.paymentId,
          'signature': response.signature,
          'planId': _planId,
        });
        _onSuccess!(result);
      } else if (_hostelId != null && _residentId != null && _onSuccess != null) {
        // Handle resident rent payment
        final result = await ApiClient.post('/payments/verify', {
          'orderId': _orderId,
          'paymentId': response.paymentId,
          'signature': response.signature,
          'hostelId': _hostelId,
          'residentId': _residentId,
        });
        _onSuccess!(result);
      }
    } catch (e) {
      _onError?.call(e);
    }
  }

  static void _handlePaymentError(PaymentFailureResponse response) {
    _onError?.call('Payment failed: ${response.message}');
  }

  static void _handleExternalWallet(ExternalWalletResponse response) {
    _onError?.call('External wallet selected: ${response.walletName}');
  }

  static void dispose() {
    _razorpay.clear();
  }
}
