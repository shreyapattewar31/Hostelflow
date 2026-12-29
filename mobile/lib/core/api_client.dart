import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'models.dart';

class ApiException implements Exception {
  final String message;
  final int statusCode;
  final String? code;

  const ApiException(this.message, this.statusCode, {this.code});

  @override
  String toString() => message;
}

class ApiClient {
  static const String _defaultApiBase = String.fromEnvironment(
    'API_BASE',
    defaultValue: 'http://10.0.2.2:3000/api',
  );

  static const String _keyApiBase = 'hf_api_base';
  static const String _keyToken = 'hf_token';
  static const String _keyUser = 'hf_user';
  static const String _keyOrg = 'hf_org';

  static String apiBase = _defaultApiBase;
  static String? token;
  static void Function()? onUnauthorized;

  static Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    apiBase = prefs.getString(_keyApiBase) ?? _defaultApiBase;
    token = prefs.getString(_keyToken);
  }

  static Future<void> setApiBase(String url) async {
    final cleaned = url.trim().replaceAll(RegExp(r'/+$'), '');
    apiBase = cleaned;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyApiBase, cleaned);
  }

  static Future<void> saveSession(String jwt, AuthUser user, OrganisationInfo? org) async {
    token = jwt;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyToken, jwt);
    await prefs.setString(_keyUser, jsonEncode(user.toJson()));
    if (org != null) {
      await prefs.setString(_keyOrg, jsonEncode(org.toJson()));
    } else {
      await prefs.remove(_keyOrg);
    }
  }

  static Future<SessionData?> loadSession() async {
    final prefs = await SharedPreferences.getInstance();
    final t = prefs.getString(_keyToken);
    final u = prefs.getString(_keyUser);
    final o = prefs.getString(_keyOrg);
    if (t == null || u == null) return null;
    token = t;
    return SessionData(
      token: t,
      user: AuthUser.fromJson(jsonDecode(u) as Map<String, dynamic>),
      org: o != null ? OrganisationInfo.fromJson(jsonDecode(o) as Map<String, dynamic>) : null,
    );
  }

  static Future<void> clearSession() async {
    token = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyToken);
    await prefs.remove(_keyUser);
    await prefs.remove(_keyOrg);
  }

  static Future<Map<String, dynamic>> get(String path) => _request('GET', path);

  static Future<Map<String, dynamic>> post(String path, [Map<String, dynamic>? body]) =>
      _request('POST', path, body: body);

  static Future<Map<String, dynamic>> patch(String path, [Map<String, dynamic>? body]) =>
      _request('PATCH', path, body: body);

  static Future<Map<String, dynamic>> delete(String path) => _request('DELETE', path);

  static Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final uri = Uri.parse('$apiBase$path');
    final headers = <String, String>{
      'Content-Type': 'application/json',
      if (token != null && token!.isNotEmpty) 'Authorization': 'Bearer $token',
    };

    http.Response res;
    if (method == 'GET') {
      res = await http.get(uri, headers: headers).timeout(const Duration(seconds: 12));
    } else if (method == 'POST') {
      res = await http
          .post(uri, headers: headers, body: body != null ? jsonEncode(body) : null)
          .timeout(const Duration(seconds: 12));
    } else if (method == 'DELETE') {
      res = await http.delete(uri, headers: headers).timeout(const Duration(seconds: 12));
    } else {
      res = await http
          .patch(uri, headers: headers, body: body != null ? jsonEncode(body) : null)
          .timeout(const Duration(seconds: 12));
    }

    Map<String, dynamic> data = {};
    try {
      final decoded = jsonDecode(res.body);
      if (decoded is Map<String, dynamic>) {
        data = decoded;
      }
    } catch (_) {
      data = {};
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      if (res.statusCode == 401 && !path.startsWith('/auth/')) {
        await clearSession();
        onUnauthorized?.call();
      }
      throw ApiException(
        (data['error'] ?? 'Request failed (${res.statusCode})').toString(),
        res.statusCode,
        code: data['code']?.toString(),
      );
    }

    return data;
  }
}

final _inrWhole = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
final _inrDec = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);

String formatINR(num? paise) {
  final rupees = (paise ?? 0) / 100.0;
  return rupees % 1 == 0 ? _inrWhole.format(rupees) : _inrDec.format(rupees);
}

String formatDate(dynamic value) {
  if (value == null) return '—';
  final dt = DateTime.tryParse(value.toString())?.toLocal();
  if (dt == null) return '—';
  return DateFormat('dd MMM yyyy').format(dt);
}

String formatDateTime(dynamic value) {
  if (value == null) return '—';
  final dt = DateTime.tryParse(value.toString())?.toLocal();
  if (dt == null) return '—';
  return DateFormat('dd MMM, hh:mm a').format(dt);
}
