import 'dart:io';
import 'package:path_provider/path_provider.dart';

class CsvService {
  /// Generate CSV from list of maps
  /// Each map becomes a row, keys become headers
  static Future<String> generateCsv({
    required String filename,
    required List<Map<String, dynamic>> data,
    required List<String> columns, // Column names to export
  }) async {
    try {
      if (data.isEmpty) {
        throw Exception('No data to export');
      }

      // Build CSV content
      final buffer = StringBuffer();
      
      // Add headers
      buffer.writeln(columns.join(','));
      
      // Add rows
      for (final row in data) {
        final values = columns.map((col) {
          final value = row[col] ?? '';
          final stringValue = value.toString();
          // Escape quotes and wrap in quotes if contains comma
          if (stringValue.contains(',') || stringValue.contains('"') || stringValue.contains('\n')) {
            return '"${stringValue.replaceAll('"', '""')}"';
          }
          return stringValue;
        });
        buffer.writeln(values.join(','));
      }

      // Save to file
      final dir = await getApplicationDocumentsDirectory();
      final file = File('${dir.path}/$filename');
      await file.writeAsString(buffer.toString());

      return file.path;
    } catch (e) {
      throw Exception('Failed to generate CSV: $e');
    }
  }

  /// Generate CSV for notices
  static Future<String> generateNoticesCsv(List<Map<String, dynamic>> notices) {
    return generateCsv(
      filename: 'Notices_${_timestamp()}.csv',
      data: notices,
      columns: ['title', 'content', 'createdAt', 'createdBy', 'status'],
    );
  }

  /// Generate CSV for residents
  static Future<String> generateResidentsCsv(List<Map<String, dynamic>> residents) {
    return generateCsv(
      filename: 'Residents_${_timestamp()}.csv',
      data: residents.map((r) {
        return {
          'name': r['name'],
          'phone': r['phone'],
          'email': r['email'],
          'room': r['currentRoomId'] is Map ? r['currentRoomId']['number'] : r['currentRoomId'],
          'bed': r['currentBedId'] is Map ? r['currentBedId']['label'] : r['currentBedId'],
          'status': r['status'],
          'joinedAt': r['joinedAt'],
          'phone_primary': r['phoneCountryCode'] ?? '+91',
        };
      }).toList(),
      columns: ['name', 'phone', 'email', 'room', 'bed', 'status', 'joinedAt'],
    );
  }

  /// Generate CSV for invoices
  static Future<String> generateInvoicesCsv(List<Map<String, dynamic>> invoices) {
    return generateCsv(
      filename: 'Invoices_${_timestamp()}.csv',
      data: invoices.map((inv) {
        final resident = inv['residentId'] is Map ? inv['residentId']['name'] : 'N/A';
        final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
        final paid = (inv['paidPaise'] as num?) ?? 0;
        return {
          'invoiceNumber': inv['invoiceNumber'],
          'resident': resident,
          'period': inv['period'],
          'totalAmount': (total / 100).toStringAsFixed(2),
          'paidAmount': (paid / 100).toStringAsFixed(2),
          'dueAmount': ((total - paid).clamp(0, total) / 100).toStringAsFixed(2),
          'status': inv['status'],
          'dueDate': inv['dueAt'],
        };
      }).toList(),
      columns: ['invoiceNumber', 'resident', 'period', 'totalAmount', 'paidAmount', 'dueAmount', 'status', 'dueDate'],
    );
  }

  /// Generate CSV for complaints
  static Future<String> generateComplaintsCsv(List<Map<String, dynamic>> complaints) {
    return generateCsv(
      filename: 'Complaints_${_timestamp()}.csv',
      data: complaints.map((c) {
        final resident = c['residentId'] is Map ? c['residentId']['name'] : 'N/A';
        return {
          'title': c['title'],
          'category': c['category'],
          'resident': resident,
          'priority': c['priority'],
          'status': c['status'],
          'createdAt': c['createdAt'],
          'resolvedAt': c['resolvedAt'] ?? 'N/A',
        };
      }).toList(),
      columns: ['title', 'category', 'resident', 'priority', 'status', 'createdAt', 'resolvedAt'],
    );
  }

  /// Generate CSV for leaves
  static Future<String> generateLeavesCsv(List<Map<String, dynamic>> leaves) {
    return generateCsv(
      filename: 'Leaves_${_timestamp()}.csv',
      data: leaves.map((l) {
        final resident = l['residentId'] is Map ? l['residentId']['name'] : 'N/A';
        return {
          'resident': resident,
          'fromDate': l['from'],
          'toDate': l['to'],
          'reason': l['reason'],
          'destination': l['destination'],
          'status': l['status'],
          'requestedAt': l['createdAt'],
        };
      }).toList(),
      columns: ['resident', 'fromDate', 'toDate', 'reason', 'destination', 'status', 'requestedAt'],
    );
  }

  static String _timestamp() {
    final now = DateTime.now();
    return now.toString().replaceAll(' ', '_').replaceAll(':', '-').split('.').first;
  }
}
