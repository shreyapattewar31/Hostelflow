import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../core/api_client.dart';
import '../core/models.dart';
import '../core/offline_gate_queue.dart';

class GuardHome extends StatefulWidget {
  final SessionData session;
  final VoidCallback onSignOut;

  const GuardHome({super.key, required this.session, required this.onSignOut});

  @override
  State<GuardHome> createState() => _GuardHomeState();
}

class _GuardHomeState extends State<GuardHome> {
  int _tab = 0;
  bool _loading = true;
  bool _syncing = false;
  bool _offlineMode = false;
  String? _error;

  final _qrCtrl = TextEditingController();
  final _searchCtrl = TextEditingController();

  String? _hostelId;
  List<Map<String, dynamic>> _residents = [];
  List<Map<String, dynamic>> _logs = [];
  List<Map<String, dynamic>> _currentlyOut = [];
  List<Map<String, dynamic>> _visitors = [];
  List<OfflineGateEntry> _offlineQueue = [];

  @override
  void initState() {
    super.initState();
    _hostelId = widget.session.user.hostelIds.isNotEmpty ? widget.session.user.hostelIds.first : null;
    _loadAll();
  }

  @override
  void dispose() {
    _qrCtrl.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  Future<void> _loadAll() async {
    final queue = await OfflineGateQueue.load();
    setState(() {
      _loading = true;
      _error = null;
      _offlineQueue = queue;
    });
    try {
      final results = await Future.wait([
        ApiClient.get('/residents'),
        ApiClient.get('/gate-logs'),
        ApiClient.get('/visitors'),
      ]);
      if (!mounted) return;
      final residents = _asList(results[0]['residents'])
          .where((r) => (r['status'] ?? '').toString() != 'moved_out')
          .toList();
      setState(() {
        _residents = residents;
        _logs = _asList(results[1]['logs']);
        _currentlyOut = _asList(results[1]['currentlyOut']);
        _visitors = _asList(results[2]['visitors']);
        if (_hostelId == null && residents.isNotEmpty) {
          final h = residents.first['hostelId'];
          _hostelId = h is Map ? h['_id']?.toString() : h?.toString();
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _recordGate({
    required String direction,
    String? residentId,
    String? qrCode,
    required String residentLabel,
  }) async {
    final hostelId = _hostelId;
    if (hostelId == null || hostelId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No assigned hostel found.')),
      );
      return;
    }

    // Resolve residentId from local residents list for QR-only offline entries (sync API requires residentId)
    String? resolvedResidentId = residentId;
    if ((resolvedResidentId == null || resolvedResidentId.isEmpty) && qrCode != null && qrCode.isNotEmpty) {
      final target = qrCode.trim().toUpperCase();
      for (final r in _residents) {
        if ((r['qrCode'] ?? '').toString().trim().toUpperCase() == target) {
          resolvedResidentId = r['_id']?.toString();
          break;
        }
      }
    }

    final clientId = 'mob-${DateTime.now().microsecondsSinceEpoch}';
    final entry = OfflineGateEntry(
      clientId: clientId,
      hostelId: hostelId,
      residentId: resolvedResidentId,
      qrCode: qrCode,
      residentLabel: residentLabel,
      direction: direction,
      atIso: DateTime.now().toIso8601String(),
    );

    if (_offlineMode) {
      if (resolvedResidentId == null || resolvedResidentId.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('QR not found in loaded residents list. Use resident search while offline.')),
        );
        return;
      }
      await OfflineGateQueue.enqueue(entry);
      final q = await OfflineGateQueue.load();
      setState(() => _offlineQueue = q);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Queued offline ($direction): $residentLabel')),
        );
      }
      return;
    }

    try {
      final response = await ApiClient.post('/gate-logs', {
        'hostelId': hostelId,
        'residentId': resolvedResidentId,
        if (qrCode != null && qrCode.isNotEmpty) 'qrCode': qrCode,
        'direction': direction,
        'clientId': clientId,
        'method': qrCode != null && qrCode.isNotEmpty ? 'qr' : 'search',
      });
      _qrCtrl.clear();
      if (mounted) {
        // Check if late return alert was triggered
        final isLateReturn = response['isLateReturn'] == true;
        final alertMsg = response['guardianAlert'];
        final mainMsg = 'Recorded $direction for $residentLabel';
        final fullMsg = isLateReturn && alertMsg != null 
          ? '$mainMsg\n$alertMsg' 
          : mainMsg;
        
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(fullMsg),
            duration: isLateReturn ? const Duration(seconds: 4) : const Duration(seconds: 2),
            backgroundColor: isLateReturn ? Colors.orange.shade800 : null,
          ),
        );
      }
      await _loadAll();
    } catch (e) {
      final errorStr = e.toString();
      final isDuplicateError = errorStr.contains('INVALID_CONSECUTIVE_MOVEMENT') || 
                               errorStr.contains('already marked');
      final isInvalidQr = errorStr.contains('INVALID_QR') || 
                          errorStr.contains('Invalid QR code');
      final isInactiveResident = errorStr.contains('RESIDENT_INACTIVE') || 
                                 errorStr.contains('inactive');
      
      if (isDuplicateError || isInvalidQr || isInactiveResident) {
        // Show blocking error dialog for validation failures
        if (mounted) {
          showDialog(
            context: context,
            builder: (ctx) => AlertDialog(
              title: const Text('Invalid Movement'),
              content: Text(isDuplicateError 
                ? 'Consecutive $direction rejected: $residentLabel is already marked as ${direction == "exit" ? "OUT" : "IN"}.'
                : isInactiveResident
                ? 'This resident is inactive and cannot record movements.'
                : 'QR code is invalid or resident is not in this hostel.'),
              actions: [
                FilledButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: const Text('OK'),
                ),
              ],
            ),
          );
        }
        return;
      }
      
      // Network/other errors: fall back to offline queue (OPS-7)
      await OfflineGateQueue.enqueue(entry);
      final q = await OfflineGateQueue.load();
      setState(() => _offlineQueue = q);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Network error — saved to offline queue: $residentLabel'),
            backgroundColor: Colors.orange.shade700,
          ),
        );
      }
    }
  }

  Future<void> _syncOfflineQueue() async {
    if (_offlineQueue.isEmpty || _syncing) return;
    setState(() => _syncing = true);
    try {
      final payload = _offlineQueue.map((e) => e.toSyncPayload()).toList();
      final res = await ApiClient.post('/gate-logs/sync', {'entries': payload});
      await OfflineGateQueue.clear();
      setState(() {
        _offlineQueue = [];
        _offlineMode = false;
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Synced ${res['synced'] ?? payload.length} log(s) successfully.')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Sync failed: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  Future<void> _logVisitor() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final purposeCtrl = TextEditingController();
    String? residentId = _residents.isNotEmpty ? _residents.first['_id']?.toString() : null;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Log Visitor'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Visitor Name', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(labelText: 'Phone', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: purposeCtrl,
                  decoration: const InputDecoration(labelText: 'Purpose', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: residentId,
                  decoration: const InputDecoration(labelText: 'Visiting Resident', border: OutlineInputBorder()),
                  items: _residents
                      .map((r) => DropdownMenuItem(
                            value: r['_id'].toString(),
                            child: Text((r['name'] ?? '').toString()),
                          ))
                      .toList(),
                  onChanged: (v) => setLocal(() => residentId = v),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Check In')),
          ],
        ),
      ),
    );
    if (ok != true || _hostelId == null || residentId == null) return;
    try {
      await ApiClient.post('/visitors', {
        'hostelId': _hostelId,
        'residentId': residentId,
        'name': nameCtrl.text.trim(),
        'phone': phoneCtrl.text.trim(),
        'purpose': purposeCtrl.text.trim().isEmpty ? 'Visit' : purposeCtrl.text.trim(),
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _checkoutVisitor(String id) async {
    try {
      await ApiClient.patch('/visitors/$id/checkout');
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.session.user.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            const Text('Guard Gate Console', style: TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: _offlineMode ? 'Offline Queue Mode ON' : 'Online Mode',
            icon: Icon(_offlineMode ? Icons.cloud_off : Icons.cloud_done,
                color: _offlineMode ? Colors.amber.shade800 : Colors.green.shade700),
            onPressed: () => setState(() => _offlineMode = !_offlineMode),
          ),
          IconButton(icon: const Icon(Icons.refresh), onPressed: _loadAll),
          IconButton(icon: const Icon(Icons.logout), onPressed: widget.onSignOut),
        ],
      ),
      body: Column(
        children: [
          if (_offlineQueue.isNotEmpty)
            MaterialBanner(
              backgroundColor: Colors.amber.shade50,
              content: Text('${_offlineQueue.length} gate log(s) queued offline.'),
              actions: [
                TextButton(
                  onPressed: _syncing ? null : _syncOfflineQueue,
                  child: Text(_syncing ? 'Syncing...' : 'SYNC NOW'),
                ),
              ],
            ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _tab == 0
                    ? _buildGateTab()
                    : _tab == 1
                        ? _buildLogsTab()
                        : _buildVisitorsTab(),
          ),
        ],
      ),
      floatingActionButton: _tab == 2
          ? FloatingActionButton.extended(
              onPressed: _logVisitor,
              icon: const Icon(Icons.person_add),
              label: const Text('Visitor'),
            )
          : null,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'Gate'),
          NavigationDestination(icon: Icon(Icons.history), label: 'Logs'),
          NavigationDestination(icon: Icon(Icons.badge_outlined), label: 'Visitors'),
        ],
      ),
    );
  }

  Future<void> _openQrScanner() async {
    final scanned = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const _QrScannerPage()),
    );
    if (scanned != null && scanned.trim().isNotEmpty && mounted) {
      setState(() => _qrCtrl.text = scanned.trim());
    }
  }

  Widget _buildGateTab() {
    final query = _searchCtrl.text.trim().toLowerCase();
    final filtered = query.isEmpty
        ? _residents
        : _residents.where((r) {
            final name = (r['name'] ?? '').toString().toLowerCase();
            final qr = (r['qrCode'] ?? '').toString().toLowerCase();
            final phone = (r['phone'] ?? '').toString().toLowerCase();
            final room = r['currentRoomId'] is Map
                ? (r['currentRoomId']['number'] ?? '').toString().toLowerCase()
                : '';
            return name.contains(query) ||
                qr.contains(query) ||
                phone.contains(query) ||
                room.contains(query);
          }).toList();

    final now = DateTime.now();
    bool isToday(dynamic val) {
      final dt = DateTime.tryParse(val?.toString() ?? '')?.toLocal();
      return dt != null && dt.year == now.year && dt.month == now.month && dt.day == now.day;
    }

    final movementsToday = _logs.where((l) => isToday(l['at'])).length;
    final lateReturnsToday = _logs.where((l) => l['isLateReturn'] == true && isToday(l['at'])).length;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        if (_error != null)
          Container(
            padding: const EdgeInsets.all(10),
            margin: const EdgeInsets.only(bottom: 10),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF1F2),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFFFECDD3)),
            ),
            child: Text(_error!, style: const TextStyle(color: Color(0xFFE11D48), fontSize: 12)),
          ),

        // Web-matching Gate Summary KPIs
        Row(
          children: [
            _gateKpi('Currently Out', '${_currentlyOut.length}', const Color(0xFFD97706), const Color(0xFFFFFBEB)),
            const SizedBox(width: 8),
            _gateKpi('Movements Today', '$movementsToday', const Color(0xFF4F46E5), const Color(0xFFEEF2FF)),
            const SizedBox(width: 8),
            _gateKpi('Late Returns', '$lateReturnsToday', const Color(0xFFE11D48), const Color(0xFFFFF1F2)),
          ],
        ),
        const SizedBox(height: 12),

        // Quick QR Entry / Exit Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.qr_code_2_rounded, size: 18, color: Color(0xFF4F46E5)),
                    SizedBox(width: 6),
                    Text('Quick QR Entry / Exit', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _qrCtrl,
                        onChanged: (_) => setState(() {}),
                        decoration: InputDecoration(
                          labelText: 'Resident QR Code',
                          prefixIcon: const Icon(Icons.qr_code, size: 18),
                          suffixIcon: _qrCtrl.text.isNotEmpty
                              ? IconButton(
                                  icon: const Icon(Icons.clear, size: 18),
                                  onPressed: () => setState(() => _qrCtrl.clear()),
                                )
                              : null,
                          border: const OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton.filledTonal(
                      tooltip: 'Scan QR with Camera',
                      onPressed: _openQrScanner,
                      style: IconButton.styleFrom(minimumSize: const Size(52, 52)),
                      icon: const Icon(Icons.qr_code_scanner),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () {
                          final qr = _qrCtrl.text.trim();
                          if (qr.isEmpty) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('Enter or scan a QR code first.')),
                            );
                            return;
                          }
                          _recordGate(direction: 'exit', qrCode: qr, residentLabel: qr);
                        },
                        icon: const Icon(Icons.logout, size: 17),
                        label: const Text('EXIT'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () {
                          final qr = _qrCtrl.text.trim();
                          if (qr.isEmpty) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('Enter or scan a QR code first.')),
                            );
                            return;
                          }
                          _recordGate(direction: 'entry', qrCode: qr, residentLabel: qr);
                        },
                        icon: const Icon(Icons.login, size: 17),
                        label: const Text('ENTRY'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Search Resident Card
        TextField(
          controller: _searchCtrl,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            labelText: 'Search by name, room, phone, or QR',
            prefixIcon: const Icon(Icons.search, size: 19),
            suffixIcon: _searchCtrl.text.isNotEmpty
                ? IconButton(
                    icon: const Icon(Icons.clear, size: 18),
                    onPressed: () => setState(() => _searchCtrl.clear()),
                  )
                : null,
            border: const OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 8),
        Text(
          query.isEmpty
              ? 'Showing ${_residents.length} active resident(s)'
              : '${filtered.length} match(es) for "$query"',
          style: const TextStyle(fontSize: 11, color: Colors.black54, fontWeight: FontWeight.w500),
        ),
        const SizedBox(height: 8),
        if (filtered.isEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                query.isEmpty ? 'No active residents found.' : 'No resident matches "$query".',
                style: const TextStyle(fontSize: 13, color: Colors.black54),
              ),
            ),
          )
        else
          ...filtered.map((r) {
            final id = (r['_id'] ?? '').toString();
            final name = (r['name'] ?? '').toString();
            final room = r['currentRoomId'] is Map ? r['currentRoomId']['number']?.toString() : null;
            final phone = (r['phone'] ?? '').toString();
            final qr = (r['qrCode'] ?? '').toString();
            final isOut = _currentlyOut.any((l) {
              final lr = l['residentId'];
              final lrid = lr is Map ? lr['_id']?.toString() : lr?.toString();
              return lrid == id;
            });
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                title: Row(
                  children: [
                    Flexible(
                      child: Text(name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14), overflow: TextOverflow.ellipsis),
                    ),
                    const SizedBox(width: 6),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                        color: isOut ? const Color(0xFFFFFBEB) : const Color(0xFFECFDF5),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        isOut ? 'OUT' : 'IN',
                        style: TextStyle(
                          fontSize: 9,
                          fontWeight: FontWeight.w700,
                          color: isOut ? const Color(0xFFD97706) : const Color(0xFF059669),
                        ),
                      ),
                    ),
                  ],
                ),
                subtitle: Text('Room ${room ?? '—'} · $phone${qr.isNotEmpty ? ' · $qr' : ''}', style: const TextStyle(fontSize: 11)),
                trailing: Wrap(
                  spacing: 4,
                  children: [
                    OutlinedButton(
                      onPressed: () => _recordGate(direction: 'exit', residentId: id, residentLabel: name),
                      style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10), minimumSize: const Size(0, 34)),
                      child: const Text('OUT', style: TextStyle(fontSize: 11)),
                    ),
                    FilledButton(
                      onPressed: () => _recordGate(direction: 'entry', residentId: id, residentLabel: name),
                      style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10), minimumSize: const Size(0, 34)),
                      child: const Text('IN', style: TextStyle(fontSize: 11)),
                    ),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _gateKpi(String label, String value, Color fg, Color bg) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: fg.withValues(alpha: 0.25)),
        ),
        child: Column(
          children: [
            Text(value, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: fg)),
            Text(label, textAlign: TextAlign.center, style: const TextStyle(fontSize: 10, color: Colors.black54)),
          ],
        ),
      ),
    );
  }

  Widget _buildLogsTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text('Currently Out (${_currentlyOut.length})',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (_currentlyOut.isEmpty)
          const Text('All residents are currently inside.', style: TextStyle(color: Colors.black54)),
        ..._currentlyOut.map((l) {
          final r = l['residentId'] is Map ? l['residentId'] : null;
          return Card(
            color: Colors.orange.shade50,
            margin: const EdgeInsets.only(bottom: 8),
            child: ListTile(
              leading: const Icon(Icons.warning_amber, color: Colors.orange),
              title: Text((r?['name'] ?? 'Resident').toString()),
              subtitle: Text('Exited ${formatDateTime(l['at'])}'),
            ),
          );
        }),
        const SizedBox(height: 16),
        const Text('Recent Gate Logs', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        ..._logs.take(30).map((l) {
          final r = l['residentId'] is Map ? l['residentId'] : null;
          final dir = (l['direction'] ?? '').toString();
          return Card(
            margin: const EdgeInsets.only(bottom: 6),
            child: ListTile(
              leading: Icon(dir == 'exit' ? Icons.arrow_upward : Icons.arrow_downward,
                  color: dir == 'exit' ? Colors.orange : Colors.green),
              title: Text((r?['name'] ?? 'Resident').toString()),
              subtitle: Text('${dir.toUpperCase()} · ${formatDateTime(l['at'])}'),
              trailing: Text((l['method'] ?? '').toString(), style: const TextStyle(fontSize: 11)),
            ),
          );
        }),
      ],
    );
  }

  Widget _buildVisitorsTab() {
    // Calculate visitor statistics
    final totalVisitors = _visitors.length;
    final visitorsInside = _visitors.where((v) => v['outAt'] == null).length;
    final visitorsOutside = _visitors.where((v) => v['outAt'] != null).length;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Visitor Statistics Cards
        GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          childAspectRatio: 1.2,
          crossAxisSpacing: 8,
          mainAxisSpacing: 8,
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    const Text('Total Visitors', style: TextStyle(fontSize: 11, color: Colors.black54, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 6),
                    Text('$totalVisitors', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: Colors.indigo)),
                  ],
                ),
              ),
            ),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    const Text('Currently Inside', style: TextStyle(fontSize: 11, color: Colors.black54, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 6),
                    Text('$visitorsInside', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: Colors.green)),
                  ],
                ),
              ),
            ),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    const Text('Checked Out', style: TextStyle(fontSize: 11, color: Colors.black54, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 6),
                    Text('$visitorsOutside', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: Colors.orange)),
                  ],
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 20),
        const Text('Visitor Details', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
        const SizedBox(height: 10),
        if (_visitors.isEmpty)
          const Center(child: Padding(padding: EdgeInsets.all(24), child: Text('No visitors logged yet.')))
        else
          ...List.generate(_visitors.length, (i) {
            final v = _visitors[i];
            final r = v['residentId'] is Map ? v['residentId'] : null;
            final checkedOut = v['outAt'] != null;
            final phoneNumber = (v['phoneNumber'] ?? v['phone'] ?? '').toString();
            
            return Card(
              margin: const EdgeInsets.only(bottom: 12),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text((v['name'] ?? '').toString(), 
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                              if (phoneNumber.isNotEmpty)
                                Text(phoneNumber, style: const TextStyle(fontSize: 11, color: Colors.black54)),
                            ],
                          ),
                        ),
                        checkedOut
                            ? const Chip(label: Text('CHECKED OUT', style: TextStyle(fontSize: 10, color: Colors.orange)), backgroundColor: Color(0xFFFEF3C7))
                            : const Chip(label: Text('INSIDE', style: TextStyle(fontSize: 10, color: Colors.green)), backgroundColor: Color(0xFFDCFCE7)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text('Visiting ${r?['name'] ?? '—'} · ${v['purpose'] ?? ''}', 
                      style: const TextStyle(fontSize: 12, color: Colors.black54)),
                    const SizedBox(height: 6),
                    Text('In: ${formatDateTime(v['inAt'])}${checkedOut ? ' · Out: ${formatDateTime(v['outAt'])}' : ''}', 
                      style: const TextStyle(fontSize: 11, color: Colors.black54)),
                    if (!checkedOut) ...[
                      const SizedBox(height: 10),
                      Align(
                        alignment: Alignment.centerRight,
                        child: OutlinedButton(
                          onPressed: () => _checkoutVisitor((v['_id'] ?? '').toString()),
                          child: const Text('Check Out', style: TextStyle(fontSize: 12)),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }
}

class _QrScannerPage extends StatefulWidget {
  const _QrScannerPage();

  @override
  State<_QrScannerPage> createState() => _QrScannerPageState();
}

class _QrScannerPageState extends State<_QrScannerPage> {
  bool _handled = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Scan Resident QR Pass')),
      body: MobileScanner(
        onDetect: (capture) {
          if (_handled) return;
          for (final barcode in capture.barcodes) {
            final value = barcode.rawValue;
            if (value != null && value.trim().isNotEmpty) {
              _handled = true;
              Navigator.of(context).pop(value.trim());
              return;
            }
          }
        },
      ),
    );
  }
}
