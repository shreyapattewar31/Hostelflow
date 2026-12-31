import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

class FirebaseService {
  static final FirebaseMessaging _firebaseMessaging = FirebaseMessaging.instance;
  static Function(Map<String, dynamic>)? _onNotificationReceived;

  static void _log(String message) {
    // Replace print with proper logging in production
    // For now, use a no-op in production
    // debugPrint('[FCM] $message');
  }

  static Future<void> init() async {
    try {
      // Initialize Firebase (requires google-services.json on Android)
      await Firebase.initializeApp();

      // Request notification permission (iOS)
      await _firebaseMessaging.requestPermission();

      // Get FCM token
      final token = await _firebaseMessaging.getToken();
      _log('Token: $token');

      // Handle foreground messages
      FirebaseMessaging.onMessage.listen((RemoteMessage message) {
        _onNotificationReceived?.call({
          'title': message.notification?.title ?? 'New Notification',
          'body': message.notification?.body ?? '',
          'data': message.data,
        });
      });

      // Handle background messages
      FirebaseMessaging.onBackgroundMessage(_backgroundMessageHandler);
    } catch (e) {
      _log('Init error: $e');
    }
  }

  static Future<void> _backgroundMessageHandler(RemoteMessage message) async {
    _log('Background message: ${message.notification?.title}');
  }

  static void setNotificationCallback(
    Function(Map<String, dynamic>) callback,
  ) {
    _onNotificationReceived = callback;
  }

  static Future<String?> getFCMToken() async {
    try {
      return await _firebaseMessaging.getToken();
    } catch (e) {
      _log('Token fetch error: $e');
      return null;
    }
  }

  static Future<void> subscribeToTopic(String topic) async {
    try {
      await _firebaseMessaging.subscribeToTopic(topic);
      _log('Subscribed to topic: $topic');
    } catch (e) {
      _log('Subscribe error: $e');
    }
  }

  static Future<void> unsubscribeFromTopic(String topic) async {
    try {
      await _firebaseMessaging.unsubscribeFromTopic(topic);
      _log('Unsubscribed from topic: $topic');
    } catch (e) {
      _log('Unsubscribe error: $e');
    }
  }
}
