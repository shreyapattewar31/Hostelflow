import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class ResidentDetailDialog extends StatefulWidget {
  final ResidentDetailModel resident;
  final SessionData session;
  final VoidCallback onRefresh;

  const ResidentDetailDialog({
    super.key,
    required this.resident,
    required this.session,
    required this.onRefresh,
  });

  @override
  State<ResidentDetailDialog> createState() => _ResidentDetailDialogState();
}

class _ResidentDetailDialogState extends State<ResidentDetailDialog> {
  final _actionLoading = false;

  bool get _isOwner => widget.session.user.role == 'owner';
  bool get _isAccountant => widget.session.user.role == 'accountant';
  bool get _canSeeFinancial => _isOwner || _isAccountant;

  @override
  Widget build(BuildContext context) {
    final room = widget.resident.currentRoomId;
    final bed = widget.resident.currentBedId;
    final hostel = widget.resident.hostelId;
    final guardian = widget.resident.guardian;
    final kycDetails = widget.resident.kycDetails;
    final emergencyContact = widget.resident.emergencyContact;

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
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                widget.resident.name,
                                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (widget.resident.isMinor) ...[
                              const SizedBox(width: 6),
                              Chip(
                                label: const Text('Minor', style: TextStyle(fontSize: 9)),
                                visualDensity: VisualDensity.compact,
                              ),
                            ],
                          ],
                        ),
                        Text(
                          widget.resident.phone,
                          style: const TextStyle(fontSize: 12, color: Colors.black54),
                        ),
                      ],
                    ),
                  ),
                  Chip(
                    label: Text(
                      widget.resident.status.replaceAll('_', ' ').toUpperCase(),
                      style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white),
                    ),
                    backgroundColor: _getStatusColorObject(widget.resident.status),
                    visualDensity: VisualDensity.compact,
                  ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Personal Details', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (widget.resident.email != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Email:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(widget.resident.email ?? '—',
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                      ),
                    ],
                  ),
                ),
              if (widget.resident.dob != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('DOB:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Text(formatDate(widget.resident.dob),
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                    ],
                  ),
                ),
              if (widget.resident.gender != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Gender:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Text(widget.resident.gender ?? '—',
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                    ],
                  ),
                ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Admission Details', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('Joined:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                    const SizedBox(width: 8),
                    Text(formatDate(widget.resident.joinedAt),
                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                  ],
                ),
              ),
              if (hostel != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Hostel:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(hostel['name']?.toString() ?? '—',
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                      ),
                    ],
                  ),
                ),
              if (room != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Room:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Text(
                          'Room ${room['number']} · Floor ${room['floor'] ?? '—'} · ${formatINR(room['baseRentPaise'] as num?)}',
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                    ],
                  ),
                ),
              if (bed != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('Bed:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      const SizedBox(width: 8),
                      Text(bed['label']?.toString() ?? '—',
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                    ],
                  ),
                ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Guardian Information', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (guardian != null)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (guardian['name'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(guardian['name']?.toString() ?? '—',
                            style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
                      ),
                    if (guardian['phone'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(guardian['phone']?.toString() ?? '—',
                            style: const TextStyle(fontSize: 11, color: Colors.black54)),
                      ),
                    if (guardian['relation'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(guardian['relation']?.toString() ?? '—',
                            style: const TextStyle(fontSize: 11, color: Colors.black54)),
                      ),
                  ],
                )
              else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('KYC Details', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (kycDetails != null)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (kycDetails['aadhaar'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Row(
                          children: [
                            const Text('Aadhaar:', style: TextStyle(color: Colors.black54, fontSize: 11)),
                            const SizedBox(width: 8),
                            Text(
                              widget.resident.isMinor
                                  ? '••••••••••••${(kycDetails['aadhaar']?.toString() ?? '').substring(max(0, (kycDetails['aadhaar']?.toString() ?? '').length - 4))}'
                                  : (kycDetails['aadhaar']?.toString() ?? '—'),
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w500),
                            ),
                          ],
                        ),
                      ),
                    if (kycDetails['idType'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Row(
                          children: [
                            const Text('ID Type:', style: TextStyle(color: Colors.black54, fontSize: 11)),
                            const SizedBox(width: 8),
                            Text(kycDetails['idType']?.toString() ?? '—',
                                style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w500)),
                          ],
                        ),
                      ),
                  ],
                )
              else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 12),
              const Text('Emergency Contact', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
              const SizedBox(height: 8),
              if (emergencyContact != null)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (emergencyContact['name'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(emergencyContact['name']?.toString() ?? '—',
                            style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
                      ),
                    if (emergencyContact['phone'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(emergencyContact['phone']?.toString() ?? '—',
                            style: const TextStyle(fontSize: 11, color: Colors.black54)),
                      ),
                    if (emergencyContact['relation'] != null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 3),
                        child: Text(emergencyContact['relation']?.toString() ?? '—',
                            style: const TextStyle(fontSize: 11, color: Colors.black54)),
                      ),
                  ],
                )
              else
                const Text('—', style: TextStyle(fontSize: 12, color: Colors.black54)),
              if (_canSeeFinancial) ...[
                const SizedBox(height: 20),
                const Divider(),
                const SizedBox(height: 12),
                const Text('Financial Details', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                const SizedBox(height: 8),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Open Dues:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      Text(
                        formatINR(widget.resident.openDuesPaise),
                        style: TextStyle(
                          fontWeight: FontWeight.w600,
                          fontSize: 12,
                          color: widget.resident.openDuesPaise > 0 ? Colors.red.shade700 : Colors.green.shade700,
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Advance:', style: TextStyle(color: Colors.black54, fontSize: 12)),
                      Text(
                        formatINR(widget.resident.advancePaise),
                        style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 20),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _actionLoading ? null : () => Navigator.pop(context),
                    child: const Text('Close'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Color _getStatusColorObject(String status) {
    switch (status) {
      case 'active':
        return Colors.green.shade600;
      case 'on_notice':
        return Colors.orange.shade600;
      case 'moved_out':
        return Colors.red.shade600;
      default:
        return Colors.grey.shade600;
    }
  }
}

int max(int a, int b) => a > b ? a : b;
