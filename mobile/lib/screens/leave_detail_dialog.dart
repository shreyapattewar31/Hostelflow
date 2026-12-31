import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class LeaveDetailDialog extends StatefulWidget {
  final LeaveModel leave;
  final SessionData session;
  final VoidCallback onRefresh;

  const LeaveDetailDialog({
    super.key,
    required this.leave,
    required this.session,
    required this.onRefresh,
  });

  @override
  State<LeaveDetailDialog> createState() => _LeaveDetailDialogState();
}

class _LeaveDetailDialogState extends State<LeaveDetailDialog> {
  bool _actionLoading = false;

  bool get _isOwnerOrWarden => widget.session.user.role == 'owner' || widget.session.user.role == 'warden';
  bool get _isPending => widget.leave.status == 'pending';
  bool get _canDecide => _isOwnerOrWarden && _isPending;

  Future<void> _decideLeave(String decision) async {
    if (!_canDecide) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${decision.toUpperCase()} Leave Request'),
        content: Text('Are you sure you want to ${decision.toLowerCase()} this leave request?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(decision)),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _actionLoading = true);
    try {
      final res = await ApiClientRoomBedHelpers.updateLeaveDecision(widget.leave.id, decision);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text((res['guardianAlert'] ?? 'Leave $decision').toString())),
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
    final resident = widget.leave.residentId;
    final days = widget.leave.to.difference(widget.leave.from).inDays + 1;
    final statusColor = _getStatusColor(widget.leave.status);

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
                          'Leave Request',
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                        ),
                        Text(
                          formatDate(widget.leave.from),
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
                      widget.leave.status.toUpperCase(),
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
              ] else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Leave Duration', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('From:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const SizedBox(width: 8),
                    Text(formatDate(widget.leave.from),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('To:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const SizedBox(width: 8),
                    Text(formatDate(widget.leave.to),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('Duration:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const SizedBox(width: 8),
                    Text('$days day${days != 1 ? 's' : ''}',
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Details', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('Reason:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(widget.leave.reason,
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                    ),
                  ],
                ),
              ),
              if (widget.leave.destination != null && widget.leave.destination!.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Destination:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(widget.leave.destination ?? '—',
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                      ),
                    ],
                  ),
                ),
              if (widget.leave.status == 'rejected' && widget.leave.rejectionReason != null) ...[
                const SizedBox(height: 20),
                const Divider(),
                const SizedBox(height: 12),
                const Text('Rejection Reason', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                const SizedBox(height: 8),
                Text(widget.leave.rejectionReason ?? '—',
                    style: TextStyle(fontSize: 12, color: Colors.red.shade700)),
              ],
              if (widget.leave.guardianNotified) ...[
                const SizedBox(height: 20),
                const Divider(),
                const SizedBox(height: 12),
                Row(
                  children: [
                    const Icon(Icons.check_circle, size: 18, color: Colors.green),
                    const SizedBox(width: 8),
                    const Text('Guardian Notified', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
                  ],
                ),
              ],
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _actionLoading ? null : () => Navigator.pop(context),
                    child: const Text('Close'),
                  ),
                  if (_canDecide) ...[
                    const SizedBox(width: 8),
                    OutlinedButton(
                      onPressed: _actionLoading ? null : () => _decideLeave('rejected'),
                      child: const Text('Reject'),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: _actionLoading ? null : () => _decideLeave('approved'),
                      child: _actionLoading
                          ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                          : const Text('Approve'),
                    ),
                  ],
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
      case 'approved':
        return Colors.green.shade100;
      case 'rejected':
        return Colors.red.shade100;
      case 'cancelled':
        return Colors.grey.shade100;
      case 'returned':
        return Colors.blue.shade100;
      case 'pending':
        return Colors.amber.shade100;
      default:
        return Colors.grey.shade100;
    }
  }
}
