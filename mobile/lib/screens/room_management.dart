import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';

class RoomManagementScreen extends StatefulWidget {
  final SessionData session;
  final String? selectedHostelId;

  const RoomManagementScreen({
    super.key,
    required this.session,
    this.selectedHostelId,
  });

  @override
  State<RoomManagementScreen> createState() => _RoomManagementScreenState();
}

class _RoomManagementScreenState extends State<RoomManagementScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _hostels = [];
  List<RoomModel> _rooms = [];
  BedLimitInfo? _bedLimitInfo;
  String? _selectedHostelId;
  String _searchQuery = '';

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  @override
  void initState() {
    super.initState();
    _selectedHostelId = widget.selectedHostelId;
    _loadAll();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final hostelsRes = await ApiClient.get('/hostels');
      final hostels = _asList(hostelsRes['hostels']);

      if (_selectedHostelId == null && hostels.isNotEmpty) {
        _selectedHostelId = hostels.first['_id']?.toString();
      }

      await _loadRooms();

      if (_selectedHostelId != null && _selectedHostelId!.isNotEmpty) {
        try {
          final limitRes = await ApiClientRoomBedHelpers.getBedLimitInfo(_selectedHostelId!);
          if (mounted) {
            setState(() => _bedLimitInfo = BedLimitInfo.fromJson(limitRes));
          }
        } catch (_) {}
      }

      if (mounted) {
        setState(() => _hostels = hostels);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadRooms() async {
    try {
      final hq = _selectedHostelId != null && _selectedHostelId!.isNotEmpty
          ? '?hostelId=$_selectedHostelId'
          : '';
      final res = await ApiClient.get('/bed-map$hq');
      final floors = _asList(res['floors']);
      final rooms = <RoomModel>[];
      for (final f in floors) {
        for (final r in _asList(f['rooms'])) {
          rooms.add(RoomModel.fromJson(r));
        }
      }
      
      // Extract bed stats from response
      final stats = res['stats'] as Map<String, dynamic>? ?? {};
      final planUsage = res['planUsage'] as Map<String, dynamic>? ?? {};
      
      // Merge stats and planUsage into bedLimitInfo
      final mergedInfo = {
        ...planUsage,
        'vacantBeds': stats['vacant'] ?? 0,
        'occupiedBeds': stats['occupied'] ?? 0,
        'maintenanceBeds': stats['maintenance'] ?? 0,
        'reservedBeds': stats['reserved'] ?? 0,
        'onNoticeBeds': stats['on_notice'] ?? 0,
        'totalBeds': stats['total'] ?? 0,
        'usedBeds': (stats['occupied'] as int? ?? 0) + (stats['on_notice'] as int? ?? 0) + (stats['reserved'] as int? ?? 0),
      };
      
      if (mounted) {
        setState(() {
          _rooms = rooms;
          _bedLimitInfo = BedLimitInfo.fromJson(mergedInfo);
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  List<RoomModel> get _filteredRooms {
    if (_searchQuery.isEmpty) return _rooms;
    final q = _searchQuery.toLowerCase();
    return _rooms.where((r) {
      return r.number.toString().contains(q) ||
          r.floor.toString().contains(q);
    }).toList();
  }

  Future<void> _createRoom() async {
    final form = RoomCreationForm(
      floor: 1,
      number: '1',
      sharing: 1,
      baseRentPaise: 50000, // 500 INR
      hasAc: false,
      amenities: [],
      bedsToAdd: 1,
    );

    if (!mounted) return;
    final ctx = context;
    final nav = Navigator.of(context);
    await showDialog<bool>(
      context: context,
      builder: (dialogCtx) => _RoomCreationDialog(
        form: form,
        onSubmit: (updatedForm) async {
          try {
            if (_selectedHostelId == null || _selectedHostelId!.isEmpty) {
              throw const ApiException('Please select a hostel first', 400);
            }
            final rooms = [{
              'floor': updatedForm.floor,
              'number': updatedForm.number,
              'sharing': updatedForm.sharing,
              'baseRentPaise': updatedForm.baseRentPaise,
              'hasAc': updatedForm.hasAc,
              'amenities': updatedForm.amenities,
              'bedsToAdd': updatedForm.bedsToAdd,
            }];
            await ApiClientRoomBedHelpers.createRoomsWithBeds(_selectedHostelId!, rooms);
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                const SnackBar(content: Text('Room created successfully')),
              );
              nav.pop();
              await _loadRooms();
            }
          } catch (e) {
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                SnackBar(content: Text('Error: $e')),
              );
            }
          }
        },
      ),
    );
  }

  Future<void> _editRoom(RoomModel room) async {
    if (!mounted) return;
    final ctx = context;
    final nav = Navigator.of(context);
    await showDialog<bool>(
      context: context,
      builder: (dialogCtx) => _RoomEditDialog(
        room: room,
        onSubmit: (floor, number, rent, hasAc, amenities) async {
          try {
            await ApiClientRoomBedHelpers.updateRoom(room.id, {
              'floor': floor,
              'number': number,
              'baseRentPaise': rent,
              'hasAc': hasAc,
              'amenities': amenities,
            });
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                const SnackBar(content: Text('Room updated successfully')),
              );
              nav.pop();
              await _loadRooms();
            }
          } catch (e) {
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                SnackBar(content: Text('Error: $e')),
              );
            }
          }
        },
      ),
    );
  }

  Future<void> _deleteRoom(RoomModel room) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Room'),
        content: Text(
          'Are you sure you want to delete Room ${room.number}?\n\n'
          'This will delete all beds in this room. Occupied beds cannot be deleted.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    try {
      await ApiClient.delete('/rooms/${room.id}');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Room deleted successfully')),
        );
        await _loadRooms();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    }
  }

  Future<void> _addBedsToRoom(RoomModel room) async {
    if (!mounted) return;
    final ctx = context;
    final nav = Navigator.of(context);
    await showDialog<int>(
      context: context,
      builder: (dialogCtx) => _AddBedsDialog(
        maxBeds: 12,
        currentBeds: room.sharing,
        onSubmit: (numBeds) async {
          try {
            await ApiClient.patch('/rooms/${room.id}', {
              'sharing': room.sharing + numBeds,
            });
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                SnackBar(content: Text('Added $numBeds bed(s) successfully')),
              );
              nav.pop(numBeds);
              await _loadRooms();
              await _loadAll(); // Refresh bed limit info
            }
          } catch (e) {
            if (mounted) {
              // ignore: use_build_context_synchronously
              ScaffoldMessenger.of(ctx).showSnackBar(
                SnackBar(content: Text('Error: $e')),
              );
            }
          }
        },
      ),
    );
  }

  Future<void> _toggleBedMaintenance(BedModel bed) async {
    if (bed.status != 'vacant') {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Only vacant beds can toggle maintenance')),
        );
      }
      return;
    }

    final newStatus = bed.status == 'maintenance' ? 'vacant' : 'maintenance';
    final action = newStatus == 'maintenance' ? 'Mark as' : 'Restore from';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirm'),
        content: Text(
          '$action maintenance: ${bed.label} in Room ${bed.roomId}?\n\n'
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

    try {
      await ApiClientRoomBedHelpers.updateBedStatus(bed.id, newStatus);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Bed ${newStatus == 'maintenance' ? 'marked' : 'restored'} successfully')),
        );
        await _loadRooms();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final bedUsageText = _bedLimitInfo != null
        ? '${_bedLimitInfo!.usedBeds}/${_bedLimitInfo!.totalBeds} beds used'
        : 'No limit info';

    return Scaffold(
      appBar: AppBar(
        title: const Text('Room Management'),
        elevation: 0,
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: _hostels.length > 1
                          ? DropdownButtonFormField<String?>(
                              initialValue: _selectedHostelId,
                              decoration: const InputDecoration(
                                labelText: 'Hostel',
                                border: OutlineInputBorder(),
                                isDense: true,
                              ),
                              items: _hostels.map((h) => DropdownMenuItem<String?>(
                                    value: h['_id']?.toString(),
                                    child: Text((h['name'] ?? '').toString()),
                                  )).toList(),
                              onChanged: (v) {
                                setState(() => _selectedHostelId = v);
                                _loadAll();
                              },
                            )
                          : Container(),
                    ),
                    if (_hostels.length > 1) const SizedBox(width: 8),
                    FilledButton.icon(
                      onPressed: _createRoom,
                      icon: const Icon(Icons.add),
                      label: const Text('Add Room & Beds'),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        onChanged: (v) => setState(() => _searchQuery = v),
                        decoration: InputDecoration(
                          hintText: 'Search floor or room number...',
                          prefixIcon: const Icon(Icons.search),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                          ),
                          isDense: true,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                if (_bedLimitInfo != null)
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      _buildKpiBadge('Vacant', '${_bedLimitInfo!.vacantBeds}', Colors.green.shade600),
                      _buildKpiBadge('Reserved', '${_bedLimitInfo!.reservedBeds}', Colors.orange.shade600),
                      _buildKpiBadge('Occupant', '${_bedLimitInfo!.occupiedBeds}', Colors.blue.shade600),
                      _buildKpiBadge('On Notice', '${_bedLimitInfo!.onNoticeBeds}', Colors.purple.shade600),
                      _buildKpiBadge('Maintenance', '${_bedLimitInfo!.maintenanceBeds}', Colors.red.shade600),
                    ],
                  ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: Text('Error: $_error'),
                        ),
                      )
                    : _filteredRooms.isEmpty
                        ? Center(
                            child: Padding(
                              padding: const EdgeInsets.all(24),
                              child: Text(
                                _searchQuery.isEmpty
                                    ? 'No rooms created yet. Add one to get started.'
                                    : 'No rooms match your search.',
                              ),
                            ),
                          )
                        : RefreshIndicator(
                            onRefresh: _loadAll,
                            child: ListView.builder(
                              padding: const EdgeInsets.all(16),
                              itemCount: _filteredRooms.length,
                              itemBuilder: (_, i) {
                                final room = _filteredRooms[i];
                                final occupiedBeds =
                                    room.beds.where((b) => b.status == 'occupied').length;
                                final vacantBeds =
                                    room.beds.where((b) => b.status == 'vacant').length;
                                return Card(
                                  margin: const EdgeInsets.only(bottom: 12),
                                  child: Padding(
                                    padding: const EdgeInsets.all(16),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Expanded(
                                              child: Column(
                                                crossAxisAlignment: CrossAxisAlignment.start,
                                                children: [
                                                  Text(
                                                    'Floor ${room.floor} · Room ${room.number}',
                                                    style: const TextStyle(
                                                      fontSize: 16,
                                                      fontWeight: FontWeight.bold,
                                                    ),
                                                  ),
                                                  Text(
                                                    '${formatINR(room.baseRentPaise)}/mo ${room.hasAc ? '· AC' : ''}',
                                                    style: const TextStyle(
                                                      fontSize: 13,
                                                      color: Colors.black54,
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                            if (room.amenities.isNotEmpty)
                                              Tooltip(
                                                message: room.amenities.join(', '),
                                                child: const Icon(Icons.info_outline, size: 20),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 12),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 4,
                                          children: [
                                            Chip(
                                              label: Text('$occupiedBeds occupied'),
                                              backgroundColor: Colors.indigo.shade50,
                                            ),
                                            Chip(
                                              label: Text('$vacantBeds vacant'),
                                              backgroundColor: Colors.green.shade50,
                                            ),
                                            Chip(
                                              label: Text('${room.sharing} total'),
                                              backgroundColor: Colors.grey.shade200,
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 12),
                                        Wrap(
                                          spacing: 8,
                                          children: [
                                            OutlinedButton.icon(
                                              onPressed: () => _editRoom(room),
                                              icon: const Icon(Icons.edit, size: 18),
                                              label: const Text('Edit'),
                                            ),
                                            OutlinedButton.icon(
                                              onPressed: () => _addBedsToRoom(room),
                                              icon: const Icon(Icons.add, size: 18),
                                              label: const Text('Add Beds'),
                                            ),
                                            if (vacantBeds > 0)
                                              OutlinedButton.icon(
                                                onPressed: () {
                                                  final vacantBed = room.beds
                                                      .firstWhere((b) => b.status == 'vacant');
                                                  _toggleBedMaintenance(vacantBed);
                                                },
                                                icon: const Icon(Icons.build, size: 18),
                                                label: const Text('Maintenance'),
                                              ),
                                            OutlinedButton.icon(
                                              onPressed: () => _deleteRoom(room),
                                              icon: const Icon(Icons.delete, size: 18),
                                              label: const Text('Delete'),
                                              style: OutlinedButton.styleFrom(
                                                foregroundColor: Colors.red,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                          ),
          ),
        ],
      ),
    );
  }

  Widget _buildKpiBadge(String label, String value, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        border: Border.all(color: color),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(value, style: TextStyle(fontWeight: FontWeight.bold, color: color, fontSize: 14)),
          const SizedBox(width: 4),
          Text(label, style: TextStyle(fontSize: 12, color: color)),
        ],
      ),
    );
  }
}

class _RoomCreationDialog extends StatefulWidget {
  final RoomCreationForm form;
  final Future<void> Function(RoomCreationForm) onSubmit;

  const _RoomCreationDialog({
    required this.form,
    required this.onSubmit,
  });

  @override
  State<_RoomCreationDialog> createState() => _RoomCreationDialogState();
}

class _RoomCreationDialogState extends State<_RoomCreationDialog> {
  late int _floor;
  late String _number;
  late int _sharing;
  late num _baseRent;
  late bool _hasAc;
  late List<String> _amenities;
  late int _beds;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _floor = widget.form.floor;
    _number = widget.form.number.toString();
    _sharing = widget.form.sharing;
    _baseRent = widget.form.baseRentPaise / 100;
    _hasAc = widget.form.hasAc;
    _amenities = [...widget.form.amenities];
    _beds = widget.form.bedsToAdd;
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Add Room & Beds (BED-1)'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          spacing: 12,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Floor', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Colors.black54)),
                      const SizedBox(height: 6),
                      TextField(
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
                        onChanged: (v) => _floor = int.tryParse(v) ?? 1,
                        controller: TextEditingController(text: _floor.toString()),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Room Number', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Colors.black54)),
                      const SizedBox(height: 6),
                      TextField(
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
                        onChanged: (v) => _number = v,
                        controller: TextEditingController(text: _number),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Sharing (beds)', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Colors.black54)),
                      const SizedBox(height: 6),
                      TextField(
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
                        onChanged: (v) => _sharing = int.tryParse(v) ?? 1,
                        controller: TextEditingController(text: _sharing.toString()),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Monthly Rent (₹)', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Colors.black54)),
                      const SizedBox(height: 6),
                      TextField(
                        keyboardType: TextInputType.numberWithOptions(decimal: true),
                        decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
                        onChanged: (v) => _baseRent = num.tryParse(v) ?? 0,
                        controller: TextEditingController(text: _baseRent.toString()),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            CheckboxListTile(
              title: const Text('Air Conditioned (AC)', style: TextStyle(fontSize: 12)),
              value: _hasAc,
              onChanged: (v) => setState(() => _hasAc = v ?? false),
              contentPadding: EdgeInsets.zero,
              visualDensity: VisualDensity.compact,
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _submitting ? null : () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _submitting
              ? null
              : () async {
                  setState(() => _submitting = true);
                  try {
                    final form = RoomCreationForm(
                      floor: _floor,
                      number: _number,
                      sharing: _sharing,
                      baseRentPaise: _baseRent * 100,
                      hasAc: _hasAc,
                      amenities: _amenities,
                      bedsToAdd: _sharing,
                    );
                    await widget.onSubmit(form);
                  } finally {
                    if (mounted) setState(() => _submitting = false);
                  }
                },
          child: _submitting
              ? const SizedBox(
                  height: 16,
                  width: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Text('Create Room'),
        ),
      ],
    );
  }
}

class _RoomEditDialog extends StatefulWidget {
  final RoomModel room;
  final Future<void> Function(int floor, String number, num rent, bool hasAc, List<String> amenities)
      onSubmit;

  const _RoomEditDialog({
    required this.room,
    required this.onSubmit,
  });

  @override
  State<_RoomEditDialog> createState() => _RoomEditDialogState();
}

class _RoomEditDialogState extends State<_RoomEditDialog> {
  late int _floor;
  late String _number;
  late num _baseRent;
  late bool _hasAc;
  late List<String> _amenities;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _floor = widget.room.floor;
    _number = widget.room.number.toString();
    _baseRent = widget.room.baseRentPaise / 100;
    _hasAc = widget.room.hasAc;
    _amenities = [...widget.room.amenities];
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Edit Room'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Floor', border: OutlineInputBorder()),
              onChanged: (v) => _floor = int.tryParse(v) ?? 1,
              controller: TextEditingController(text: _floor.toString()),
            ),
            const SizedBox(height: 10),
            TextField(
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Room Number', border: OutlineInputBorder()),
              onChanged: (v) => _number = v,
              controller: TextEditingController(text: _number),
            ),
            const SizedBox(height: 10),
            TextField(
              keyboardType: TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: 'Base Rent (INR)', border: OutlineInputBorder()),
              onChanged: (v) => _baseRent = num.tryParse(v) ?? 0,
              controller: TextEditingController(text: _baseRent.toString()),
            ),
            const SizedBox(height: 10),
            CheckboxListTile(
              title: const Text('AC Available'),
              value: _hasAc,
              onChanged: (v) => setState(() => _hasAc = v ?? false),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _submitting ? null : () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _submitting
              ? null
              : () async {
                  setState(() => _submitting = true);
                  try {
                    await widget.onSubmit(_floor, _number, _baseRent * 100, _hasAc, _amenities);
                  } finally {
                    if (mounted) setState(() => _submitting = false);
                  }
                },
          child: _submitting
              ? const SizedBox(
                  height: 16,
                  width: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Text('Update'),
        ),
      ],
    );
  }
}

class _AddBedsDialog extends StatefulWidget {
  final int maxBeds;
  final int currentBeds;
  final Future<void> Function(int) onSubmit;

  const _AddBedsDialog({
    required this.maxBeds,
    required this.currentBeds,
    required this.onSubmit,
  });

  @override
  State<_AddBedsDialog> createState() => _AddBedsDialogState();
}

class _AddBedsDialogState extends State<_AddBedsDialog> {
  late int _numBeds;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _numBeds = 1;
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Add Beds to Room'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('Current: ${widget.currentBeds} beds'),
          const SizedBox(height: 16),
          TextField(
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(
              labelText: 'Number of Beds to Add',
              border: OutlineInputBorder(),
            ),
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            onChanged: (v) {
              final num = int.tryParse(v) ?? 1;
              final remaining = widget.maxBeds - widget.currentBeds;
              _numBeds = num.clamp(1, remaining);
            },
            controller: TextEditingController(text: _numBeds.toString()),
          ),
          const SizedBox(height: 8),
          Text(
            'Max ${widget.maxBeds - widget.currentBeds} more beds allowed',
            style: const TextStyle(fontSize: 12, color: Colors.black54),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: _submitting ? null : () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _submitting
              ? null
              : () async {
                  setState(() => _submitting = true);
                  try {
                    await widget.onSubmit(_numBeds);
                  } finally {
                    if (mounted) setState(() => _submitting = false);
                  }
                },
          child: _submitting
              ? const SizedBox(
                  height: 16,
                  width: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Text('Add'),
        ),
      ],
    );
  }
}
