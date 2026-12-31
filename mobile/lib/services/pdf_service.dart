import 'dart:typed_data';
import 'dart:convert';
import 'package:path_provider/path_provider.dart';
import 'dart:io';

class PdfService {
  /// Generate a simple PDF receipt with text and metadata
  /// Returns the file path where the PDF was saved
  static Future<String> generateReceiptPdf({
    required String receiptNo,
    required String hostelName,
    required String residentName,
    required String amount,
    required String paymentMode,
    required String paidDate,
    required String reference,
    required String status,
    required List<Map<String, String>> invoiceDetails,
  }) async {
    try {
      // Create PDF content as bytes (simplified - generates text-based PDF)
      final pdfContent = _createSimplePdfContent(
        receiptNo: receiptNo,
        hostelName: hostelName,
        residentName: residentName,
        amount: amount,
        paymentMode: paymentMode,
        paidDate: paidDate,
        reference: reference,
        status: status,
        invoiceDetails: invoiceDetails,
      );

      // Get documents directory
      final dir = await getApplicationDocumentsDirectory();
      final fileName = 'Receipt_$receiptNo.pdf';
      final file = File('${dir.path}/$fileName');

      // Write PDF to file
      await file.writeAsBytes(pdfContent);

      return file.path;
    } catch (e) {
      throw Exception('Failed to generate PDF: $e');
    }
  }

  /// Create a simple PDF content in bytes
  static Uint8List _createSimplePdfContent({
    required String receiptNo,
    required String hostelName,
    required String residentName,
    required String amount,
    required String paymentMode,
    required String paidDate,
    required String reference,
    required String status,
    required List<Map<String, String>> invoiceDetails,
  }) {
    // This creates a minimal PDF structure for text
    // Note: For production, use a proper PDF library like pdf or printing
    
    final buffer = StringBuffer();
    
    buffer.writeln('%PDF-1.4');
    buffer.writeln('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj');
    buffer.writeln('2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj');
    buffer.writeln('3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj');
    buffer.writeln('4 0 obj<</Length ${_contentLength(receiptNo, hostelName, residentName, amount, paymentMode, paidDate, reference, status, invoiceDetails)}>>stream');
    buffer.writeln('BT');
    buffer.writeln('/F1 20 Tf 50 750 Td (HostelFlow Payment Receipt) Tj');
    buffer.writeln('/F1 12 Tf 50 720 Td (Receipt #: $receiptNo) Tj');
    buffer.writeln('50 700 Td (Hostel: $hostelName) Tj');
    buffer.writeln('50 680 Td (Resident: $residentName) Tj');
    buffer.writeln('50 660 Td (Amount: $amount) Tj');
    buffer.writeln('50 640 Td (Payment Mode: $paymentMode) Tj');
    buffer.writeln('50 620 Td (Paid Date: $paidDate) Tj');
    buffer.writeln('50 600 Td (Reference: $reference) Tj');
    buffer.writeln('50 580 Td (Status: $status) Tj');
    
    int yPos = 560;
    for (final inv in invoiceDetails) {
      buffer.writeln('50 $yPos Td (${inv["invoice"]} - ${inv["amount"]}) Tj');
      yPos -= 20;
    }
    
    buffer.writeln('ET');
    buffer.writeln('endstream');
    buffer.writeln('endobj');
    buffer.writeln('5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj');
    buffer.writeln('xref');
    buffer.writeln('0 6');
    buffer.writeln('0000000000 65535 f');
    buffer.writeln('0000000009 00000 n');
    buffer.writeln('0000000058 00000 n');
    buffer.writeln('0000000115 00000 n');
    buffer.writeln('0000000214 00000 n');
    buffer.writeln('0000000600 00000 n');
    buffer.writeln('trailer<</Size 6/Root 1 0 R>>');
    buffer.writeln('startxref');
    buffer.writeln('0');
    buffer.writeln('%%EOF');

    return Uint8List.fromList(utf8.encode(buffer.toString()));
  }

  static int _contentLength(
    String receiptNo,
    String hostelName,
    String residentName,
    String amount,
    String paymentMode,
    String paidDate,
    String reference,
    String status,
    List<Map<String, String>> invoiceDetails,
  ) {
    int length = 0;
    length += 'BT\n'.length;
    length += '/F1 20 Tf 50 750 Td (HostelFlow Payment Receipt) Tj\n'.length;
    length += '/F1 12 Tf 50 720 Td (Receipt #: $receiptNo) Tj\n'.length;
    length += '50 700 Td (Hostel: $hostelName) Tj\n'.length;
    length += '50 680 Td (Resident: $residentName) Tj\n'.length;
    length += '50 660 Td (Amount: $amount) Tj\n'.length;
    length += '50 640 Td (Payment Mode: $paymentMode) Tj\n'.length;
    length += '50 620 Td (Paid Date: $paidDate) Tj\n'.length;
    length += '50 600 Td (Reference: $reference) Tj\n'.length;
    length += '50 580 Td (Status: $status) Tj\n'.length;
    for (final inv in invoiceDetails) {
      length += '50 0 Td (${inv["invoice"]} - ${inv["amount"]}) Tj\n'.length;
    }
    length += 'ET\n'.length;
    return length;
  }
}
