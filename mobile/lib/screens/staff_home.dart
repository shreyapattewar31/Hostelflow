import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/models.dart';
import 'room_management.dart';
import 'bed_detail_dialog.dart';
import 'invoice_detail_dialog.dart';
import 'resident_detail_dialog.dart';
import 'leave_detail_dialog.dart';
import 'complaint_detail_dialog.dart';

class StaffHome extends StatefulWidget {
  final SessionData session;
  final VoidCallback onSignOut;

  const StaffHome({super.key, required this.session, required this.onSignOut});

  @override
  State<StaffHome> createState() => _StaffHomeState();
}

class _StaffHomeState extends State<StaffHome> {
  int _tab = 0;
  bool _loading = true;
  String? _error;

  String? _selectedHostelId;
  List<Map<String, dynamic>> _hostels = [];
  Map<String, dynamic>? _dashboard;
  Map<String, dynamic>? _bedMap;
  List<Map<String, dynamic>> _complaints = [];
  List<Map<String, dynamic>> _leaves = [];
  List<Map<String, dynamic>> _residents = [];
  List<Map<String, dynamic>> _invoices = [];
  Map<String, dynamic>? _currentMenu;
  Map<String, dynamic>? _mealSummary;
  DateTime _summaryDate = DateTime.now();
  String _summaryMeal = 'all';

  bool get _isWarden => widget.session.user.role == 'warden';
  bool get _isAccountant => widget.session.user.role == 'accountant';
  bool get _canBill => widget.session.user.role == 'owner' || widget.session.user.role == 'accountant';

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  String get _hq => _selectedHostelId != null && _selectedHostelId!.isNotEmpty
      ? '?hostelId=$_selectedHostelId'
      : '';

  String get _summaryDateStr =>
      '${_summaryDate.year}-${_summaryDate.month.toString().padLeft(2, '0')}-${_summaryDate.day.toString().padLeft(2, '0')}';

  Future<void> _loadMealSummary() async {
    if (_isAccountant) return;
    final params = <String>['date=$_summaryDateStr'];
    if (_selectedHostelId != null && _selectedHostelId!.isNotEmpty) {
      params.add('hostelId=$_selectedHostelId');
    }
    if (_summaryMeal != 'all') {
      params.add('meal=$_summaryMeal');
    }
    try {
      final res = await ApiClient.get('/menu/summary?${params.join('&')}');
      if (mounted) setState(() => _mealSummary = res);
    } catch (_) {}
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final hostelsRes = await ApiClient.get('/hostels');
      final hostels = _asList(hostelsRes['hostels']);

      final dash = await ApiClient.get('/dashboard$_hq');
      final bedMap = await ApiClient.get('/bed-map$_hq');
      final residentsRes = await ApiClient.get('/residents$_hq');

      List<Map<String, dynamic>> complaints = [];
      List<Map<String, dynamic>> leaves = [];
      Map<String, dynamic>? mealSummary;
      Map<String, dynamic>? currentMenu;
      if (!_isAccountant) {
        final summaryParams = <String>['date=$_summaryDateStr'];
        if (_selectedHostelId != null && _selectedHostelId!.isNotEmpty) {
          summaryParams.add('hostelId=$_selectedHostelId');
        }
        if (_summaryMeal != 'all') summaryParams.add('meal=$_summaryMeal');
        final ops = await Future.wait([
          ApiClient.get('/complaints$_hq'),
          ApiClient.get('/leaves$_hq'),
          ApiClient.get('/menu/summary?${summaryParams.join('&')}'),
          ApiClient.get('/menu$_hq'),
        ]);
        complaints = _asList(ops[0]['complaints']);
        leaves = _asList(ops[1]['leaves']);
        mealSummary = ops[2];
        currentMenu = ops[3]['menu'] is Map<String, dynamic> ? ops[3]['menu'] as Map<String, dynamic> : null;
      }

      List<Map<String, dynamic>> invoices = [];
      if (_canBill) {
        final invRes = await ApiClient.get('/invoices$_hq');
        invoices = _asList(invRes['invoices']);
      }

      if (!mounted) return;
      setState(() {
        _hostels = hostels;
        _dashboard = dash;
        _bedMap = bedMap;
        _residents = _asList(residentsRes['residents']);
        _complaints = complaints;
        _leaves = leaves;
        _invoices = invoices;
        _currentMenu = currentMenu;
        _mealSummary = mealSummary;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _updateComplaint(String id, String status) async {
    try {
      await ApiClient.patch('/complaints/$id/status', {
        'status': status,
        'note': 'Updated from mobile staff app',
      });
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _decideLeave(String id, String decision) async {
    try {
      final res = await ApiClient.patch('/leaves/$id/decision', {'status': decision});
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text((res['guardianAlert'] ?? 'Leave $decision').toString())),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _recordPayment(Map<String, dynamic> inv) async {
    final resident = inv['residentId'] is Map ? inv['residentId'] : null;
    final hostelId = inv['hostelId'] is Map
        ? inv['hostelId']['_id']?.toString()
        : inv['hostelId']?.toString();
    final residentId = resident?['_id']?.toString() ?? inv['residentId']?.toString();
    if (hostelId == null || residentId == null) return;

    final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
    final paid = (inv['paidPaise'] as num?) ?? 0;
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
    try {
      final res = await ApiClient.post('/payments', {
        'hostelId': hostelId,
        'residentId': residentId,
        'amountRupees': rupees,
        'mode': mode,
        'reference': 'MOB-${DateTime.now().millisecondsSinceEpoch}',
      });
      if (mounted) {
        final rcp = res['payment'] is Map ? res['payment']['receiptNumber'] : '';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Payment recorded (FIFO). Receipt: $rcp')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Color _bedColor(String status) {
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
        return Colors.grey.shade300;
    }
  }

  Future<void> _openBedDetail(Map<String, dynamic> bedData, Map<String, dynamic> roomData) async {
    try {
      final bed = BedModel.fromJson(bedData);
      final room = RoomModel.fromJson(roomData);
      await showDialog(
        context: context,
        builder: (ctx) => BedDetailDialog(
          bed: bed,
          room: room,
          session: widget.session,
          onRefresh: _loadAll,
        ),
      );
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
    final roleLabel = widget.session.user.role.toUpperCase();
    final tabs = [
      _buildOverview(),
      _buildBedMap(),
      if (!_isAccountant) _buildOperations(),
      if (_canBill) _buildBilling(),
      _buildResidents(),
    ];
    final destinations = [
      const NavigationDestination(icon: Icon(Icons.dashboard_outlined), label: 'Overview'),
      const NavigationDestination(icon: Icon(Icons.bed_outlined), label: 'Beds'),
      if (!_isAccountant) const NavigationDestination(icon: Icon(Icons.checklist), label: 'Ops'),
      if (_canBill) const NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'Billing'),
      const NavigationDestination(icon: Icon(Icons.people_outline), label: 'Residents'),
    ];

    final safeTab = _tab.clamp(0, tabs.length - 1);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.session.user.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
            Text('$roleLabel · ${widget.session.org?.name ?? 'HostelFlow'}',
                style: const TextStyle(fontSize: 11, color: Colors.black54)),
          ],
        ),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: _loadAll),
          IconButton(icon: const Icon(Icons.logout), onPressed: widget.onSignOut),
        ],
      ),
      body: Column(
        children: [
          if (_hostels.length > 1)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: DropdownButtonFormField<String?>(
                initialValue: _selectedHostelId,
                decoration: const InputDecoration(
                  labelText: 'Hostel Filter',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                items: [
                  const DropdownMenuItem<String?>(value: null, child: Text('All Assigned Hostels')),
                  ..._hostels.map((h) => DropdownMenuItem<String?>(
                        value: h['_id']?.toString(),
                        child: Text((h['name'] ?? '').toString()),
                      )),
                ],
                onChanged: (v) {
                  setState(() => _selectedHostelId = v);
                  _loadAll();
                },
              ),
            ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!)))
                    : RefreshIndicator(onRefresh: _loadAll, child: tabs[safeTab]),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: safeTab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: destinations,
      ),
    );
  }

  Widget _buildOverview() {
    final occ = _dashboard?['occupancy'] as Map<String, dynamic>? ?? {};
    final fin = _dashboard?['finance'] as Map<String, dynamic>? ?? {};
    final ops = _dashboard?['operations'] as Map<String, dynamic>? ?? {};

    Widget kpi(String label, String value, Color color) => Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(fontSize: 12, color: Colors.black54)),
                const SizedBox(height: 4),
                Text(value, style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: color)),
              ],
            ),
          ),
        );

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          childAspectRatio: 1.55,
          crossAxisSpacing: 8,
          mainAxisSpacing: 8,
          children: [
            kpi('Occupancy', '${occ['occupancyRate'] ?? 0}%', Colors.indigo),
            kpi('Vacant Beds', '${occ['vacantBeds'] ?? 0} / ${occ['totalBeds'] ?? 0}', Colors.green.shade700),
            kpi('Collected', formatINR(fin['totalCollectedPaise'] as num?), Colors.teal.shade700),
            kpi('Open Dues', formatINR(fin['totalDuesPaise'] as num?), Colors.red.shade700),
            kpi('Open Issues', '${ops['openComplaints'] ?? 0}', Colors.orange.shade800),
            kpi('Pending Leaves', '${ops['pendingLeaves'] ?? 0}', Colors.purple.shade700),
          ],
        ),
      ],
    );
  }

  Widget _buildBedMap() {
    final floors = _asList(_bedMap?['floors']);
    if (floors.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(24),
        children: [
          Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('No rooms configured yet.'),
                if (widget.session.user.role == 'owner') ...[
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => RoomManagementScreen(
                          session: widget.session,
                          selectedHostelId: _selectedHostelId,
                        ),
                      ),
                    ),
                    child: const Text('Create First Room'),
                  ),
                ],
              ],
            ),
          ),
        ],
      );
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Wrap(
                spacing: 8,
                runSpacing: 4,
                children: const [
                  Chip(label: Text('Vacant', style: TextStyle(fontSize: 10)), backgroundColor: Color(0xFFDCFCE7)),
                  Chip(label: Text('Reserved', style: TextStyle(fontSize: 10)), backgroundColor: Color(0xFFFEF3C7)),
                  Chip(label: Text('Occupied', style: TextStyle(fontSize: 10)), backgroundColor: Color(0xFFE0E7FF)),
                  Chip(label: Text('On Notice', style: TextStyle(fontSize: 10)), backgroundColor: Color(0xFFF3E8FF)),
                  Chip(label: Text('Maint.', style: TextStyle(fontSize: 10)), backgroundColor: Color(0xFFE5E7EB)),
                ],
              ),
            ),
            if (widget.session.user.role == 'owner')
              FilledButton.icon(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => RoomManagementScreen(
                      session: widget.session,
                      selectedHostelId: _selectedHostelId,
                    ),
                  ),
                ),
                icon: const Icon(Icons.edit, size: 18),
                label: const Text('Manage', style: TextStyle(fontSize: 12)),
              ),
          ],
        ),
        const SizedBox(height: 12),
        ...floors.map((f) {
          final rooms = _asList(f['rooms']);
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text('Floor ${f['floor']}',
                    style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
              ),
              ...rooms.map((room) {
                final beds = _asList(room['beds']);
                return Card(
                  margin: const EdgeInsets.only(bottom: 8),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Room ${room['number']} · ${formatINR(room['baseRentPaise'] as num?)}/mo',
                            style: const TextStyle(fontWeight: FontWeight.w600)),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: beds.map((b) {
                            final status = (b['status'] ?? 'vacant').toString();
                            final res = b['currentResidentId'] is Map ? b['currentResidentId'] : null;
                            return GestureDetector(
                              onTap: () => _openBedDetail(b, room),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                                decoration: BoxDecoration(
                                  color: _bedColor(status),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text('Bed ${b['label']}',
                                        style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                                    Text(res?['name']?.toString() ?? status.toUpperCase(),
                                        style: const TextStyle(fontSize: 11)),
                                  ],
                                ),
                              ),
                            );
                          }).toList(),
                        ),
                      ],
                    ),
                  ),
                );
              }),
            ],
          );
        }),
      ],
    );
  }

  Widget _buildOperations() {
    final pendingLeaves = _leaves.where((l) => l['status'] == 'pending').toList();
    final approvedLeaves = _leaves.where((l) => l['status'] == 'approved').toList();
    final rejectedLeaves = _leaves.where((l) => l['status'] == 'rejected').toList();
    final allProcessedLeaves = [...approvedLeaves, ...rejectedLeaves].toList();
    final ms = _mealSummary;
    final optOuts = (ms?['optOutCounts'] as Map<String, dynamic>?) ?? {};
    final menuDays = _asList(_currentMenu?['days']);
    final expected = (ms?['expectedCounts'] as Map<String, dynamic>?) ?? {};
    final messResidents = _asList(ms?['residents']);
    final eligible = (ms?['totalEligibleResidents'] as num?)?.toInt() ?? 0;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Weekly Mess Menu (Create / Edit / View for Warden)
        Card(
          margin: const EdgeInsets.only(bottom: 16),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.restaurant_menu, size: 18, color: Colors.indigo),
                    const SizedBox(width: 6),
                    const Expanded(
                      child: Text('Weekly Mess Menu', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                    ),
                    if (_currentMenu?['weekStart'] != null)
                      Text('Week of ${_currentMenu!['weekStart']}',
                          style: const TextStyle(fontSize: 11, color: Colors.indigo, fontWeight: FontWeight.w600)),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    FilledButton.icon(
                      onPressed: () => _showMenuEditorDialog(),
                      icon: const Icon(Icons.add, size: 16),
                      label: const Text('Create Menu', style: TextStyle(fontSize: 12)),
                    ),
                    if (_currentMenu != null) ...[
                      OutlinedButton.icon(
                        onPressed: () => _showMenuEditorDialog(existing: _currentMenu),
                        icon: const Icon(Icons.edit_outlined, size: 16),
                        label: const Text('Edit Menu', style: TextStyle(fontSize: 12)),
                      ),
                      OutlinedButton.icon(
                        onPressed: () => _showMenuEditorDialog(existing: _currentMenu, copyToNextWeek: true),
                        icon: const Icon(Icons.copy_outlined, size: 16),
                        label: const Text('Copy Next Week', style: TextStyle(fontSize: 12)),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 12),
                if (menuDays.isEmpty)
                  const Text('No menu published yet. Tap "Create Menu" above.',
                      style: TextStyle(fontSize: 12, color: Colors.black54))
                else
                  ...menuDays.map((d) {
                    String mv(dynamic v) {
                      final s = (v ?? '').toString().trim();
                      return s.isEmpty ? '—' : s;
                    }
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      decoration: BoxDecoration(
                        border: Border.all(color: Colors.grey.shade300),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            decoration: BoxDecoration(
                              color: Colors.indigo.shade50,
                              borderRadius: const BorderRadius.vertical(top: Radius.circular(9)),
                            ),
                            child: Text(
                              (d['day'] ?? '').toString(),
                              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12, color: Colors.indigo),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.all(10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('Breakfast: ${mv(d['breakfast'])}', style: const TextStyle(fontSize: 12)),
                                Text('Lunch: ${mv(d['lunch'])}', style: const TextStyle(fontSize: 12)),
                                Text('Dinner: ${mv(d['dinner'])}', style: const TextStyle(fontSize: 12)),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  }),
              ],
            ),
          ),
        ),
        if (ms != null) ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Expanded(
                        child: Text('Meal Attendance & Opt-Out',
                            style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                      ),
                      TextButton.icon(
                        onPressed: () async {
                          final picked = await showDatePicker(
                            context: context,
                            initialDate: _summaryDate,
                            firstDate: DateTime.now().subtract(const Duration(days: 30)),
                            lastDate: DateTime.now().add(const Duration(days: 30)),
                          );
                          if (picked != null) {
                            setState(() => _summaryDate = picked);
                            await _loadMealSummary();
                          }
                        },
                        icon: const Icon(Icons.calendar_today, size: 14),
                        label: Text(_summaryDateStr, style: const TextStyle(fontSize: 12)),
                      ),
                    ],
                  ),
                  Text('Eligible mess residents: $eligible',
                      style: const TextStyle(fontSize: 12, color: Colors.black54)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      Chip(
                        label: Text('Breakfast: ${expected['breakfast'] ?? 0} exp · ${optOuts['breakfast'] ?? 0} out',
                            style: const TextStyle(fontSize: 11)),
                        backgroundColor: Colors.amber.shade50,
                        visualDensity: VisualDensity.compact,
                      ),
                      Chip(
                        label: Text('Lunch: ${expected['lunch'] ?? 0} exp · ${optOuts['lunch'] ?? 0} out',
                            style: const TextStyle(fontSize: 11)),
                        backgroundColor: Colors.lightBlue.shade50,
                        visualDensity: VisualDensity.compact,
                      ),
                      Chip(
                        label: Text('Dinner: ${expected['dinner'] ?? 0} exp · ${optOuts['dinner'] ?? 0} out',
                            style: const TextStyle(fontSize: 11)),
                        backgroundColor: Colors.purple.shade50,
                        visualDensity: VisualDensity.compact,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    children: ['all', 'breakfast', 'lunch', 'dinner'].map((m) {
                      return ChoiceChip(
                        label: Text(m.toUpperCase(), style: const TextStyle(fontSize: 10)),
                        selected: _summaryMeal == m,
                        onSelected: (_) {
                          setState(() => _summaryMeal = m);
                          _loadMealSummary();
                        },
                        visualDensity: VisualDensity.compact,
                      );
                    }).toList(),
                  ),
                  const Divider(height: 16),
                  if (messResidents.isEmpty)
                    const Text('No mess-enrolled residents found.',
                        style: TextStyle(fontSize: 12, color: Colors.black54))
                  else
                    ...messResidents.map((r) {
                      final statusText = _summaryMeal == 'all'
                          ? 'B:${r['breakfast'] == 'opted_out' ? 'Out' : 'Exp'} · L:${r['lunch'] == 'opted_out' ? 'Out' : 'Exp'} · D:${r['dinner'] == 'opted_out' ? 'Out' : 'Exp'}'
                          : (r[_summaryMeal] == 'opted_out' ? 'OPTED OUT' : 'EXPECTED');
                      final anyOut = _summaryMeal == 'all'
                          ? (r['breakfast'] == 'opted_out' || r['lunch'] == 'opted_out' || r['dinner'] == 'opted_out')
                          : r[_summaryMeal] == 'opted_out';
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text((r['name'] ?? '').toString(),
                                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                  Text('Room ${r['roomNumber'] ?? '—'} / Bed ${r['bedLabel'] ?? '—'}',
                                      style: const TextStyle(fontSize: 11, color: Colors.black54)),
                                ],
                              ),
                            ),
                            Text(
                              statusText,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.bold,
                                color: anyOut ? Colors.red.shade700 : Colors.green.shade700,
                              ),
                            ),
                          ],
                        ),
                      );
                    }),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],
        Text('Pending Leaves (${pendingLeaves.length})',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        if (pendingLeaves.isEmpty)
          const Text('No pending leave requests.', style: TextStyle(color: Colors.black54)),
        ...pendingLeaves.map((l) {
          final r = l['residentId'] is Map ? l['residentId'] : null;
          final id = (l['_id'] ?? '').toString();
          return Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: GestureDetector(
                onTap: () async {
                  try {
                    final detail = await ApiClientRoomBedHelpers.getLeaveDetail(id);
                    if (mounted) {
                      await showDialog(
                        context: context,
                        builder: (ctx) => LeaveDetailDialog(
                          leave: detail,
                          session: widget.session,
                          onRefresh: _loadAll,
                        ),
                      );
                    }
                  } catch (e) {
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                    }
                  }
                },
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${r?['name'] ?? 'Resident'} · ${formatDate(l['from'])} → ${formatDate(l['to'])}',
                        style: const TextStyle(fontWeight: FontWeight.bold)),
                    Text('${l['reason'] ?? ''} (${l['destination'] ?? '—'})',
                        style: const TextStyle(fontSize: 13)),
                    const SizedBox(height: 8),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        OutlinedButton(
                          onPressed: () => _decideLeave(id, 'rejected'),
                          child: const Text('Reject'),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: () => _decideLeave(id, 'approved'),
                          child: const Text('Approve'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
        if (allProcessedLeaves.isNotEmpty) ...[
          const SizedBox(height: 20),
          Text('Leave History (${allProcessedLeaves.length})',
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          ...allProcessedLeaves.map((l) {
            final r = l['residentId'] is Map ? l['residentId'] : null;
            final id = (l['_id'] ?? '').toString();
            final status = (l['status'] ?? 'pending').toString();
            final isApproved = status == 'approved';
            final statusColor = isApproved ? Colors.green.shade100 : Colors.red.shade100;
            final statusTextColor = isApproved ? Colors.green.shade700 : Colors.red.shade700;

            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: Container(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: isApproved ? Colors.green.shade200 : Colors.red.shade200,
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: GestureDetector(
                    onTap: () async {
                      try {
                        final detail = await ApiClientRoomBedHelpers.getLeaveDetail(id);
                        if (mounted) {
                          await showDialog(
                            context: context,
                            builder: (ctx) => LeaveDetailDialog(
                              leave: detail,
                              session: widget.session,
                              onRefresh: _loadAll,
                            ),
                          );
                        }
                      } catch (e) {
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                        }
                      }
                    },
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text('${r?['name'] ?? 'Resident'} · ${formatDate(l['from'])} → ${formatDate(l['to'])}',
                                  style: const TextStyle(fontWeight: FontWeight.bold)),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: statusColor,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Text(
                                status.toUpperCase(),
                                style: TextStyle(
                                  fontSize: 10,
                                  fontWeight: FontWeight.bold,
                                  color: statusTextColor,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text('${l['reason'] ?? ''} (${l['destination'] ?? '—'})',
                            style: const TextStyle(fontSize: 12, color: Colors.black54)),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
        ],
        const SizedBox(height: 16),
        Text('Complaints (${_complaints.length})',
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
        const SizedBox(height: 8),
        ..._complaints.map((c) {
          final r = c['residentId'] is Map ? c['residentId'] : null;
          final id = (c['_id'] ?? '').toString();
          final status = (c['status'] ?? 'open').toString();
          return Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: GestureDetector(
                onTap: () async {
                  try {
                    final detail = await ApiClientRoomBedHelpers.getComplaintDetail(id);
                    if (mounted) {
                      await showDialog(
                        context: context,
                        builder: (ctx) => ComplaintDetailDialog(
                          complaint: detail,
                          session: widget.session,
                          onRefresh: _loadAll,
                        ),
                      );
                    }
                  } catch (e) {
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                    }
                  }
                },
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text((c['title'] ?? '').toString(),
                              style: const TextStyle(fontWeight: FontWeight.bold)),
                        ),
                        if (c['isOverdue'] == true)
                          Text('OVERDUE',
                              style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.red.shade700)),
                      ],
                    ),
                    Text('${r?['name'] ?? '—'} · Room ${c['roomNumber'] ?? '—'} · ${status.toUpperCase()}',
                        style: const TextStyle(fontSize: 12, color: Colors.black54)),
                    const SizedBox(height: 8),
                    if (status != 'resolved' && status != 'closed')
                      Wrap(
                        spacing: 8,
                        children: [
                          if (status == 'open')
                            OutlinedButton(
                              onPressed: () => _updateComplaint(id, 'in_progress'),
                              child: const Text('Start'),
                            ),
                          FilledButton(
                            onPressed: () => _updateComplaint(id, 'resolved'),
                            child: const Text('Resolve'),
                          ),
                        ],
                      ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }

  Widget _buildBilling() {
    if (_invoices.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(24),
        children: const [Center(child: Text('No invoices found.'))],
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: _invoices.length,
      itemBuilder: (_, i) {
        final inv = _invoices[i];
        final r = inv['residentId'] is Map ? inv['residentId'] : null;
        final total = ((inv['totalPaise'] as num?) ?? 0) + ((inv['lateFeePaise'] as num?) ?? 0);
        final paid = (inv['paidPaise'] as num?) ?? 0;
        final due = (total - paid).clamp(0, total);
        final status = (inv['status'] ?? 'unpaid').toString();
        return Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            onTap: () async {
              try {
                final detail = await ApiClientRoomBedHelpers.getInvoiceDetail(inv['_id']?.toString() ?? '');
                if (mounted) {
                  await showDialog(
                    context: context,
                    builder: (ctx) => InvoiceDetailDialog(
                      invoice: detail,
                      session: widget.session,
                      onRefresh: _loadAll,
                    ),
                  );
                }
              } catch (e) {
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                }
              }
            },
            title: Text('${r?['name'] ?? 'Resident'} · ${inv['invoiceNumber']}',
                style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
            subtitle: Text('${inv['period']} · Paid ${formatINR(paid)} / ${formatINR(total)}'),
            trailing: status == 'paid' || status == 'reversed'
                ? Chip(label: Text(status.toUpperCase(), style: const TextStyle(fontSize: 10)))
                : FilledButton(
                    onPressed: () => _recordPayment(inv),
                    child: Text('Pay ${formatINR(due)}', style: const TextStyle(fontSize: 12)),
                  ),
          ),
        );
      },
    );
  }

  String _csvEscape(dynamic v) => '"${(v ?? '').toString().replaceAll('"', '""')}"';

  Future<void> _exportOccupancyCsv() async {
    try {
      final res = await ApiClient.get('/residents$_hq');
      final all = _asList(res['residents']);
      final operational = all.where((r) {
        final s = (r['status'] ?? '').toString();
        return s == 'active' || s == 'on_notice';
      }).toList();

      const headers = [
        'Name',
        'Phone',
        'Status',
        'Hostel Name',
        'Floor',
        'Room Number',
        'Bed Number',
        'Joining Date',
      ];
      final rows = operational.map((r) {
        final hostel = r['hostelId'] is Map ? r['hostelId'] : null;
        final room = r['currentRoomId'] is Map ? r['currentRoomId'] : null;
        final bed = r['currentBedId'] is Map ? r['currentBedId'] : null;
        return [
          r['name'] ?? '',
          r['phone'] ?? '',
          r['status'] ?? '',
          hostel?['name'] ?? '—',
          room?['floor'] != null ? room!['floor'] : '—',
          room?['number'] ?? '—',
          bed?['label'] ?? '—',
          formatDate(r['joinedAt']),
        ].map(_csvEscape).join(',');
      });

      final csv = [headers.map(_csvEscape).join(','), ...rows].join('\n');
      if (!mounted) return;

      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Resident Occupancy CSV'),
          content: SizedBox(
            width: double.maxFinite,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${operational.length} active / on-notice resident(s). Financial details excluded.',
                  style: const TextStyle(fontSize: 12, color: Colors.black54),
                ),
                const SizedBox(height: 10),
                Flexible(
                  child: SingleChildScrollView(
                    child: SelectableText(
                      csv,
                      style: const TextStyle(fontFamily: 'monospace', fontSize: 11),
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
            FilledButton.icon(
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: csv));
                if (ctx.mounted) Navigator.pop(ctx);
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Occupancy CSV copied to clipboard.')),
                  );
                }
              },
              icon: const Icon(Icons.copy, size: 16),
              label: const Text('Copy CSV'),
            ),
          ],
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Widget _buildResidents() {
    final visibleResidents = _isWarden
        ? _residents.where((r) => r['status'] == 'active' || r['status'] == 'on_notice').toList()
        : _residents;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_isWarden)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed: _exportOccupancyCsv,
                icon: const Icon(Icons.download, size: 16),
                label: const Text('Export Occupancy CSV'),
              ),
            ),
          ),
        if (visibleResidents.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: Text('No active or on-notice residents found.')),
          )
        else
          ...visibleResidents.map((r) {
            final room = r['currentRoomId'] is Map ? r['currentRoomId']['number']?.toString() : '—';
            final floor = r['currentRoomId'] is Map ? r['currentRoomId']['floor']?.toString() : null;
            final bed = r['currentBedId'] is Map ? r['currentBedId']['label']?.toString() : '—';
            final hostel = r['hostelId'] is Map ? r['hostelId']['name']?.toString() : null;
            final status = (r['status'] ?? '').toString();
            final dues = (r['openDuesPaise'] as num?) ?? 0;
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                onTap: () async {
                  try {
                    final detail = await ApiClientRoomBedHelpers.getResidentDetail(r['_id']?.toString() ?? '');
                    if (mounted) {
                      await showDialog(
                        context: context,
                        builder: (ctx) => ResidentDetailDialog(
                          resident: detail,
                          session: widget.session,
                          onRefresh: _loadAll,
                        ),
                      );
                    }
                  } catch (e) {
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Error: $e')));
                    }
                  }
                },
                title: Row(
                  children: [
                    Flexible(
                      child: Text((r['name'] ?? '').toString(),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                          overflow: TextOverflow.ellipsis),
                    ),
                    if (r['isMinor'] == true) ...[
                      const SizedBox(width: 6),
                      const Chip(label: Text('Minor', style: TextStyle(fontSize: 9)), visualDensity: VisualDensity.compact),
                    ],
                  ],
                ),
                subtitle: Text(
                  _isWarden
                      ? '${hostel ?? 'Hostel'} · ${floor != null ? 'Floor $floor · ' : ''}Room $room · Bed $bed\n${r['phone'] ?? ''} · Joined ${formatDate(r['joinedAt'])}'
                      : 'Room $room · Bed $bed · ${r['phone'] ?? ''}',
                ),
                isThreeLine: _isWarden,
                trailing: _isWarden
                    ? Chip(
                        label: Text(status.replaceAll('_', ' ').toUpperCase(), style: const TextStyle(fontSize: 10)),
                        visualDensity: VisualDensity.compact,
                      )
                    : Text(
                        formatINR(dues),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: dues > 0 ? Colors.red.shade700 : Colors.green.shade700,
                        ),
                      ),
              ),
            );
          }),
      ],
    );
  }

  String _formatDateYmd(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  Future<void> _showMenuEditorDialog({Map<String, dynamic>? existing, bool copyToNextWeek = false}) async {
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    final existingDays = _asList(existing?['days']);
    final baseDate = existing?['weekStart'] != null
        ? (DateTime.tryParse(existing!['weekStart'].toString()) ?? DateTime.now())
        : DateTime.now().subtract(Duration(days: DateTime.now().weekday - 1));
    final initialDate = copyToNextWeek ? baseDate.add(const Duration(days: 7)) : baseDate;
    String weekStart = _formatDateYmd(initialDate);

    String? hostelId = (_selectedHostelId != null && _selectedHostelId!.isNotEmpty)
        ? _selectedHostelId
        : (_hostels.isNotEmpty ? _hostels.first['_id']?.toString() : null);

    final bCtrls = <TextEditingController>[];
    final lCtrls = <TextEditingController>[];
    final dCtrls = <TextEditingController>[];
    for (int i = 0; i < 7; i++) {
      final match = existingDays.firstWhere(
        (d) => d['day']?.toString().toLowerCase() == dayNames[i].toLowerCase(),
        orElse: () => <String, dynamic>{},
      );
      bCtrls.add(TextEditingController(text: (match['breakfast'] ?? '').toString()));
      lCtrls.add(TextEditingController(text: (match['lunch'] ?? '').toString()));
      dCtrls.add(TextEditingController(text: (match['dinner'] ?? '').toString()));
    }

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text(copyToNextWeek
              ? 'Copy Menu to Next Week'
              : existing != null
                  ? 'Edit Weekly Menu'
                  : 'Create Weekly Menu'),
          content: SizedBox(
            width: double.maxFinite,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (_hostels.length > 1) ...[
                    DropdownButtonFormField<String>(
                      initialValue: hostelId,
                      decoration: const InputDecoration(labelText: 'Hostel *', border: OutlineInputBorder()),
                      items: _hostels
                          .map((h) => DropdownMenuItem(value: h['_id'].toString(), child: Text((h['name'] ?? '').toString())))
                          .toList(),
                      onChanged: (v) => setS(() => hostelId = v),
                    ),
                    const SizedBox(height: 10),
                  ],
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Week Start Date (YYYY-MM-DD)', style: TextStyle(fontSize: 12)),
                    subtitle: Text(weekStart, style: const TextStyle(fontWeight: FontWeight.bold)),
                    trailing: const Icon(Icons.calendar_today_outlined, size: 18),
                    onTap: () async {
                      final picked = await showDatePicker(
                        context: ctx,
                        initialDate: DateTime.tryParse(weekStart) ?? DateTime.now(),
                        firstDate: DateTime.now().subtract(const Duration(days: 60)),
                        lastDate: DateTime.now().add(const Duration(days: 120)),
                      );
                      if (picked != null) setS(() => weekStart = _formatDateYmd(picked));
                    },
                  ),
                  const Divider(),
                  ...List.generate(7, (i) {
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(dayNames[i], style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 12, color: Colors.indigo)),
                          const SizedBox(height: 4),
                          TextField(controller: bCtrls[i], decoration: const InputDecoration(labelText: 'Breakfast', isDense: true, border: OutlineInputBorder())),
                          const SizedBox(height: 4),
                          TextField(controller: lCtrls[i], decoration: const InputDecoration(labelText: 'Lunch', isDense: true, border: OutlineInputBorder())),
                          const SizedBox(height: 4),
                          TextField(controller: dCtrls[i], decoration: const InputDecoration(labelText: 'Dinner', isDense: true, border: OutlineInputBorder())),
                        ],
                      ),
                    );
                  }),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save Menu')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    if (hostelId == null || hostelId!.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please select a hostel first.')));
      }
      return;
    }
    try {
      await ApiClient.post('/menu', {
        'hostelId': hostelId,
        'weekStart': weekStart,
        'days': List.generate(
          7,
          (i) => {
            'day': dayNames[i],
            'breakfast': bCtrls[i].text.trim(),
            'lunch': lCtrls[i].text.trim(),
            'dinner': dCtrls[i].text.trim(),
          },
        ),
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Weekly menu saved!'), backgroundColor: Colors.green),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }
}
