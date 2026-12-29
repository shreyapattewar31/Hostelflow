class AuthUser {
  final String id;
  final String name;
  final String phone;
  final String? email;
  final String role;
  final String? orgId;
  final List<String> hostelIds;
  final String? residentId;

  const AuthUser({
    required this.id,
    required this.name,
    required this.phone,
    this.email,
    required this.role,
    this.orgId,
    required this.hostelIds,
    this.residentId,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: (json['id'] ?? json['_id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      email: json['email']?.toString(),
      role: (json['role'] ?? 'resident').toString(),
      orgId: json['orgId']?.toString(),
      hostelIds: (json['hostelIds'] as List<dynamic>? ?? [])
          .map((e) => e is Map ? (e['_id'] ?? e['id'] ?? '').toString() : e.toString())
          .where((s) => s.isNotEmpty)
          .toList(),
      residentId: json['residentId']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone': phone,
        'email': email,
        'role': role,
        'orgId': orgId,
        'hostelIds': hostelIds,
        'residentId': residentId,
      };
}

class OrganisationInfo {
  final String id;
  final String name;
  final String subscriptionStatus;
  final String? planName;

  const OrganisationInfo({
    required this.id,
    required this.name,
    required this.subscriptionStatus,
    this.planName,
  });

  factory OrganisationInfo.fromJson(Map<String, dynamic> json) {
    final plan = json['planId'];
    return OrganisationInfo(
      id: (json['_id'] ?? json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      subscriptionStatus: (json['subscriptionStatus'] ?? 'active').toString(),
      planName: plan is Map ? plan['name']?.toString() : null,
    );
  }

  Map<String, dynamic> toJson() => {
        '_id': id,
        'name': name,
        'subscriptionStatus': subscriptionStatus,
        if (planName != null) 'planId': {'name': planName},
      };
}

class SessionData {
  final String token;
  final AuthUser user;
  final OrganisationInfo? org;

  const SessionData({
    required this.token,
    required this.user,
    this.org,
  });
}

class OfflineGateEntry {
  final String clientId;
  final String hostelId;
  final String? residentId;
  final String? qrCode;
  final String residentLabel;
  final String direction; // "exit" | "entry"
  final String atIso;
  final String method; // "offline_sync"

  const OfflineGateEntry({
    required this.clientId,
    required this.hostelId,
    this.residentId,
    this.qrCode,
    required this.residentLabel,
    required this.direction,
    required this.atIso,
    this.method = 'offline_sync',
  });

  factory OfflineGateEntry.fromJson(Map<String, dynamic> json) => OfflineGateEntry(
        clientId: json['clientId'].toString(),
        hostelId: json['hostelId'].toString(),
        residentId: json['residentId']?.toString(),
        qrCode: json['qrCode']?.toString(),
        residentLabel: (json['residentLabel'] ?? 'Resident').toString(),
        direction: (json['direction'] ?? 'exit').toString(),
        atIso: (json['at'] ?? DateTime.now().toIso8601String()).toString(),
        method: (json['method'] ?? 'offline_sync').toString(),
      );

  Map<String, dynamic> toJson() => {
        'clientId': clientId,
        'hostelId': hostelId,
        if (residentId != null && residentId!.isNotEmpty) 'residentId': residentId,
        if (qrCode != null && qrCode!.isNotEmpty) 'qrCode': qrCode,
        'residentLabel': residentLabel,
        'direction': direction,
        'at': atIso,
        'method': method,
      };

  Map<String, dynamic> toSyncPayload() => {
        'clientId': clientId,
        'hostelId': hostelId,
        if (residentId != null && residentId!.isNotEmpty) 'residentId': residentId,
        if (qrCode != null && qrCode!.isNotEmpty) 'qrCode': qrCode,
        'direction': direction,
        'at': atIso,
        'method': 'offline_sync',
      };
}
