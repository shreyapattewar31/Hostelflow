import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class BedDetailDialog extends StatefulWidget {
  final BedModel bed;
  final RoomModel room;
  final SessionData session;
  final VoidCallback onRefresh;

  const BedDetailDialog({
    super.key,
    required this.bed,
    required this.room,
    required this.session,
    required this.onRefresh,
  });

  @override
  State<BedDetailDialog> createState() => _BedDetailDialogState();
}

class _BedDetailDialogState extends State<BedDetailDialog> {
  bool _actionLoading = false;

  bool get _isOwner => widget.session.user.role == 'owner';
  bool get _isWarden => widget.session.user.role == 'warden';
  bool get _canManageBeds => _isOwner || _isWarden;
  bool get _isOccupied => widget.bed.status == 'occupied' || widget.bed.status == 'on_notice';
  bool get _canToggleMaintenance => widget.bed.status == 'vacant' || widget.bed.status == 'maintenance';

  Future<void> _toggleMaintenance() async {
    if (!_canManageBeds || !_canToggleMaintenance) return;

    final newStatus = widget.bed.status == 'maintenance' ? 'vacant' : 'maintenance';
    final action = newStatus == 'maintenance' ? 'Mark as' : 'Restore from';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirm'),
        content: Text(
          '$action maintenance: ${widget.bed.label}?\n\n'
          'This will affect bed availability.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _actionLoading = true);
    try {
      await ApiClientRoomBedHelpers.updateBedStatus(widget.bed.id, newStatus);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Bed ${newStatus == 'maintenance' ? 'marked' : 'restored'} successfully')),
        );
        widget.onRefresh();
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _actionLoading = false);
    }
  }

  Future<void> _transferResident() async {
    if (!_canManageBeds || !_isOccupied) return;

    final residentId = widget.bed.currentResidentId?['_id']?.toString();
    if (residentId == null) return;

    // Get available beds for transfer
    final targetBedId = await showDialog<String>(
      context: context,
      builder: (ctx) => _ResidentTransferDialog(
        currentBedId: widget.bed.id,
        currentRoomId: widget.room.id,
        onSelect: (bedId) => Navigator.pop(ctx, bedId),
      ),
    );

    if (targetBedId == null) return;

    setState(() => _actionLoading = true);
    try {
      await ApiClientRoomBedHelpers.transferResident(residentId, targetBedId);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Resident transferred successfully')),
        );
        widget.onRefresh();
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _actionLoading = false);
    }
  }

  Future<void> _deleteRoom() async {
    if (!_isOwner) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Room?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Room ${widget.room.number} (Floor ${widget.room.floor})',
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
            ),
            const SizedBox(height: 12),
            Text(
              '⚠️  This action is permanent and cannot be undone.',
              style: TextStyle(color: Colors.red.shade700, fontSize: 12),
            ),
            const SizedBox(height: 8),
            const Text(
              'All bed data, history, and records will be deleted.',
              style: TextStyle(fontSize: 12),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete Room'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _actionLoading = true);
    try {
      await ApiClient.delete('/rooms/${widget.room.id}');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Room deleted successfully')),
        );
        widget.onRefresh();
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _actionLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final resident = widget.bed.currentResidentId;
    final statusColor = _bedStatusColor(widget.bed.status);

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
                          'Bed ${widget.bed.label}',
                          style: const TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        Text(
                          'Room ${widget.room.number} · Floor ${widget.room.floor}',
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
                      widget.bed.status.toUpperCase(),
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 20),
              const Text('Room Details', style: TextStyle(fontWeight: FontWeight.bold)),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('Base Rent:', style: TextStyle(color: Colors.black54)),
                    const SizedBox(width: 8),
                    Text(
                      formatINR(widget.room.baseRentPaise),
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    const Text('Sharing:', style: TextStyle(color: Colors.black54)),
                    const SizedBox(width: 8),
                    Text(
                      '${widget.room.sharing} beds',
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
              if (widget.room.hasAc)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Text('AC:', style: TextStyle(color: Colors.black54)),
                      const SizedBox(width: 8),
                      const Chip(label: Text('Yes', style: TextStyle(fontSize: 11))),
                    ],
                  ),
                ),
              if (widget.room.amenities.isNotEmpty) ...[
                const SizedBox(height: 8),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Wrap(
                    spacing: 6,
                    children: widget.room.amenities
                        .map((a) => Chip(
                              label: Text(a, style: const TextStyle(fontSize: 11)),
                              visualDensity: VisualDensity.compact,
                            ))
                        .toList(),
                  ),
                ),
              ],
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 20),
              if (_isOccupied) ...[
                const Text('Resident', style: TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 8),
                if (resident != null) ...[
                  Text(resident['name']?.toString() ?? '—'),
                  Text(
                    resident['phone']?.toString() ?? '—',
                    style: const TextStyle(fontSize: 12, color: Colors.black54),
                  ),
                  if (resident['email'] != null)
                    Text(
                      resident['email']?.toString() ?? '—',
                      style: const TextStyle(fontSize: 12, color: Colors.black54),
                    ),
                  const SizedBox(height: 20),
                  const Divider(),
                  const SizedBox(height: 20),
                ],
              ],
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _actionLoading ? null : () => Navigator.pop(context),
                    child: const Text('Close'),
                  ),
                  if (_canManageBeds && _canToggleMaintenance) ...[
                    const SizedBox(width: 8),
                    FilledButton.tonal(
                      onPressed: _actionLoading ? null : _toggleMaintenance,
                      child: _actionLoading
                          ? const SizedBox(
                              height: 18,
                              width: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Text(widget.bed.status == 'maintenance' ? 'Mark Vacant' : 'Maintenance'),
                    ),
                  ],
                  if (_canManageBeds && _isOccupied) ...[
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: _actionLoading ? null : _transferResident,
                      child: _actionLoading
                          ? const SizedBox(
                              height: 18,
                              width: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('Transfer'),
                    ),
                  ],
                  if (_isOwner && !_isOccupied) ...[
                    const SizedBox(width: 8),
                    FilledButton(
                      style: FilledButton.styleFrom(backgroundColor: Colors.red),
                      onPressed: _actionLoading ? null : _deleteRoom,
                      child: _actionLoading
                          ? const SizedBox(
                              height: 18,
                              width: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('Delete Room'),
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

  Color _bedStatusColor(String status) {
    switch (status) {
      case 'vacant':
        return Colors.green.shade100;
      case 'reserved':
        return Colors.amber.shade100;
      case 'occupied':
        return Colors.indigo.shade100;
      case 'on_notice':
        return Colors.purple.shade100;
      case 'maintenance':
        return Colors.grey.shade300;
      default:
        return Colors.grey.shade200;
    }
  }
}

class _ResidentTransferDialog extends StatefulWidget {
  final String currentBedId;
  final String currentRoomId;
  final Function(String) onSelect;

  const _ResidentTransferDialog({
    required this.currentBedId,
    required this.currentRoomId,
    required this.onSelect,
  });

  @override
  State<_ResidentTransferDialog> createState() => _ResidentTransferDialogState();
}

class _ResidentTransferDialogState extends State<_ResidentTransferDialog> {
  bool _loading = true;
  List<Map<String, dynamic>> _availableBeds = [];

  @override
  void initState() {
    super.initState();
    _loadAvailableBeds();
  }

  Future<void> _loadAvailableBeds() async {
    try {
      final res = await ApiClient.get('/bed-map');
      final floors = (res['floors'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
      final vacantBeds = <Map<String, dynamic>>[];
      for (final f in floors) {
        final rooms = (f['rooms'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
        for (final room in rooms) {
          final beds = (room['beds'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>();
          for (final bed in beds) {
            if (bed['_id'] != widget.currentBedId && bed['status'] == 'vacant') {
              vacantBeds.add({
                ...bed,
                'roomId': {
                  '_id': room['_id'],
                  'number': room['number'],
                  'floor': f['floor'] ?? room['floor'],
                  'baseRentPaise': room['baseRentPaise'],
                },
              });
            }
          }
        }
      }
      if (mounted) {
        setState(() {
          _availableBeds = vacantBeds;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Select Target Bed'),
      content: SizedBox(
        width: double.maxFinite,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _availableBeds.isEmpty
                ? const Center(child: Text('No available beds found'))
                : ListView.builder(
                    shrinkWrap: true,
                    itemCount: _availableBeds.length,
                    itemBuilder: (_, i) {
                      final bed = _availableBeds[i];
                      final room = bed['roomId'] is Map ? bed['roomId'] : null;
                      return ListTile(
                        title: Text('Bed ${bed['label']} - Room ${room?['number'] ?? '—'}'),
                        subtitle: Text('Floor ${room?['floor'] ?? '—'} · ${formatINR(room?['baseRentPaise'] as num?)}'),
                        onTap: () => widget.onSelect(bed['_id']?.toString() ?? ''),
                      );
                    },
                  ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
      ],
    );
  }
}
