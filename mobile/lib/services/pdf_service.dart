import 'dart:io';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

class PdfService {
  /// Generate and download an invoice PDF
  static Future<void> downloadInvoicePdf({
    required String invoiceNumber,
    required String hostelName,
    required String residentName,
    required String period,
    required String totalAmount,
    required String paidAmount,
    required String dueAmount,
    required List<Map<String, String>> items,
  }) async {
    try {
      final pdf = pw.Document();

      pdf.addPage(
        pw.Page(
          build: (context) {
            return pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                pw.Center(
                  child: pw.Text(
                    'RENT INVOICE',
                    style: pw.TextStyle(fontSize: 24, fontWeight: pw.FontWeight.bold),
                  ),
                ),
                pw.SizedBox(height: 20),
                pw.Row(
                  mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                  children: [
                    pw.Column(
                      crossAxisAlignment: pw.CrossAxisAlignment.start,
                      children: [
                        pw.Text('Invoice #: $invoiceNumber', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                        pw.Text('Hostel: $hostelName'),
                      ],
                    ),
                    pw.Column(
                      crossAxisAlignment: pw.CrossAxisAlignment.end,
                      children: [
                        pw.Text('Period: $period'),
                      ],
                    ),
                  ],
                ),
                pw.SizedBox(height: 20),
                pw.Divider(),
                pw.SizedBox(height: 10),
                pw.Text('Resident: $residentName', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                pw.SizedBox(height: 20),
                pw.Table(
                  border: pw.TableBorder.all(),
                  children: [
                    pw.TableRow(
                      children: [
                        pw.Padding(
                          padding: const pw.EdgeInsets.all(8),
                          child: pw.Text('Description', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                        ),
                        pw.Padding(
                          padding: const pw.EdgeInsets.all(8),
                          child: pw.Text('Amount', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                        ),
                      ],
                    ),
                    ...items.map((item) {
                      return pw.TableRow(
                        children: [
                          pw.Padding(
                            padding: const pw.EdgeInsets.all(8),
                            child: pw.Text(item['description'] ?? ''),
                          ),
                          pw.Padding(
                            padding: const pw.EdgeInsets.all(8),
                            child: pw.Text(item['amount'] ?? ''),
                          ),
                        ],
                      );
                    }).toList(),
                  ],
                ),
                pw.SizedBox(height: 20),
                pw.Row(
                  mainAxisAlignment: pw.MainAxisAlignment.end,
                  children: [
                    pw.Column(
                      crossAxisAlignment: pw.CrossAxisAlignment.start,
                      children: [
                        pw.Text('Total Amount: $totalAmount', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                        pw.Text('Paid Amount: $paidAmount'),
                        pw.Text('Due Amount: $dueAmount', style: pw.TextStyle(fontWeight: pw.FontWeight.bold, color: PdfColors.red)),
                      ],
                    ),
                  ],
                ),
                pw.SizedBox(height: 40),
                pw.Text('This is an electronically generated invoice.', style: pw.TextStyle(fontSize: 9, color: PdfColors.grey600)),
              ],
            );
          },
        ),
      );

      await Printing.sharePdf(
        bytes: await pdf.save(),
        filename: '${invoiceNumber.replaceAll('/', '-')}.pdf',
      );
    } catch (e) {
      throw Exception('Failed to download invoice PDF: $e');
    }
  }

  /// Generate and download a payment receipt PDF
  static Future<void> downloadReceiptPdf({
    required String receiptNumber,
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
      final pdf = pw.Document();

      pdf.addPage(
        pw.Page(
          build: (context) {
            return pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                pw.Center(
                  child: pw.Text(
                    'PAYMENT RECEIPT',
                    style: pw.TextStyle(fontSize: 24, fontWeight: pw.FontWeight.bold),
                  ),
                ),
                pw.SizedBox(height: 20),
                pw.Text('Receipt Details:', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                pw.SizedBox(height: 10),
                pw.Text('Receipt #: $receiptNumber', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                pw.Text('Hostel: $hostelName'),
                pw.Text('Resident: $residentName'),
                pw.Text('Payment Mode: $paymentMode'),
                pw.Text('Reference: $reference'),
                pw.SizedBox(height: 20),
                pw.Divider(),
                pw.SizedBox(height: 10),
                pw.Row(
                  mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                  children: [
                    pw.Text('Amount Paid:', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                    pw.Text('₹$amount', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                  ],
                ),
                pw.SizedBox(height: 10),
                pw.Divider(),
                pw.SizedBox(height: 10),
                pw.Text('Applied To Invoices:', style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                pw.SizedBox(height: 8),
                ...invoiceDetails.map((inv) {
                  return pw.Text('${inv['invoice']} - ₹${inv['amount']}');
                }).toList(),
                pw.SizedBox(height: 20),
                pw.Text('Date: $paidDate', style: pw.TextStyle(fontSize: 11)),
                pw.Text('Status: $status', style: pw.TextStyle(fontSize: 11)),
                pw.SizedBox(height: 40),
                pw.Text('This is an electronically generated receipt.', style: pw.TextStyle(fontSize: 9, color: PdfColors.grey600)),
              ],
            );
          },
        ),
      );

      await Printing.sharePdf(
        bytes: await pdf.save(),
        filename: 'receipt_${receiptNumber.replaceAll('/', '-')}.pdf',
      );
    } catch (e) {
      throw Exception('Failed to download receipt PDF: $e');
    }
  }
}
