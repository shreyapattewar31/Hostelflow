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

// Room and Bed Models
class RoomModel {
  final String id;
  final String hostelId;
  final int floor;
  final int number;
  final int sharing;
  final num baseRentPaise;
  final bool hasAc;
  final List<String> amenities;
  final List<BedModel> beds;

  const RoomModel({
    required this.id,
    required this.hostelId,
    required this.floor,
    required this.number,
    required this.sharing,
    required this.baseRentPaise,
    required this.hasAc,
    required this.amenities,
    required this.beds,
  });

  factory RoomModel.fromJson(Map<String, dynamic> json) {
    final bedsList = (json['beds'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map((b) => BedModel.fromJson(b))
        .toList();
    return RoomModel(
      id: (json['_id'] ?? json['id'] ?? '').toString(),
      hostelId: (json['hostelId'] ?? '').toString(),
      floor: (json['floor'] as num? ?? 0).toInt(),
      number: (json['number'] as num? ?? 0).toInt(),
      sharing: (json['sharing'] as num? ?? 1).toInt(),
      baseRentPaise: (json['baseRentPaise'] as num? ?? 0),
      hasAc: (json['hasAc'] ?? false) == true,
      amenities: (json['amenities'] as List<dynamic>? ?? [])
          .map((a) => a.toString())
          .toList(),
      beds: bedsList,
    );
  }

  Map<String, dynamic> toJson() => {
        '_id': id,
        'hostelId': hostelId,
        'floor': floor,
        'number': number,
        'sharing': sharing,
        'baseRentPaise': baseRentPaise,
        'hasAc': hasAc,
        'amenities': amenities,
        'beds': beds.map((b) => b.toJson()).toList(),
      };
}

class BedModel {
  final String id;
  final String roomId;
  final String label;
  final String status; // 'vacant', 'occupied', 'reserved', 'on_notice', 'maintenance'
  final Map<String, dynamic>? currentResidentId;

  const BedModel({
    required this.id,
    required this.roomId,
    required this.label,
    required this.status,
    this.currentResidentId,
  });

  factory BedModel.fromJson(Map<String, dynamic> json) => BedModel(
        id: (json['_id'] ?? json['id'] ?? '').toString(),
        roomId: (json['roomId'] ?? '').toString(),
        label: (json['label'] ?? '').toString(),
        status: (json['status'] ?? 'vacant').toString(),
        currentResidentId: json['currentResidentId'] is Map
            ? json['currentResidentId'] as Map<String, dynamic>
            : null,
      );

  Map<String, dynamic> toJson() => {
        '_id': id,
        'roomId': roomId,
        'label': label,
        'status': status,
        if (currentResidentId != null) 'currentResidentId': currentResidentId,
      };
}

class BedLimitInfo {
  final int usedBeds;
  final int totalBeds;
  final int remainingBeds;
  final int vacantBeds;
  final int occupiedBeds;
  final int maintenanceBeds;
  final int reservedBeds;
  final int onNoticeBeds;

  const BedLimitInfo({
    required this.usedBeds,
    required this.totalBeds,
    required this.remainingBeds,
    this.vacantBeds = 0,
    this.occupiedBeds = 0,
    this.maintenanceBeds = 0,
    this.reservedBeds = 0,
    this.onNoticeBeds = 0,
  });

  factory BedLimitInfo.fromJson(Map<String, dynamic> json) => BedLimitInfo(
        usedBeds: (json['usedBeds'] as num? ?? 0).toInt(),
        totalBeds: (json['totalBeds'] as num? ?? 0).toInt(),
        remainingBeds: (json['remainingBeds'] as num? ?? 0).toInt(),
        vacantBeds: (json['vacantBeds'] as num? ?? 0).toInt(),
        occupiedBeds: (json['occupiedBeds'] as num? ?? 0).toInt(),
        maintenanceBeds: (json['maintenanceBeds'] as num? ?? 0).toInt(),
        reservedBeds: (json['reservedBeds'] as num? ?? 0).toInt(),
        onNoticeBeds: (json['onNoticeBeds'] as num? ?? 0).toInt(),
      );
}

class RoomCreationForm {
  final int floor;
  final String number;
  final int sharing;
  final num baseRentPaise;
  final bool hasAc;
  final List<String> amenities;
  final int bedsToAdd;

  const RoomCreationForm({
    required this.floor,
    required this.number,
    required this.sharing,
    required this.baseRentPaise,
    required this.hasAc,
    required this.amenities,
    required this.bedsToAdd,
  });
}

// Invoice Models
class InvoiceModel {
  final String id;
  final String invoiceNumber;
  final String period;
  final String status; // 'unpaid', 'partial', 'paid', 'reversed'
  final num totalPaise;
  final num paidPaise;
  final num lateFeePaise;
  final DateTime dueAt;
  final Map<String, dynamic>? residentId;
  final Map<String, dynamic>? hostelId;
  final List<Map<String, dynamic>> lineItems;
  final List<Map<String, dynamic>> payments;

  const InvoiceModel({
    required this.id,
    required this.invoiceNumber,
    required this.period,
    required this.status,
    required this.totalPaise,
    required this.paidPaise,
    required this.lateFeePaise,
    required this.dueAt,
    this.residentId,
    this.hostelId,
    required this.lineItems,
    required this.payments,
  });

  factory InvoiceModel.fromJson(Map<String, dynamic> json) => InvoiceModel(
        id: (json['_id'] ?? json['id'] ?? '').toString(),
        invoiceNumber: (json['invoiceNumber'] ?? '').toString(),
        period: (json['period'] ?? '').toString(),
        status: (json['status'] ?? 'unpaid').toString(),
        totalPaise: (json['totalPaise'] as num?) ?? 0,
        paidPaise: (json['paidPaise'] as num?) ?? 0,
        lateFeePaise: (json['lateFeePaise'] as num?) ?? 0,
        dueAt: DateTime.tryParse(json['dueAt']?.toString() ?? '') ?? DateTime.now(),
        residentId: json['residentId'] is Map ? json['residentId'] as Map<String, dynamic> : null,
        hostelId: json['hostelId'] is Map ? json['hostelId'] as Map<String, dynamic> : null,
        lineItems: (json['lineItems'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList(),
        payments: (json['payments'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList(),
      );

  Map<String, dynamic> toJson() => {
        '_id': id,
        'invoiceNumber': invoiceNumber,
        'period': period,
        'status': status,
        'totalPaise': totalPaise,
        'paidPaise': paidPaise,
        'lateFeePaise': lateFeePaise,
        'dueAt': dueAt.toIso8601String(),
        if (residentId != null) 'residentId': residentId,
        if (hostelId != null) 'hostelId': hostelId,
        'lineItems': lineItems,
        'payments': payments,
      };
}

// Resident Detail Model
class ResidentDetailModel {
  final String id;
  final String name;
  final String phone;
  final String? email;
  final String? dob;
  final String? gender;
  final String status; // 'active', 'on_notice', 'moved_out'
  final DateTime joinedAt;
  final Map<String, dynamic>? currentRoomId;
  final Map<String, dynamic>? currentBedId;
  final Map<String, dynamic>? hostelId;
  final Map<String, dynamic>? guardian;
  final bool isMinor;
  final Map<String, dynamic>? kycDetails;
  final Map<String, dynamic>? emergencyContact;
  final num openDuesPaise;
  final num advancePaise;

  const ResidentDetailModel({
    required this.id,
    required this.name,
    required this.phone,
    this.email,
    this.dob,
    this.gender,
    required this.status,
    required this.joinedAt,
    this.currentRoomId,
    this.currentBedId,
    this.hostelId,
    this.guardian,
    required this.isMinor,
    this.kycDetails,
    this.emergencyContact,
    required this.openDuesPaise,
    required this.advancePaise,
  });

  factory ResidentDetailModel.fromJson(Map<String, dynamic> json) => ResidentDetailModel(
        id: (json['_id'] ?? json['id'] ?? '').toString(),
        name: (json['name'] ?? '').toString(),
        phone: (json['phone'] ?? '').toString(),
        email: json['email']?.toString(),
        dob: json['dob']?.toString(),
        gender: json['gender']?.toString(),
        status: (json['status'] ?? 'active').toString(),
        joinedAt: DateTime.tryParse(json['joinedAt']?.toString() ?? '') ?? DateTime.now(),
        currentRoomId: json['currentRoomId'] is Map ? json['currentRoomId'] as Map<String, dynamic> : null,
        currentBedId: json['currentBedId'] is Map ? json['currentBedId'] as Map<String, dynamic> : null,
        hostelId: json['hostelId'] is Map ? json['hostelId'] as Map<String, dynamic> : null,
        guardian: json['guardian'] is Map ? json['guardian'] as Map<String, dynamic> : null,
        isMinor: (json['isMinor'] ?? false) == true,
        kycDetails: json['kycDetails'] is Map ? json['kycDetails'] as Map<String, dynamic> : null,
        emergencyContact: json['emergencyContact'] is Map ? json['emergencyContact'] as Map<String, dynamic> : null,
        openDuesPaise: (json['openDuesPaise'] as num?) ?? 0,
        advancePaise: (json['advancePaise'] as num?) ?? 0,
      );

  Map<String, dynamic> toJson() => {
        '_id': id,
        'name': name,
        'phone': phone,
        'email': email,
        'dob': dob,
        'gender': gender,
        'status': status,
        'joinedAt': joinedAt.toIso8601String(),
        if (currentRoomId != null) 'currentRoomId': currentRoomId,
        if (currentBedId != null) 'currentBedId': currentBedId,
        if (hostelId != null) 'hostelId': hostelId,
        if (guardian != null) 'guardian': guardian,
        'isMinor': isMinor,
        if (kycDetails != null) 'kycDetails': kycDetails,
        if (emergencyContact != null) 'emergencyContact': emergencyContact,
        'openDuesPaise': openDuesPaise,
        'advancePaise': advancePaise,
      };
}

// Leave Model
class LeaveModel {
  final String id;
  final String status; // 'pending', 'approved', 'rejected', 'cancelled', 'returned'
  final DateTime from;
  final DateTime to;
  final String reason;
  final String? destination;
  final String? rejectionReason;
  final Map<String, dynamic>? residentId;
  final Map<String, dynamic>? hostelId;
  final bool guardianNotified;

  const LeaveModel({
    required this.id,
    required this.status,
    required this.from,
    required this.to,
    required this.reason,
    this.destination,
    this.rejectionReason,
    this.residentId,
    this.hostelId,
    required this.guardianNotified,
  });

  factory LeaveModel.fromJson(Map<String, dynamic> json) => LeaveModel(
        id: (json['_id'] ?? json['id'] ?? '').toString(),
        status: (json['status'] ?? 'pending').toString(),
        from: DateTime.tryParse(json['from']?.toString() ?? '') ?? DateTime.now(),
        to: DateTime.tryParse(json['to']?.toString() ?? '') ?? DateTime.now(),
        reason: (json['reason'] ?? '').toString(),
        destination: json['destination']?.toString(),
        rejectionReason: json['rejectionReason']?.toString(),
        residentId: json['residentId'] is Map ? json['residentId'] as Map<String, dynamic> : null,
        hostelId: json['hostelId'] is Map ? json['hostelId'] as Map<String, dynamic> : null,
        guardianNotified: (json['guardianNotified'] ?? false) == true,
      );

  Map<String, dynamic> toJson() => {
        '_id': id,
        'status': status,
        'from': from.toIso8601String(),
        'to': to.toIso8601String(),
        'reason': reason,
        'destination': destination,
        'rejectionReason': rejectionReason,
        if (residentId != null) 'residentId': residentId,
        if (hostelId != null) 'hostelId': hostelId,
        'guardianNotified': guardianNotified,
      };
}

// Complaint Model
class ComplaintModel {
  final String id;
  final String title;
  final String description;
  final String status; // 'open', 'in_progress', 'resolved', 'closed'
  final String category; // 'plumbing', 'electrical', 'wifi', etc.
  final String priority; // 'low', 'medium', 'high'
  final Map<String, dynamic>? residentId;
  final Map<String, dynamic>? hostelId;
  final String? roomNumber;
  final DateTime dueAt;
  final bool isOverdue;
  final List<Map<String, dynamic>> history;
  final String? photoUrl;

  const ComplaintModel({
    required this.id,
    required this.title,
    required this.description,
    required this.status,
    required this.category,
    required this.priority,
    this.residentId,
    this.hostelId,
    this.roomNumber,
    required this.dueAt,
    required this.isOverdue,
    required this.history,
    this.photoUrl,
  });

  factory ComplaintModel.fromJson(Map<String, dynamic> json) => ComplaintModel(
        id: (json['_id'] ?? json['id'] ?? '').toString(),
        title: (json['title'] ?? '').toString(),
        description: (json['description'] ?? '').toString(),
        status: (json['status'] ?? 'open').toString(),
        category: (json['category'] ?? 'other').toString(),
        priority: (json['priority'] ?? 'medium').toString(),
        residentId: json['residentId'] is Map ? json['residentId'] as Map<String, dynamic> : null,
        hostelId: json['hostelId'] is Map ? json['hostelId'] as Map<String, dynamic> : null,
        roomNumber: json['roomNumber']?.toString(),
        dueAt: DateTime.tryParse(json['dueAt']?.toString() ?? '') ?? DateTime.now(),
        isOverdue: (json['isOverdue'] ?? false) == true,
        history: (json['history'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList(),
        photoUrl: json['photoUrl']?.toString(),
      );

  Map<String, dynamic> toJson() => {
        '_id': id,
        'title': title,
        'description': description,
        'status': status,
        'category': category,
        'priority': priority,
        if (residentId != null) 'residentId': residentId,
        if (hostelId != null) 'hostelId': hostelId,
        'roomNumber': roomNumber,
        'dueAt': dueAt.toIso8601String(),
        'isOverdue': isOverdue,
        'history': history,
        'photoUrl': photoUrl,
      };
}
