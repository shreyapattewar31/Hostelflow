import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class InvoiceDetailDialog extends StatefulWidget {
  final InvoiceModel invoice;
  final SessionData session;
  final VoidCallback onRefresh;

  const InvoiceDetailDialog({
    super.key,
    required this.invoice,
    required this.session,
    required this.onRefresh,
  });

  @override
  State<InvoiceDetailDialog> createState() => _InvoiceDetailDialogState();
}

class _InvoiceDetailDialogState extends State<InvoiceDetailDialog> {
  bool _actionLoading = false;

  bool get _canRecord => widget.session.user.role == 'owner' || widget.session.user.role == 'accountant';

  Future<void> _recordPayment() async {
    if (!_canRecord) return;

    final resident = widget.invoice.residentId;
    final hostelId = widget.invoice.hostelId?['_id']?.toString();
    final residentId = resident?['_id']?.toString();
    if (hostelId == null || residentId == null) return;

    final total = widget.invoice.totalPaise + widget.invoice.lateFeePaise;
    final paid = widget.invoice.paidPaise;
    final dueRupees = ((total - paid).clamp(0, total) / 100).round();

    final amountCtrl = TextEditingController(text: dueRupees.toString());
    String mode = 'cash';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text('Record Payment · ${resident?['name'] ?? ''}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: amountCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Amount (INR)', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: mode,
                decoration: const InputDecoration(labelText: 'Mode', border: OutlineInputBorder()),
                items: const ['cash', 'upi', 'bank_transfer']
                    .map((m) => DropdownMenuItem(value: m, child: Text(m.toUpperCase())))
                    .toList(),
                onChanged: (v) => setLocal(() => mode = v ?? 'cash'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Record')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    final rupees = num.tryParse(amountCtrl.text.trim()) ?? 0;
    if (rupees <= 0) return;

    setState(() => _actionLoading = true);
    try {
      final res = await ApiClientRoomBedHelpers.recordPaymentForInvoice(hostelId, residentId, rupees, mode);
      if (mounted) {
        final rcp = res['payment'] is Map ? res['payment']['receiptNumber'] : '';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Payment recorded (FIFO). Receipt: $rcp')),
        );
        widget.onRefresh();
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _actionLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final resident = widget.invoice.residentId;
    final total = widget.invoice.totalPaise + widget.invoice.lateFeePaise;
    final paid = widget.invoice.paidPaise;
    final due = (total - paid).clamp(0, total);
    final statusColor = _getStatusColor(widget.invoice.status);

    return Dialog(
      child: SingleChildScrollView(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.invoice.invoiceNumber,
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                        ),
                        Text(
                          widget.invoice.period,
                          style: const TextStyle(fontSize: 13, color: Colors.black54),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: statusColor,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Text(
                      widget.invoice.status.toUpperCase(),
                      style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Resident', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (resident != null) ...[
                Text(resident['name']?.toString() ?? '—', style: const TextStyle(fontWeight: FontWeight.w600)),
                Text(resident['phone']?.toString() ?? '—', style: const TextStyle(fontSize: 12, color: Colors.black54)),
                if (resident['email'] != null)
                  Text(resident['email']?.toString() ?? '—',
                      style: const TextStyle(fontSize: 12, color: Colors.black54)),
              ] else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Amount Breakdown', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Base Amount:', style: TextStyle(color: Colors.black54)),
                    Text(formatINR(widget.invoice.totalPaise),
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
              if (widget.invoice.lateFeePaise > 0)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Late Fees:', style: TextStyle(color: Colors.red)),
                      Text(formatINR(widget.invoice.lateFeePaise),
                          style: const TextStyle(fontWeight: FontWeight.w600, color: Colors.red)),
                    ],
                  ),
                ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Total Due:', style: TextStyle(fontWeight: FontWeight.bold)),
                    Text(formatINR(total),
                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Paid:', style: TextStyle(fontWeight: FontWeight.w600, color: Colors.green)),
                    Text(formatINR(paid),
                        style: const TextStyle(fontWeight: FontWeight.w600, color: Colors.green)),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Outstanding:', style: TextStyle(fontWeight: FontWeight.bold, color: Colors.red)),
                    Text(formatINR(due),
                        style: const TextStyle(fontWeight: FontWeight.bold, color: Colors.red, fontSize: 14)),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Due Date', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 4),
              Text(
                formatDate(widget.invoice.dueAt),
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
              ),
              if (DateTime.now().isAfter(widget.invoice.dueAt))
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Overdue',
                    style: TextStyle(fontSize: 11, color: Colors.red.shade700, fontWeight: FontWeight.bold),
                  ),
                ),
              const SizedBox(height: 20),
              if (widget.invoice.payments.isNotEmpty) ...[
                const Divider(),
                const SizedBox(height: 12),
                const Text('Payment History', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                const SizedBox(height: 8),
                ...widget.invoice.payments.map((p) {
                  final paidAt = DateTime.tryParse(p['paidAt']?.toString() ?? '');
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${p['mode']?.toString().toUpperCase() ?? '—'} · ${(p['receiptNumber'] ?? '').toString()}',
                                style: const TextStyle(fontSize: 11, color: Colors.black54),
                              ),
                              if (paidAt != null)
                                Text(
                                  formatDateTime(paidAt),
                                  style: const TextStyle(fontSize: 10, color: Colors.black54),
                                ),
                            ],
                          ),
                        ),
                        Text(
                          formatINR(p['amountPaise'] as num?),
                          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12),
                        ),
                      ],
                    ),
                  );
                }),
                const SizedBox(height: 20),
              ],
              const Divider(),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _actionLoading ? null : () => Navigator.pop(context),
                    child: const Text('Close'),
                  ),
                  if (_canRecord && due > 0)
                    const SizedBox(width: 8),
                  if (_canRecord && due > 0)
                    FilledButton(
                      onPressed: _actionLoading ? null : _recordPayment,
                      child: _actionLoading
                          ? const SizedBox(
                              height: 18,
                              width: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('Record Payment'),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Color _getStatusColor(String status) {
    switch (status) {
      case 'paid':
        return Colors.green.shade100;
      case 'reversed':
        return Colors.grey.shade100;
      case 'partial':
        return Colors.amber.shade100;
      case 'unpaid':
        return Colors.red.shade100;
      default:
        return Colors.grey.shade100;
    }
  }
}
