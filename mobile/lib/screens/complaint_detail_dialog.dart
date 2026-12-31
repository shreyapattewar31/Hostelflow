import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class ComplaintDetailDialog extends StatefulWidget {
  final ComplaintModel complaint;
  final SessionData session;
  final VoidCallback onRefresh;

  const ComplaintDetailDialog({
    super.key,
    required this.complaint,
    required this.session,
    required this.onRefresh,
  });

  @override
  State<ComplaintDetailDialog> createState() => _ComplaintDetailDialogState();
}

class _ComplaintDetailDialogState extends State<ComplaintDetailDialog> {
  bool _actionLoading = false;

  bool get _isOwnerOrWarden => widget.session.user.role == 'owner' || widget.session.user.role == 'warden';
  bool get _isResolved => widget.complaint.status == 'resolved' || widget.complaint.status == 'closed';

  Future<void> _updateStatus(String newStatus) async {
    if (!_isOwnerOrWarden) return;

    final noteCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${newStatus.replaceAll('_', ' ').toUpperCase()} Complaint'),
        content: TextField(
          controller: noteCtrl,
          decoration: const InputDecoration(
            labelText: 'Note',
            border: OutlineInputBorder(),
            hintText: 'Add a note (optional)',
          ),
          maxLines: 3,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Update')),
        ],
      ),
    );

    if (ok != true) return;
    final note = noteCtrl.text.trim().isEmpty ? 'Status updated' : noteCtrl.text.trim();

    setState(() => _actionLoading = true);
    try {
      await ApiClientRoomBedHelpers.updateComplaintStatus(widget.complaint.id, newStatus, note);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Complaint ${newStatus.replaceAll('_', ' ').toLowerCase()}')),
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
    final resident = widget.complaint.residentId;
    final statusColor = _getStatusColor(widget.complaint.status);
    final priorityColor = _getPriorityColor(widget.complaint.priority);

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
                          widget.complaint.title,
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                        ),
                        Text(
                          widget.complaint.category.toUpperCase(),
                          style: const TextStyle(fontSize: 11, color: Colors.black54),
                        ),
                      ],
                    ),
                  ),
                  Chip(
                    label: Text(
                      widget.complaint.status.replaceAll('_', ' ').toUpperCase(),
                      style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white),
                    ),
                    backgroundColor: statusColor,
                    visualDensity: VisualDensity.compact,
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Chip(
                    label: Text(
                      widget.complaint.priority.toUpperCase(),
                      style: const TextStyle(fontSize: 9, fontWeight: FontWeight.bold),
                    ),
                    backgroundColor: priorityColor,
                    visualDensity: VisualDensity.compact,
                  ),
                  if (widget.complaint.isOverdue)
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: Chip(
                        label: const Text(
                          'OVERDUE',
                          style: TextStyle(fontSize: 9, fontWeight: FontWeight.bold, color: Colors.white),
                        ),
                        backgroundColor: Colors.red,
                        visualDensity: VisualDensity.compact,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Description', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              Text(
                widget.complaint.description,
                style: const TextStyle(fontSize: 13, color: Colors.black87),
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Resident & Location', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (resident != null) ...[
                Text(resident['name']?.toString() ?? '—', style: const TextStyle(fontWeight: FontWeight.w600)),
                Text(resident['phone']?.toString() ?? '—', style: const TextStyle(fontSize: 12, color: Colors.black54)),
              ] else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              if (widget.complaint.roomNumber != null && widget.complaint.roomNumber!.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Row(
                    children: [
                      const Text('Room:', style: TextStyle(color: Colors.black54, fontSize: 11)),
                      const SizedBox(width: 6),
                      Text(widget.complaint.roomNumber ?? '—',
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w500)),
                    ],
                  ),
                ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Due Date (SLA)', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                  Text(
                    formatDate(widget.complaint.dueAt),
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: widget.complaint.isOverdue ? Colors.red.shade700 : Colors.green.shade700,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Resolution History', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (widget.complaint.history.isEmpty)
                const Text('No history yet.', style: TextStyle(fontSize: 12, color: Colors.black54))
              else
                ...widget.complaint.history.map((h) {
                  final hStatus = (h['status'] ?? 'unknown').toString();
                  final hNote = (h['note'] ?? '').toString();
                  final hName = (h['byName'] ?? 'System').toString();
                  final hAt = DateTime.tryParse(h['at']?.toString() ?? '');
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        border: Border.all(color: Colors.grey.shade300),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(
                                hStatus.replaceAll('_', ' ').toUpperCase(),
                                style: TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 11,
                                  color: _getStatusColor(hStatus),
                                ),
                              ),
                              if (hAt != null)
                                Text(
                                  formatDateTime(hAt),
                                  style: const TextStyle(fontSize: 9, color: Colors.black54),
                                ),
                            ],
                          ),
                          if (hNote.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 4),
                              child: Text(
                                hNote,
                                style: const TextStyle(fontSize: 11, color: Colors.black87),
                              ),
                            ),
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              'by $hName',
                              style: const TextStyle(fontSize: 9, color: Colors.black54, fontStyle: FontStyle.italic),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                }),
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
                  if (_isOwnerOrWarden && !_isResolved) ...[
                    const SizedBox(width: 8),
                    if (widget.complaint.status == 'open')
                      OutlinedButton(
                        onPressed: _actionLoading ? null : () => _updateStatus('in_progress'),
                        child: const Text('Start', style: TextStyle(fontSize: 12)),
                      ),
                    if (widget.complaint.status != 'open')
                      const SizedBox(width: 8),
                    if (widget.complaint.status != 'open')
                      FilledButton(
                        onPressed: _actionLoading ? null : () => _updateStatus('resolved'),
                        child: _actionLoading
                            ? const SizedBox(
                                height: 18,
                                width: 18,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Text('Resolve', style: TextStyle(fontSize: 12)),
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
      case 'open':
        return Colors.red.shade600;
      case 'in_progress':
        return Colors.orange.shade600;
      case 'resolved':
        return Colors.green.shade600;
      case 'closed':
        return Colors.grey.shade600;
      default:
        return Colors.grey.shade600;
    }
  }

  Color _getPriorityColor(String priority) {
    switch (priority) {
      case 'high':
        return Colors.red.shade600;
      case 'medium':
        return Colors.orange.shade600;
      case 'low':
        return Colors.amber.shade600;
      default:
        return Colors.grey.shade600;
    }
  }
}
