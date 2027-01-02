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

  static Future<Map<String, dynamic>> delete(String path, [Map<String, dynamic>? body]) =>
      _request('DELETE', path, body: body);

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

// Room and Bed API Helpers (static methods on ApiClient)
extension ApiClientRoomBedHelpers on ApiClient {
  static Future<Map<String, dynamic>> createRoomsWithBeds(
    String hostelId,
    List<Map<String, dynamic>> rooms,
  ) async {
    final payload = {
      'hostelId': hostelId,
      'rooms': rooms.map((r) => {
        'floor': r['floor'],
        'number': r['number'].toString(),
        'sharing': r['sharing'],
        'baseRentRupees': r['baseRentRupees'] ?? ((r['baseRentPaise'] as num? ?? 0) / 100),
        'hasAc': r['hasAc'] ?? false,
        'amenities': r['amenities'] ?? ['WiFi'],
      }).toList(),
    };
    return ApiClient.post('/rooms/bulk', payload);
  }

  static Future<Map<String, dynamic>> updateRoom(
    String roomId,
    Map<String, dynamic> data,
  ) async {
    return ApiClient.patch('/rooms/$roomId', data);
  }

  static Future<Map<String, dynamic>> updateBedStatus(
    String bedId,
    String status,
  ) async {
    return ApiClient.patch('/beds/$bedId/status', {'status': status});
  }

  static Future<Map<String, dynamic>> transferResident(
    String residentId,
    String targetBedId,
  ) async {
    return ApiClient.post('/beds/transfer', {
      'residentId': residentId,
      'targetBedId': targetBedId,
    });
  }

  static Future<Map<String, dynamic>> getBedMap(String? hostelId) async {
    final hq = hostelId != null && hostelId.isNotEmpty ? '?hostelId=$hostelId' : '';
    return ApiClient.get('/bed-map$hq');
  }

  static Future<Map<String, dynamic>> getBedLimitInfo(String hostelId) async {
    final res = await ApiClient.get('/bed-map?hostelId=$hostelId');
    final usage = res['planUsage'];
    return usage is Map<String, dynamic> ? usage : {};
  }

  // Detail fetchers mapped to existing list endpoints (backend has no single-item GET for these)
  static Future<InvoiceModel> getInvoiceDetail(String invoiceId) async {
    final res = await ApiClient.get('/invoices');
    final list = (res['invoices'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
    final match = list.firstWhere((e) => (e['_id'] ?? e['id'])?.toString() == invoiceId, orElse: () => {});
    if (match.isEmpty) throw const ApiException('Invoice not found', 404);
    return InvoiceModel.fromJson(match);
  }

  static Future<ResidentDetailModel> getResidentDetail(String residentId) async {
    final res = await ApiClient.get('/residents');
    final list = (res['residents'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
    final match = list.firstWhere((e) => (e['_id'] ?? e['id'])?.toString() == residentId, orElse: () => {});
    if (match.isEmpty) throw const ApiException('Resident not found', 404);
    return ResidentDetailModel.fromJson(match);
  }

  static Future<LeaveModel> getLeaveDetail(String leaveId) async {
    final res = await ApiClient.get('/leaves');
    final list = (res['leaves'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
    final match = list.firstWhere((e) => (e['_id'] ?? e['id'])?.toString() == leaveId, orElse: () => {});
    if (match.isEmpty) throw const ApiException('Leave request not found', 404);
    return LeaveModel.fromJson(match);
  }

  static Future<ComplaintModel> getComplaintDetail(String complaintId) async {
    final res = await ApiClient.get('/complaints');
    final list = (res['complaints'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
    final match = list.firstWhere((e) => (e['_id'] ?? e['id'])?.toString() == complaintId, orElse: () => {});
    if (match.isEmpty) throw const ApiException('Complaint not found', 404);
    return ComplaintModel.fromJson(match);
  }

  static Future<Map<String, dynamic>> updateComplaintStatus(
    String complaintId,
    String status,
    String note,
  ) async {
    return ApiClient.patch('/complaints/$complaintId/status', {
      'status': status,
      'note': note,
    });
  }

  static Future<Map<String, dynamic>> updateLeaveDecision(
    String leaveId,
    String status, {
    String? rejectionReason,
  }) async {
    final payload = {'status': status};
    if (rejectionReason != null) {
      payload['rejectionReason'] = rejectionReason;
    }
    return ApiClient.patch('/leaves/$leaveId/decision', payload);
  }

  static Future<Map<String, dynamic>> recordPaymentForInvoice(
    String hostelId,
    String residentId,
    num amountRupees,
    String mode,
  ) async {
    return ApiClient.post('/payments', {
      'hostelId': hostelId,
      'residentId': residentId,
      'amountRupees': amountRupees,
      'mode': mode,
      'reference': 'MOB-${DateTime.now().millisecondsSinceEpoch}',
    });
  }

  static Future<String> getInvoicePdfUrl(String invoiceId) async {
    return '/billing/invoices/$invoiceId/pdf';
  }

  static Future<String> getBillingCsvExportUrl(String? hostelId) async {
    final hq = hostelId != null && hostelId.isNotEmpty ? '?hostelId=$hostelId' : '';
    return '/billing/export-csv$hq';
  }

  static Future<String> getOccupancyCsvUrl(String? hostelId) async {
    final hq = hostelId != null && hostelId.isNotEmpty ? '?hostelId=$hostelId' : '';
    return '/residents/export-occupancy-csv$hq';
  }

  static Future<Map<String, dynamic>> submitHostelCreation(
    String name,
    String code,
    String address,
    String city,
    String type,
    String curfewTime,
  ) async {
    return ApiClient.post('/hostels', {
      'name': name,
      'code': code,
      'address': address,
      'city': city,
      'type': type,
      'curfewTime': curfewTime,
    });
  }

  static Future<Map<String, dynamic>> updateHostel(
    String hostelId,
    Map<String, dynamic> data,
  ) async {
    return ApiClient.patch('/hostels/$hostelId', data);
  }

  static Future<Map<String, dynamic>> inviteStaff(
    String name,
    String phone,
    String email,
    String role,
    List<String> hostelIds,
  ) async {
    return ApiClient.post('/staff', {
      'name': name,
      'phone': phone,
      'email': email,
      'role': role,
      'hostelIds': hostelIds,
    });
  }

  static Future<Map<String, dynamic>> getSubscriptionDetails(String orgId) async {
    return ApiClient.get('/subscription');
  }

  static Future<Map<String, dynamic>> submitGateEntry(
    String hostelId,
    String? residentId,
    String? qrCode,
    String direction,
  ) async {
    return ApiClient.post('/gate-logs', {
      'hostelId': hostelId,
      if (residentId != null && residentId.isNotEmpty) 'residentId': residentId,
      if (qrCode != null && qrCode.isNotEmpty) 'qrCode': qrCode,
      'direction': direction,
      'clientId': 'mob-${DateTime.now().microsecondsSinceEpoch}',
      'method': qrCode != null && qrCode.isNotEmpty ? 'qr' : 'search',
    });
  }

  static Future<Map<String, dynamic>> syncOfflineGateLogs(
    String hostelId,
    List<Map<String, dynamic>> logs,
  ) async {
    return ApiClient.post('/gate-logs/sync', {
      'entries': logs,
    });
  }

  static Future<Map<String, dynamic>> submitVisitorCheckIn(
    String hostelId,
    String visitorName,
    String? residentId,
    String? phone,
  ) async {
    return ApiClient.post('/visitors', {
      'hostelId': hostelId,
      'name': visitorName,
      if (residentId != null && residentId.isNotEmpty) 'residentId': residentId,
      'phone': phone ?? '',
      'purpose': 'Visit',
    });
  }

  static Future<Map<String, dynamic>> submitVisitorCheckOut(
    String visitorLogId,
  ) async {
    return ApiClient.patch('/visitors/$visitorLogId/checkout', {});
  }

  static Future<Map<String, dynamic>> publishNotice(
    String hostelId,
    String title,
    String content,
    String? category,
  ) async {
    return ApiClient.post('/notices', {
      'hostelId': hostelId,
      'title': title,
      'body': content,
      'audienceType': 'hostel',
    });
  }

  static Future<Map<String, dynamic>> uploadDocument(
    String residentId,
    String documentType,
    String filePath,
  ) async {
    return ApiClient.post('/residents/$residentId/kyc', {
      'type': documentType,
      'fileRef': filePath,
    });
  }
}
