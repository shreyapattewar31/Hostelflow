import 'package:shared_preferences/shared_preferences.dart';
import 'dart:convert';

class SecureStorageService {
  static const String _keyToken = 'secure_hf_token';
  static const String _keyUser = 'secure_hf_user';
  static const String _keyOrg = 'secure_hf_org';
  static const String _keySessionTimestamp = 'secure_hf_session_ts';
  static const String _keyRefreshToken = 'secure_hf_refresh_token';

  // Session expiry: 24 hours
  static const Duration _sessionExpiry = Duration(hours: 24);

  static Future<void> saveSecureToken(String token) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyToken, token);
    await prefs.setInt(_keySessionTimestamp, DateTime.now().millisecondsSinceEpoch);
  }

  static Future<String?> getSecureToken() async {
    final prefs = await SharedPreferences.getInstance();
    final timestamp = prefs.getInt(_keySessionTimestamp);
    
    // Check if session has expired
    if (timestamp != null) {
      final sessionAge = Duration(milliseconds: DateTime.now().millisecondsSinceEpoch - timestamp);
      if (sessionAge > _sessionExpiry) {
        // Session expired, clear all data
        await clearSession();
        return null;
      }
    }

    return prefs.getString(_keyToken);
  }

  static Future<void> saveSecureUser(Map<String, dynamic> userData) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyUser, jsonEncode(userData));
  }

  static Future<Map<String, dynamic>?> getSecureUser() async {
    final prefs = await SharedPreferences.getInstance();
    final userJson = prefs.getString(_keyUser);
    if (userJson == null) return null;
    
    try {
      return jsonDecode(userJson) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  static Future<void> saveSecureOrg(Map<String, dynamic> orgData) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyOrg, jsonEncode(orgData));
  }

  static Future<Map<String, dynamic>?> getSecureOrg() async {
    final prefs = await SharedPreferences.getInstance();
    final orgJson = prefs.getString(_keyOrg);
    if (orgJson == null) return null;
    
    try {
      return jsonDecode(orgJson) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  static Future<void> saveRefreshToken(String refreshToken) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyRefreshToken, refreshToken);
  }

  static Future<String?> getRefreshToken() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_keyRefreshToken);
  }

  static Future<void> clearSession() async {
    final prefs = await SharedPreferences.getInstance();
    await Future.wait([
      prefs.remove(_keyToken),
      prefs.remove(_keyUser),
      prefs.remove(_keyOrg),
      prefs.remove(_keySessionTimestamp),
      prefs.remove(_keyRefreshToken),
    ]);
  }

  static Future<bool> isSessionValid() async {
    final token = await getSecureToken();
    return token != null && token.isNotEmpty;
  }

  static Future<Duration?> getSessionRemainingTime() async {
    final prefs = await SharedPreferences.getInstance();
    final timestamp = prefs.getInt(_keySessionTimestamp);
    
    if (timestamp == null) return null;
    
    final sessionAge = Duration(
      milliseconds: DateTime.now().millisecondsSinceEpoch - timestamp,
    );
    
    final remaining = _sessionExpiry - sessionAge;
    return remaining.isNegative ? Duration.zero : remaining;
  }
}
