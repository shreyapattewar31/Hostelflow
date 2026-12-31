import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:permission_handler/permission_handler.dart';
import '../core/api_client.dart';

class FileService {
  static Future<File?> downloadFile(String url, String fileName) async {
    try {
      // Request storage permission
      final status = await Permission.storage.request();
      if (!status.isGranted) {
        throw Exception('Storage permission denied');
      }

      // Build full URL
      final fullUrl = '${ApiClient.apiBase}$url';
      final response = await http.get(
        Uri.parse(fullUrl),
        headers: {
          if (ApiClient.token != null && ApiClient.token!.isNotEmpty)
            'Authorization': 'Bearer ${ApiClient.token}',
        },
      ).timeout(const Duration(seconds: 60));

      if (response.statusCode != 200) {
        throw Exception('Failed to download file: ${response.statusCode}');
      }

      // Get downloads directory
      final directory = await getDownloadsDirectory();
      if (directory == null) {
        throw Exception('Downloads directory not found');
      }

      final file = File('${directory.path}/$fileName');
      await file.writeAsBytes(response.bodyBytes);
      return file;
    } catch (e) {
      throw Exception('File download error: $e');
    }
  }

  static Future<String> downloadAndOpenPdf(String invoiceId) async {
    final fileName = 'invoice_$invoiceId.pdf';
    final pdfUrl = await ApiClientRoomBedHelpers.getInvoicePdfUrl(invoiceId);
    final file = await downloadFile(pdfUrl, fileName);
    return file?.path ?? '';
  }

  static Future<String> downloadOccupancyCsv(String? hostelId) async {
    final fileName = 'occupancy_${DateTime.now().millisecondsSinceEpoch}.csv';
    final csvUrl = await ApiClientRoomBedHelpers.getOccupancyCsvUrl(hostelId);
    final file = await downloadFile(csvUrl, fileName);
    return file?.path ?? '';
  }

  static Future<String> downloadBillingCsv(String? hostelId) async {
    final fileName = 'billing_${DateTime.now().millisecondsSinceEpoch}.csv';
    final csvUrl = await ApiClientRoomBedHelpers.getBillingCsvExportUrl(hostelId);
    final file = await downloadFile(csvUrl, fileName);
    return file?.path ?? '';
  }

  static Future<File?> pickDocument() async {
    try {
      final status = await Permission.storage.request();
      if (!status.isGranted) {
        throw Exception('Storage permission denied');
      }

      // Using file_picker would go here
      // For now, return null as placeholder
      return null;
    } catch (e) {
      throw Exception('Document picker error: $e');
    }
  }

  static Future<File?> takeCameraPhoto() async {
    try {
      final status = await Permission.camera.request();
      if (!status.isGranted) {
        throw Exception('Camera permission denied');
      }

      // Using image_picker would go here
      // For now, return null as placeholder
      return null;
    } catch (e) {
      throw Exception('Camera error: $e');
    }
  }
}
