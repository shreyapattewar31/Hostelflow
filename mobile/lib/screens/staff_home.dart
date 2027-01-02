import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'dart:typed_data';
import 'dart:convert';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../core/api_client.dart';
import '../core/models.dart';
import 'room_management.dart';
import 'bed_detail_dialog.dart';
import 'invoice_detail_dialog.dart';
import 'resident_detail_dialog.dart';
import 'leave_detail_dialog.dart';
import 'complaint_detail_dialog.dart';
import 'residents_and_leads.dart';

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
  List<Map<String, dynamic>> _notices = [];
  List<Map<String, dynamic>> _gateLogs = [];
  Map<String, dynamic>? _currentMenu;
  Map<String, dynamic>? _mealSummary;
  DateTime _summaryDate = DateTime.now();
  String _summaryMeal = 'all';
  int _communityTab = 0; // 0=Notices, 1=Menu
  bool _expandComplaintsHistory = false;
  bool _expandLeaveHistory = false;

  bool get _isWarden => widget.session.user.role == 'warden';
  bool get _isAccountant => widget.session.user.role == 'accountant';
  bool get _canBill =>
      widget.session.user.role == 'owner' ||
      widget.session.user.role == 'accountant';

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  bool _expandMealAttendance = false;
  bool _expandMealOptOut = false;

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

  Future<void> _manageMealOptOut(Map<String, dynamic> resident) async {
    final residentId = resident['_id']?.toString();
    final name = resident['name']?.toString() ?? 'Unknown';
    if (residentId == null || _selectedHostelId == null || _selectedHostelId!.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please select a hostel first')),
      );
      return;
    }

    DateTime selectedDate = _summaryDate;
    List<String> selectedMeals = [];

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text('Meal Opt-Out · $name'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Select Date',
                  style: Theme.of(context).textTheme.labelMedium,
                ),
                const SizedBox(height: 8),
                InkWell(
                  onTap: () async {
                    final pickedDate = await showDatePicker(
                      context: ctx,
                      initialDate: selectedDate,
                      firstDate: DateTime.now(),
                      lastDate: DateTime.now().add(const Duration(days: 90)),
                    );
                    if (pickedDate != null) {
                      setLocal(() => selectedDate = pickedDate);
                    }
                  },
                  child: Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      border: Border.all(color: Colors.grey.shade300),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          '${selectedDate.day}/${selectedDate.month}/${selectedDate.year}',
                          style: const TextStyle(fontSize: 14),
                        ),
                        const Icon(Icons.calendar_today, size: 18),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  'Select Meals to Opt-Out',
                  style: Theme.of(context).textTheme.labelMedium,
                ),
                const SizedBox(height: 8),
                CheckboxListTile(
                  title: const Text('Breakfast'),
                  value: selectedMeals.contains('breakfast'),
                  onChanged: (v) {
                    setLocal(() {
                      if (v == true) {
                        selectedMeals.add('breakfast');
                      } else {
                        selectedMeals.remove('breakfast');
                      }
                    });
                  },
                  dense: true,
                ),
                CheckboxListTile(
                  title: const Text('Lunch'),
                  value: selectedMeals.contains('lunch'),
                  onChanged: (v) {
                    setLocal(() {
                      if (v == true) {
                        selectedMeals.add('lunch');
                      } else {
                        selectedMeals.remove('lunch');
                      }
                    });
                  },
                  dense: true,
                ),
                CheckboxListTile(
                  title: const Text('Dinner'),
                  value: selectedMeals.contains('dinner'),
                  onChanged: (v) {
                    setLocal(() {
                      if (v == true) {
                        selectedMeals.add('dinner');
                      } else {
                        selectedMeals.remove('dinner');
                      }
                    });
                  },
                  dense: true,
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (ok != true || selectedMeals.isEmpty) return;

    try {
      final dateStr = '${selectedDate.year}-${selectedDate.month.toString().padLeft(2, '0')}-${selectedDate.day.toString().padLeft(2, '0')}';
      
      for (final meal in selectedMeals) {
        // Note: In production, this would require a warden-scoped endpoint
        // For now, wardens can view the summary via /menu/summary endpoint
        // Residents manage their own opt-outs through /menu/opt-out POST
        // This is a placeholder for future implementation
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Residents can opt-out through resident portal. Viewing summary in dashboard.'),
          ),
        );
      }
      await _loadMealSummary();
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Error: ${e.toString()}')),
      );
    }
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
      List<Map<String, dynamic>> gateLogs = [];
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
          if (_isWarden) ApiClient.get('/gate-logs$_hq'),
        ]);
        complaints = _asList(ops[0]['complaints']);
        leaves = _asList(ops[1]['leaves']);
        mealSummary = ops[2];
        currentMenu = ops[3]['menu'] is Map<String, dynamic>
            ? ops[3]['menu'] as Map<String, dynamic>
            : null;
        if (_isWarden && ops.length > 4) {
          gateLogs = _asList(ops[4]['logs']);
        }
      }

      List<Map<String, dynamic>> invoices = [];
      if (_canBill) {
        final invRes = await ApiClient.get('/invoices$_hq');
        invoices = _asList(invRes['invoices']);
      }

      List<Map<String, dynamic>> notices = [];
      if (!_isAccountant) {
        final noticesRes = await ApiClient.get('/notices$_hq');
        notices = _asList(noticesRes['notices']);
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
        _notices = notices;
        _gateLogs = gateLogs;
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
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _decideLeave(String id, String decision) async {
    try {
      final res = await ApiClient.patch('/leaves/$id/decision', {
        'status': decision,
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              (res['guardianAlert'] ?? 'Leave $decision').toString(),
            ),
          ),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _recordPayment(Map<String, dynamic> inv) async {
    final resident = inv['residentId'] is Map ? inv['residentId'] : null;
    final hostelId = inv['hostelId'] is Map
        ? inv['hostelId']['_id']?.toString()
        : inv['hostelId']?.toString();
    final residentId =
        resident?['_id']?.toString() ?? inv['residentId']?.toString();
    if (hostelId == null || residentId == null) return;

    final total =
        ((inv['totalPaise'] as num?) ?? 0) +
        ((inv['lateFeePaise'] as num?) ?? 0);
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
                decoration: const InputDecoration(
                  labelText: 'Amount (INR)',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: mode,
                decoration: const InputDecoration(
                  labelText: 'Mode',
                  border: OutlineInputBorder(),
                ),
                items: const ['cash', 'upi', 'bank_transfer']
                    .map(
                      (m) => DropdownMenuItem(
                        value: m,
                        child: Text(m.toUpperCase()),
                      ),
                    )
                    .toList(),
                onChanged: (v) => setLocal(() => mode = v ?? 'cash'),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Record'),
            ),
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
        final rcp = res['payment'] is Map
            ? res['payment']['receiptNumber']
            : '';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Payment recorded (FIFO). Receipt: $rcp')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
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

  Future<void> _openBedDetail(
    Map<String, dynamic> bedData,
    Map<String, dynamic> roomData,
  ) async {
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
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error: $e')));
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
      ResidentsAndLeads(
        session: widget.session,
        selectedHostelId: _selectedHostelId,
        onRefresh: _loadAll,
      ),
      if (!_isAccountant) _buildNotices(),
    ];
    final destinations = [
      const NavigationDestination(
        icon: Icon(Icons.dashboard_outlined),
        label: 'Overview',
      ),
      const NavigationDestination(
        icon: Icon(Icons.bed_outlined),
        label: 'Beds',
      ),
      if (!_isAccountant)
        const NavigationDestination(icon: Icon(Icons.checklist), label: 'Ops & Gate'),
      if (_canBill)
        const NavigationDestination(
          icon: Icon(Icons.receipt_long_outlined),
          label: 'Billing',
        ),
      const NavigationDestination(
        icon: Icon(Icons.people_outline),
        label: 'Residents',
      ),
      if (!_isAccountant)
        const NavigationDestination(
          icon: Icon(Icons.campaign_outlined),
          label: 'Notice & Menu',
        ),
    ];

    final safeTab = _tab.clamp(0, tabs.length - 1);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.session.user.name,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
            Text(
              '$roleLabel · ${widget.session.org?.name ?? 'HostelFlow'}',
              style: const TextStyle(fontSize: 11, color: Colors.black54),
            ),
          ],
        ),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: _loadAll),
          IconButton(
            icon: const Icon(Icons.logout),
            onPressed: widget.onSignOut,
          ),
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
                  const DropdownMenuItem<String?>(
                    value: null,
                    child: Text('All Assigned Hostels'),
                  ),
                  ..._hostels.map(
                    (h) => DropdownMenuItem<String?>(
                      value: h['_id']?.toString(),
                      child: Text((h['name'] ?? '').toString()),
                    ),
                  ),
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
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(_error!),
                    ),
                  )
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
    final ops = _dashboard?['operations'] as Map<String, dynamic>? ?? {};

    Widget kpi(String label, String value, Color color) => Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: const TextStyle(fontSize: 12, color: Colors.black54),
            ),
            const SizedBox(height: 4),
            Text(
              value,
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.bold,
                color: color,
              ),
            ),
          ],
        ),
      ),
    );

    // Warden-specific KPIs (occupancy, bed allotment, bed vacancy, maintenance, complaints, leaves)
    if (_isWarden) {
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
              kpi(
                'Occupied Beds',
                '${occ['occupiedBeds'] ?? 0}',
                Colors.blue.shade700,
              ),
              kpi(
                'Vacant Beds',
                '${occ['vacantBeds'] ?? 0}',
                Colors.green.shade700,
              ),
              kpi(
                'Under Maintenance',
                '${occ['maintenanceBeds'] ?? 0}',
                Colors.orange.shade800,
              ),
              kpi(
                'Open Complaints',
                '${ops['openComplaints'] ?? 0}',
                Colors.red.shade700,
              ),
              kpi(
                'Pending Leaves',
                '${ops['pendingLeaves'] ?? 0}',
                Colors.purple.shade700,
              ),
            ],
          ),
          const SizedBox(height: 20),
          _buildRecentGateMovements(),
        ],
      );
    }

    // Accountant KPIs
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
            kpi(
              'Vacant Beds',
              '${occ['vacantBeds'] ?? 0} / ${occ['totalBeds'] ?? 0}',
              Colors.green.shade700,
            ),
            kpi('Collected', '₹0', Colors.teal.shade700),
            kpi('Open Dues', '₹0', Colors.red.shade700),
            kpi(
              'Open Issues',
              '${ops['openComplaints'] ?? 0}',
              Colors.orange.shade800,
            ),
            kpi(
              'Pending Leaves',
              '${ops['pendingLeaves'] ?? 0}',
              Colors.purple.shade700,
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildBedMap() {
    final floors = _asList(_bedMap?['floors']);

    // Calculate KPI statistics
    int vacantCount = 0,
        reservedCount = 0,
        occupiedCount = 0,
        onNoticeCount = 0,
        maintenanceCount = 0;
    for (final floor in floors) {
      for (final room in _asList(floor['rooms'])) {
        for (final bed in _asList(room['beds'])) {
          final status = (bed['status'] ?? 'vacant').toString();
          switch (status) {
            case 'vacant':
              vacantCount++;
              break;
            case 'reserved':
              reservedCount++;
              break;
            case 'occupied':
              occupiedCount++;
              break;
            case 'on_notice':
              onNoticeCount++;
              break;
            case 'maintenance':
              maintenanceCount++;
              break;
          }
        }
      }
    }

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
        // KPI Badges
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Bed Status',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    Chip(
                      label: Text(
                        'Vacant: $vacantCount',
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      backgroundColor: const Color(0xFF10b981).withAlpha(60),
                      labelStyle: const TextStyle(color: Color(0xFF10b981)),
                    ),
                    Chip(
                      label: Text(
                        'Reserved: $reservedCount',
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      backgroundColor: const Color(0xFFf59e0b).withAlpha(60),
                      labelStyle: const TextStyle(color: Color(0xFFf59e0b)),
                    ),
                    Chip(
                      label: Text(
                        'Occupied: $occupiedCount',
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      backgroundColor: const Color(0xFF3b82f6).withAlpha(60),
                      labelStyle: const TextStyle(color: Color(0xFF3b82f6)),
                    ),
                    Chip(
                      label: Text(
                        'On Notice: $onNoticeCount',
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      backgroundColor: const Color(0xFFa855f7).withAlpha(60),
                      labelStyle: const TextStyle(color: Color(0xFFa855f7)),
                    ),
                    Chip(
                      label: Text(
                        'Maintenance: $maintenanceCount',
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      backgroundColor: const Color(0xFF6b7280).withAlpha(60),
                      labelStyle: const TextStyle(color: Color(0xFF6b7280)),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        Row(
          children: [
            Expanded(
              child: Wrap(
                spacing: 8,
                runSpacing: 4,
                children: const [
                  Chip(
                    label: Text('Vacant', style: TextStyle(fontSize: 10)),
                    backgroundColor: Color(0xFFDCFCE7),
                  ),
                  Chip(
                    label: Text('Reserved', style: TextStyle(fontSize: 10)),
                    backgroundColor: Color(0xFFFEF3C7),
                  ),
                  Chip(
                    label: Text('Occupied', style: TextStyle(fontSize: 10)),
                    backgroundColor: Color(0xFFE0E7FF),
                  ),
                  Chip(
                    label: Text('On Notice', style: TextStyle(fontSize: 10)),
                    backgroundColor: Color(0xFFF3E8FF),
                  ),
                  Chip(
                    label: Text('Maint.', style: TextStyle(fontSize: 10)),
                    backgroundColor: Color(0xFFE5E7EB),
                  ),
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
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Add Rooms', style: TextStyle(fontSize: 12)),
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
                child: Text(
                  'Floor ${f['floor']}',
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 15,
                  ),
                ),
              ),
              ...rooms.map((room) {
                final beds = _asList(room['beds']);
                final sharing = beds.length;
                return Card(
                  margin: const EdgeInsets.only(bottom: 8),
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
                                  Text(
                                    'Room ${room['number']}',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 13,
                                    ),
                                  ),
                                  Text(
                                    '${sharing} Bed${sharing > 1 ? 's' : ''} · ${formatINR(room['baseRentPaise'] as num?)}/mo',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Colors.black54,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            if (widget.session.user.role == 'owner')
                              PopupMenuButton<String>(
                                itemBuilder: (ctx) => [
                                  const PopupMenuItem(
                                    value: 'edit',
                                    child: Text('Edit'),
                                  ),
                                  const PopupMenuItem(
                                    value: 'delete',
                                    child: Text('Delete'),
                                  ),
                                ],
                                onSelected: (action) {
                                  if (action == 'edit') {
                                    // Navigate to edit room screen
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text(
                                          'Edit room not yet implemented',
                                        ),
                                      ),
                                    );
                                  } else if (action == 'delete') {
                                    _showDeleteRoomDialog(room);
                                  }
                                },
                              ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: beds.map((b) {
                            final status = (b['status'] ?? 'vacant').toString();
                            final res = b['currentResidentId'] is Map
                                ? b['currentResidentId']
                                : null;

                            return GestureDetector(
                              onLongPress: _isWarden
                                  ? () => _showBedActionMenu(b, room)
                                  : null,
                              onTap: () => _openBedDetail(b, room),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 8,
                                ),
                                decoration: BoxDecoration(
                                  color: _bedColor(status),
                                  borderRadius: BorderRadius.circular(8),
                                  border: _isWarden
                                      ? Border.all(color: Colors.grey.shade400)
                                      : null,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Bed ${b['label']}',
                                      style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 12,
                                      ),
                                    ),
                                    Text(
                                      res?['name']?.toString() ??
                                          status.toUpperCase(),
                                      style: const TextStyle(fontSize: 11),
                                    ),
                                    if (_isWarden)
                                      const Text(
                                        '(long press)',
                                        style: TextStyle(
                                          fontSize: 8,
                                          color: Colors.grey,
                                        ),
                                      ),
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

  Widget _buildRecentGateMovements() {
    final recentLogs = _gateLogs.take(10).toList();

    if (recentLogs.isEmpty) {
      return Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Recent Gate Movements',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                  ),
                  GestureDetector(
                    onTap: () =>
                        setState(() => _tab = 2), // Navigate to Ops tab
                    child: const Text(
                      'Open Ops & Gate →',
                      style: TextStyle(
                        fontSize: 12,
                        color: Colors.indigo,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              const Text(
                'No recent gate movements',
                style: TextStyle(fontSize: 12, color: Colors.black54),
              ),
            ],
          ),
        ),
      );
    }

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Recent Gate Movements',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                ),
                GestureDetector(
                  onTap: () => setState(() => _tab = 2), // Navigate to Ops tab
                  child: const Text(
                    'Open Ops & Gate →',
                    style: TextStyle(
                      fontSize: 12,
                      color: Colors.indigo,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            ...recentLogs.map((log) {
              final resident = log['residentId'] is Map
                  ? log['residentId']
                  : null;
              final residentName =
                  resident?['name']?.toString() ?? 'Unknown Resident';
              final direction = (log['direction'] ?? 'entry')
                  .toString()
                  .toLowerCase();
              final atTime = log['at'] != null
                  ? DateTime.tryParse(log['at'].toString())?.toLocal()
                  : null;
              final dateStr = atTime != null
                  ? '${atTime.day.toString().padLeft(2, '0')}/${atTime.month.toString().padLeft(2, '0')}/${atTime.year}'
                  : 'Unknown date';
              final timeStr = atTime != null
                  ? '${atTime.hour.toString().padLeft(2, '0')}:${atTime.minute.toString().padLeft(2, '0')}'
                  : 'Unknown time';

              final isEntry = direction == 'entry';
              final statusColor = isEntry
                  ? const Color(0xFF10b981)
                  : const Color(0xFFf59e0b);
              final statusLabel = isEntry ? 'ENTRY' : 'EXIT';

              return Container(
                padding: const EdgeInsets.symmetric(
                  vertical: 10,
                  horizontal: 10,
                ),
                margin: const EdgeInsets.only(bottom: 8),
                decoration: BoxDecoration(
                  color: Colors.grey.shade50,
                  border: Border.all(color: Colors.grey.shade200),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            residentName,
                            style: const TextStyle(
                              fontWeight: FontWeight.w600,
                              fontSize: 12,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Row(
                            children: [
                              Text(
                                dateStr,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: Colors.black54,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(
                                timeStr,
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                  color: Colors.black87,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: statusColor.withAlpha(30),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        statusLabel,
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          color: statusColor,
                        ),
                      ),
                    ),
                  ],
                ),
              );
            }),
          ],
        ),
      ),
    );
  }

  Widget _buildOperations() {
    final pendingLeaves = _leaves
        .where((l) => l['status'] == 'pending')
        .toList();
    final approvedLeaves = _leaves
        .where((l) => l['status'] == 'approved')
        .toList();
    final rejectedLeaves = _leaves
        .where((l) => l['status'] == 'rejected')
        .toList();
    final returnedLeaves = _leaves
        .where((l) => l['status'] == 'returned')
        .toList();
    final cancelledLeaves = _leaves
        .where((l) => l['status'] == 'cancelled')
        .toList();
    final allProcessedLeaves = [
      ...approvedLeaves,
      ...rejectedLeaves,
      ...returnedLeaves,
      ...cancelledLeaves,
    ].toList();

    // Late returns: OPS-5 requirement - filter logs with isLateReturn=true (Warden-specific)
    final lateReturns = _isWarden
        ? _gateLogs.where((log) => log['isLateReturn'] == true).toList()
        : [];

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Late Return Monitoring (OPS-5) - Warden only
        if (_isWarden && lateReturns.isNotEmpty) ...[
          Card(
            color: Colors.red.shade50,
            margin: const EdgeInsets.only(bottom: 16),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(
                        Icons.warning_amber_rounded,
                        size: 18,
                        color: Colors.red,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Late Returns (${lateReturns.length})',
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.bold,
                            color: Colors.red,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  ...lateReturns.take(10).map((log) {
                    final r = log['residentId'] is Map
                        ? log['residentId']
                        : null;
                    final rName = r?['name']?.toString() ?? 'Unknown';
                    final atTime = log['at'] != null
                        ? DateTime.tryParse(log['at'].toString())?.toLocal()
                        : null;
                    final timeStr = atTime != null
                        ? '${atTime.year}-${atTime.month.toString().padLeft(2, '0')}-${atTime.day.toString().padLeft(2, '0')} ${atTime.hour.toString().padLeft(2, '0')}:${atTime.minute.toString().padLeft(2, '0')}'
                        : 'Unknown time';

                    return Container(
                      padding: const EdgeInsets.symmetric(
                        vertical: 8,
                        horizontal: 10,
                      ),
                      margin: const EdgeInsets.only(bottom: 8),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        border: Border.all(color: Colors.red.shade200),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  rName,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13,
                                  ),
                                ),
                                Text(
                                  'Returned: $timeStr',
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: Colors.black54,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const Icon(
                            Icons.schedule,
                            size: 16,
                            color: Colors.red,
                          ),
                        ],
                      ),
                    );
                  }),
                  if (lateReturns.length > 10)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        '... and ${lateReturns.length - 10} more',
                        style: const TextStyle(
                          fontSize: 11,
                          color: Colors.black54,
                          fontStyle: FontStyle.italic,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
        // Pending Leaves with action buttons
        Text(
          'Pending Leaves (${pendingLeaves.length})',
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        if (pendingLeaves.isEmpty)
          const Text(
            'No pending leave requests.',
            style: TextStyle(color: Colors.black54),
          ),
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
                    final detail = await ApiClientRoomBedHelpers.getLeaveDetail(
                      id,
                    );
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
                      ScaffoldMessenger.of(context)
                          .showSnackBar(SnackBar(content: Text('Error: $e')));
                    }
                  }
                },
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${r?['name'] ?? 'Resident'} · ${formatDate(l['from'])} → ${formatDate(l['to'])}',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    Text(
                      '${l['reason'] ?? ''} (${l['destination'] ?? '—'})',
                      style: const TextStyle(fontSize: 13),
                    ),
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
        // Collapsible Complaints with history
        const SizedBox(height: 20),
        Card(
          margin: const EdgeInsets.only(bottom: 16),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GestureDetector(
                  onTap: () => setState(
                    () => _expandComplaintsHistory = !_expandComplaintsHistory,
                  ),
                  child: Row(
                    children: [
                      Icon(
                        _expandComplaintsHistory
                            ? Icons.expand_less
                            : Icons.expand_more,
                        size: 20,
                        color: Colors.indigo,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Complaints (${_complaints.length})',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.bold,
                            color: Colors.indigo,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                if (_expandComplaintsHistory) ...[
                  const Divider(height: 16),
                  if (_complaints.isEmpty)
                    const Padding(
                      padding: EdgeInsets.all(8),
                      child: Text(
                        'No complaints recorded.',
                        style: TextStyle(color: Colors.black54),
                      ),
                    )
                  else
                    ..._complaints.map((c) {
                      final r = c['residentId'] is Map ? c['residentId'] : null;
                      final id = (c['_id'] ?? '').toString();
                      final status = (c['status'] ?? 'open').toString();
                      return GestureDetector(
                        onTap: () async {
                          try {
                            final detail =
                                await ApiClientRoomBedHelpers.getComplaintDetail(
                                  id,
                                );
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
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text('Error: $e')),
                              );
                            }
                          }
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            vertical: 10,
                            horizontal: 8,
                          ),
                          margin: const EdgeInsets.only(bottom: 8),
                          decoration: BoxDecoration(
                            color: Colors.grey.shade50,
                            border: Border.all(color: Colors.grey.shade200),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      (c['title'] ?? '').toString(),
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${r?['name'] ?? '—'} · Room ${c['roomNumber'] ?? '—'}',
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Colors.black54,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      status.toUpperCase(),
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.bold,
                                        color: status == 'resolved'
                                            ? Colors.green.shade700
                                            : Colors.orange.shade700,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (c['isOverdue'] == true)
                                const Padding(
                                  padding: EdgeInsets.only(left: 8),
                                  child: Icon(
                                    Icons.warning,
                                    size: 16,
                                    color: Colors.red,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      );
                    }),
                ],
              ],
            ),
          ),
        ),
        // Collapsible Leave History
        if (allProcessedLeaves.isNotEmpty) ...[
          Card(
            margin: const EdgeInsets.only(bottom: 16),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  GestureDetector(
                    onTap: () => setState(
                      () => _expandLeaveHistory = !_expandLeaveHistory,
                    ),
                    child: Row(
                      children: [
                        Icon(
                          _expandLeaveHistory
                              ? Icons.expand_less
                              : Icons.expand_more,
                          size: 20,
                          color: Colors.indigo,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Leave History (${allProcessedLeaves.length})',
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.bold,
                              color: Colors.indigo,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (_expandLeaveHistory) ...[
                    const Divider(height: 16),
                    ...allProcessedLeaves.map((l) {
                      final r = l['residentId'] is Map ? l['residentId'] : null;
                      final id = (l['_id'] ?? '').toString();
                      final status = (l['status'] ?? 'pending').toString();
                      final isApproved = status == 'approved';
                      final statusColor = isApproved
                          ? Colors.green.shade700
                          : Colors.red.shade700;

                      return GestureDetector(
                        onTap: () async {
                          try {
                            final detail =
                                await ApiClientRoomBedHelpers.getLeaveDetail(
                                  id,
                                );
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
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text('Error: $e')),
                              );
                            }
                          }
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            vertical: 10,
                            horizontal: 8,
                          ),
                          margin: const EdgeInsets.only(bottom: 8),
                          decoration: BoxDecoration(
                            color: Colors.grey.shade50,
                            border: Border.all(color: Colors.grey.shade200),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${r?['name'] ?? 'Resident'} · ${formatDate(l['from'])} → ${formatDate(l['to'])}',
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${l['reason'] ?? ''} (${l['destination'] ?? '—'})',
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Colors.black54,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      status.toUpperCase(),
                                      style: TextStyle(
                                        fontSize: 10,
                                        fontWeight: FontWeight.bold,
                                        color: statusColor,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    }),
                  ],
                ],
              ),
            ),
          ),
        ],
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
        final total =
            ((inv['totalPaise'] as num?) ?? 0) +
            ((inv['lateFeePaise'] as num?) ?? 0);
        final paid = (inv['paidPaise'] as num?) ?? 0;
        final due = (total - paid).clamp(0, total);
        final status = (inv['status'] ?? 'unpaid').toString();
        return Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            onTap: () async {
              try {
                final detail = await ApiClientRoomBedHelpers.getInvoiceDetail(
                  inv['_id']?.toString() ?? '',
                );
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
                  ScaffoldMessenger.of(context)
                      .showSnackBar(SnackBar(content: Text('Error: $e')));
                }
              }
            },
            title: Text(
              '${r?['name'] ?? 'Resident'} · ${inv['invoiceNumber']}',
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
            ),
            subtitle: Text(
              '${inv['period']} · Paid ${formatINR(paid)} / ${formatINR(total)}',
            ),
            trailing: status == 'paid' || status == 'reversed'
                ? Chip(
                    label: Text(
                      status.toUpperCase(),
                      style: const TextStyle(fontSize: 10),
                    ),
                  )
                : FilledButton(
                    onPressed: () => _recordPayment(inv),
                    child: Text(
                      'Pay ${formatINR(due)}',
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
          ),
        );
      },
    );
  }

  String _csvEscape(dynamic v) =>
      '"${(v ?? '').toString().replaceAll('"', '""')}"';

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
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: 11,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Close'),
            ),
            OutlinedButton.icon(
              onPressed: () async {
                Navigator.pop(ctx);
                await _exportOccupancyPdf();
              },
              icon: const Icon(Icons.picture_as_pdf, size: 16),
              label: const Text('Download PDF'),
            ),
            FilledButton.icon(
              onPressed: () async {
                Navigator.pop(ctx);
                try {
                  // Create CSV and download
                  final csvContent = csv;
                  final bytes = utf8.encode(csvContent);
                  final filename = 'occupancy_${DateTime.now().millisecondsSinceEpoch}.csv';
                  
                  // Use Printing.sharePdf equivalent for CSV (save to downloads)
                  await Printing.sharePdf(
                    bytes: bytes,
                    filename: filename,
                  );
                  
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Occupancy CSV downloaded successfully.'),
                      ),
                    );
                  }
                } catch (e) {
                  if (mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Error downloading CSV: $e')),
                    );
                  }
                }
              },
              icon: const Icon(Icons.download, size: 16),
              label: const Text('Download CSV'),
            ),
          ],
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _exportOccupancyPdf() async {
    try {
      final res = await ApiClient.get('/residents$_hq');
      final all = _asList(res['residents']);
      final operational = all.where((r) {
        final s = (r['status'] ?? '').toString();
        return s == 'active' || s == 'on_notice';
      }).toList();

      final hostelName = _selectedHostelId != null && _hostels.isNotEmpty
          ? _hostels.firstWhere(
              (h) => h['_id'] == _selectedHostelId,
              orElse: () => {'name': 'All Hostels'},
            )['name']
          : 'All Hostels';

      final pdf = pw.Document();

      pdf.addPage(
        pw.Page(
          pageFormat: PdfPageFormat.a4,
          build: (context) {
            return pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                pw.Header(
                  level: 0,
                  child: pw.Row(
                    mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                    children: [
                      pw.Column(
                        crossAxisAlignment: pw.CrossAxisAlignment.start,
                        children: [
                          pw.Text(
                            'Resident Occupancy Report',
                            style: pw.TextStyle(
                              fontSize: 20,
                              fontWeight: pw.FontWeight.bold,
                            ),
                          ),
                          pw.SizedBox(height: 4),
                          pw.Text(
                            'Hostel: $hostelName',
                            style: const pw.TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                      pw.Text(
                        DateTime.now().toString().split('.')[0],
                        style: const pw.TextStyle(fontSize: 11),
                      ),
                    ],
                  ),
                ),
                pw.SizedBox(height: 16),
                pw.Text(
                  'Total Active/On-Notice Residents: ${operational.length}',
                  style: const pw.TextStyle(fontSize: 12),
                ),
                pw.SizedBox(height: 12),
                pw.TableHelper.fromTextArray(
                  headers: [
                    'Name',
                    'Phone',
                    'Status',
                    'Floor',
                    'Room',
                    'Bed',
                    'Joining Date'
                  ],
                  data: operational.map((r) {
                    final room = r['currentRoomId'] is Map
                        ? r['currentRoomId']
                        : null;
                    final bed = r['currentBedId'] is Map
                        ? r['currentBedId']
                        : null;
                    return [
                      r['name'] ?? '',
                      r['phone'] ?? '',
                      r['status'] ?? '',
                      room?['floor']?.toString() ?? '—',
                      room?['number']?.toString() ?? '—',
                      bed?['label']?.toString() ?? '—',
                      _formatDateForPdf(r['joinedAt']),
                    ];
                  }).toList(),
                  border: pw.TableBorder.all(),
                  headerStyle: pw.TextStyle(
                    fontWeight: pw.FontWeight.bold,
                    fontSize: 11,
                  ),
                  cellStyle: const pw.TextStyle(fontSize: 10),
                  cellAlignment: pw.Alignment.centerLeft,
                ),
              ],
            );
          },
        ),
      );

      // Save and open PDF
      await Printing.sharePdf(
        bytes: await pdf.save(),
        filename: 'occupancy_${DateTime.now().millisecondsSinceEpoch}.pdf',
      );

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Occupancy PDF exported successfully.'),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Error: $e')));
      }
    }
  }

  String _formatDateForPdf(dynamic dateStr) {
    try {
      if (dateStr == null) return '—';
      final date = DateTime.parse(dateStr.toString());
      return '${date.day}/${date.month}/${date.year}';
    } catch (_) {
      return '—';
    }
  }

  Widget _buildResidents() {
    final visibleResidents = _isWarden
        ? _residents
              .where(
                (r) => r['status'] == 'active' || r['status'] == 'on_notice',
              )
              .toList()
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
            child: Center(
              child: Text('No active or on-notice residents found.'),
            ),
          )
        else
          ...visibleResidents.map((r) {
            final room = r['currentRoomId'] is Map
                ? r['currentRoomId']['number']?.toString()
                : '—';
            final floor = r['currentRoomId'] is Map
                ? r['currentRoomId']['floor']?.toString()
                : null;
            final bed = r['currentBedId'] is Map
                ? r['currentBedId']['label']?.toString()
                : '—';
            final hostel = r['hostelId'] is Map
                ? r['hostelId']['name']?.toString()
                : null;
            final status = (r['status'] ?? '').toString();
            final dues = (r['openDuesPaise'] as num?) ?? 0;
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                onTap: () async {
                  try {
                    final detail =
                        await ApiClientRoomBedHelpers.getResidentDetail(
                          r['_id']?.toString() ?? '',
                        );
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
                      ScaffoldMessenger.of(context)
                          .showSnackBar(SnackBar(content: Text('Error: $e')));
                    }
                  }
                },
                title: Row(
                  children: [
                    Flexible(
                      child: Text(
                        (r['name'] ?? '').toString(),
                        style: const TextStyle(fontWeight: FontWeight.w600),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (r['isMinor'] == true) ...[
                      const SizedBox(width: 6),
                      const Chip(
                        label: Text('Minor', style: TextStyle(fontSize: 9)),
                        visualDensity: VisualDensity.compact,
                      ),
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
                        label: Text(
                          status.replaceAll('_', ' ').toUpperCase(),
                          style: const TextStyle(fontSize: 10),
                        ),
                        visualDensity: VisualDensity.compact,
                      )
                    : Text(
                        formatINR(dues),
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          color: dues > 0
                              ? Colors.red.shade700
                              : Colors.green.shade700,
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

  Future<void> _showMenuEditorDialog({
    Map<String, dynamic>? existing,
    bool copyToNextWeek = false,
  }) async {
    const dayNames = [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ];
    final existingDays = _asList(existing?['days']);
    final baseDate = existing?['weekStart'] != null
        ? (DateTime.tryParse(existing!['weekStart'].toString()) ??
              DateTime.now())
        : DateTime.now().subtract(Duration(days: DateTime.now().weekday - 1));
    final initialDate = copyToNextWeek
        ? baseDate.add(const Duration(days: 7))
        : baseDate;
    String weekStart = _formatDateYmd(initialDate);

    String? hostelId =
        (_selectedHostelId != null && _selectedHostelId!.isNotEmpty)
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
      bCtrls.add(
        TextEditingController(text: (match['breakfast'] ?? '').toString()),
      );
      lCtrls.add(
        TextEditingController(text: (match['lunch'] ?? '').toString()),
      );
      dCtrls.add(
        TextEditingController(text: (match['dinner'] ?? '').toString()),
      );
    }

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text(
            copyToNextWeek
                ? 'Copy Menu to Next Week'
                : existing != null
                ? 'Edit Weekly Menu'
                : 'Create Weekly Menu',
          ),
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
                      decoration: const InputDecoration(
                        labelText: 'Hostel *',
                        border: OutlineInputBorder(),
                      ),
                      items: _hostels
                          .map(
                            (h) => DropdownMenuItem(
                              value: h['_id'].toString(),
                              child: Text((h['name'] ?? '').toString()),
                            ),
                          )
                          .toList(),
                      onChanged: (v) => setS(() => hostelId = v),
                    ),
                    const SizedBox(height: 10),
                  ],
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text(
                      'Week Start Date (YYYY-MM-DD)',
                      style: TextStyle(fontSize: 12),
                    ),
                    subtitle: Text(
                      weekStart,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                    trailing: const Icon(
                      Icons.calendar_today_outlined,
                      size: 18,
                    ),
                    onTap: () async {
                      final picked = await showDatePicker(
                        context: ctx,
                        initialDate:
                            DateTime.tryParse(weekStart) ?? DateTime.now(),
                        firstDate: DateTime.now().subtract(
                          const Duration(days: 60),
                        ),
                        lastDate: DateTime.now().add(const Duration(days: 120)),
                      );
                      if (picked != null)
                        setS(() => weekStart = _formatDateYmd(picked));
                    },
                  ),
                  const Divider(),
                  ...List.generate(7, (i) {
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            dayNames[i],
                            style: const TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 12,
                              color: Colors.indigo,
                            ),
                          ),
                          const SizedBox(height: 4),
                          TextField(
                            controller: bCtrls[i],
                            decoration: const InputDecoration(
                              labelText: 'Breakfast',
                              isDense: true,
                              border: OutlineInputBorder(),
                            ),
                          ),
                          const SizedBox(height: 4),
                          TextField(
                            controller: lCtrls[i],
                            decoration: const InputDecoration(
                              labelText: 'Lunch',
                              isDense: true,
                              border: OutlineInputBorder(),
                            ),
                          ),
                          const SizedBox(height: 4),
                          TextField(
                            controller: dCtrls[i],
                            decoration: const InputDecoration(
                              labelText: 'Dinner',
                              isDense: true,
                              border: OutlineInputBorder(),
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
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Save Menu'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    if (hostelId == null || hostelId!.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Please select a hostel first.')),
        );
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
          const SnackBar(
            content: Text('Weekly menu saved!'),
            backgroundColor: Colors.green,
          ),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _showBedActionMenu(
    Map<String, dynamic> bed,
    Map<String, dynamic> room,
  ) async {
    final bedId = bed['_id']?.toString() ?? '';
    final status = (bed['status'] ?? 'vacant').toString();
    final residentId =
        (bed['currentResidentId'] is Map
                ? bed['currentResidentId']['_id']
                : bed['currentResidentId'])
            ?.toString();

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Bed ${bed['label']} Actions'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Current Status: ${status.toUpperCase()}',
                style: const TextStyle(
                  fontWeight: FontWeight.w600,
                  fontSize: 12,
                ),
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
        actions: [
          if (status == 'vacant') ...[
            TextButton(
              onPressed: () => _setBedMaintenance(bedId, ctx),
              child: const Text('Set Maintenance'),
            ),
          ] else if (status == 'maintenance') ...[
            TextButton(
              onPressed: () => _setBedVacant(bedId, ctx),
              child: const Text('Set Vacant'),
            ),
          ] else if (status == 'occupied' && residentId != null) ...[
            TextButton(
              onPressed: () => _transferResident(bedId, residentId, ctx),
              child: const Text('Transfer Resident'),
            ),
            TextButton(
              onPressed: () => _setBedMaintenance(bedId, ctx),
              child: const Text('Set Maintenance'),
            ),
          ],
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Future<void> _setBedMaintenance(String bedId, BuildContext ctx) async {
    try {
      await ApiClient.patch('/beds/$bedId/status', {'status': 'maintenance'});
      Navigator.pop(ctx);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Bed marked as maintenance.')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _setBedVacant(String bedId, BuildContext ctx) async {
    try {
      await ApiClient.patch('/beds/$bedId/status', {'status': 'vacant'});
      Navigator.pop(ctx);
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Bed marked as vacant.')));
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _transferResident(
    String bedId,
    String residentId,
    BuildContext ctx,
  ) async {
    final targetBedCtrl = TextEditingController();
    final reasonCtrl = TextEditingController();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctxDialog) => AlertDialog(
        title: const Text('Transfer Resident'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: targetBedCtrl,
                decoration: const InputDecoration(
                  labelText: 'Target Bed ID',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: reasonCtrl,
                maxLines: 2,
                decoration: const InputDecoration(
                  labelText: 'Reason',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctxDialog, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctxDialog, true),
            child: const Text('Transfer'),
          ),
        ],
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.post('/beds/transfer', {
        'residentId': residentId,
        'targetBedId': targetBedCtrl.text.trim(),
        'reason': reasonCtrl.text.trim(),
      });
      Navigator.pop(ctx);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Resident transferred successfully.')),
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> _showDeleteRoomDialog(Map<String, dynamic> room) async {
    final roomNumber = room['number']?.toString() ?? 'Unknown';
    final floor = room['floor']?.toString() ?? '—';
    final beds = _asList(room['beds'] ?? []);
    final occupiedBeds = beds.where((b) => 
      (b['status'] ?? '').toString() == 'occupied' || 
      (b['status'] ?? '').toString() == 'on_notice'
    ).length;

    if (occupiedBeds > 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Cannot delete room with $occupiedBeds occupied bed(s). '
            'Please move residents first.',
          ),
        ),
      );
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Room?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Room $roomNumber (Floor $floor)',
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

    try {
      final roomId = room['_id']?.toString();
      if (roomId == null) return;

      await ApiClient.delete('/rooms/$roomId');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Room deleted successfully.')),
        );
        await _loadAll();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    }
  }

  Widget _buildNotices() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: [
              ChoiceChip(
                label: Text('Notices (${_notices.length})'),
                selected: _communityTab == 0,
                onSelected: (_) => setState(() => _communityTab = 0),
              ),
              const SizedBox(width: 6),
              ChoiceChip(
                label: const Text('Menu'),
                selected: _communityTab == 1,
                onSelected: (_) => setState(() => _communityTab = 1),
              ),
            ],
          ),
        ),
        Expanded(
          child: [_buildNoticesTab(), _buildMenuTabNotices()][_communityTab],
        ),
      ],
    );
  }

  Widget _buildNoticesTab() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.icon(
            onPressed: _showPublishNoticeDialog,
            icon: const Icon(Icons.campaign_outlined, size: 16),
            label: const Text('Publish Notice'),
          ),
        ),
        const SizedBox(height: 10),
        if (_notices.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Text('No notices published yet.'),
            ),
          )
        else
          ..._notices.map(
            (n) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                title: Text(
                  (n['title'] ?? '').toString(),
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                  ),
                ),
                subtitle: Text(
                  '${n['body'] ?? ''}\n${formatDateTime(n['createdAt'])}',
                  style: const TextStyle(fontSize: 12),
                ),
                isThreeLine: true,
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildMenuTabNotices() {
    final ms = _mealSummary;
    final expected = (ms?['expectedCounts'] as Map<String, dynamic>?) ?? {};
    final optOuts = (ms?['optOutCounts'] as Map<String, dynamic>?) ?? {};
    final messResidents = _asList(ms?['residents']);
    final menuDays = _asList(_currentMenu?['days']);
    final eligible = (ms?['totalEligibleResidents'] as num?)?.toInt() ?? 0;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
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
                icon: const Icon(Icons.edit_outlined, size: 15),
                label: const Text(
                  'Edit Current',
                  style: TextStyle(fontSize: 12),
                ),
              ),
              OutlinedButton.icon(
                onPressed: () => _showMenuEditorDialog(
                  existing: _currentMenu,
                  copyToNextWeek: true,
                ),
                icon: const Icon(Icons.copy_outlined, size: 15),
                label: const Text(
                  'Copy to Next Week',
                  style: TextStyle(fontSize: 12),
                ),
              ),
            ],
          ],
        ),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Row(
                      children: [
                        Icon(
                          Icons.restaurant_menu_rounded,
                          size: 17,
                          color: Colors.indigo,
                        ),
                        SizedBox(width: 6),
                        Text(
                          'Weekly Mess Menu',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 14,
                          ),
                        ),
                      ],
                    ),
                    if (_currentMenu?['weekStart'] != null)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.indigo.shade50,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          'Week of ${_currentMenu!['weekStart']}',
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: Colors.indigo,
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                if (_asList(_currentMenu?['days']).isEmpty)
                  const Text(
                    'No menu published yet. Tap "Create Menu" above.',
                    style: TextStyle(fontSize: 12, color: Colors.black54),
                  )
                else
                  ..._asList(_currentMenu?['days']).map((d) {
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
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 6,
                            ),
                            decoration: BoxDecoration(
                              color: Colors.indigo.shade50,
                              borderRadius: const BorderRadius.vertical(
                                top: Radius.circular(9),
                              ),
                            ),
                            child: Text(
                              (d['day'] ?? '').toString(),
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 12,
                                color: Colors.indigo,
                              ),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.all(10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Breakfast: ${mv(d['breakfast'])}',
                                  style: const TextStyle(fontSize: 12),
                                ),
                                Text(
                                  'Lunch: ${mv(d['lunch'])}',
                                  style: const TextStyle(fontSize: 12),
                                ),
                                Text(
                                  'Dinner: ${mv(d['dinner'])}',
                                  style: const TextStyle(fontSize: 12),
                                ),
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
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.people_outline, size: 17, color: Colors.indigo),
                    SizedBox(width: 6),
                    Text(
                      'Mess Summary',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 14,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 16,
                  children: [
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Expected',
                          style: const TextStyle(
                            fontSize: 11,
                            color: Colors.black54,
                          ),
                        ),
                        Text(
                          '${expected['all'] ?? 0}',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                            color: Colors.green,
                          ),
                        ),
                      ],
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Opted Out',
                          style: const TextStyle(
                            fontSize: 11,
                            color: Colors.black54,
                          ),
                        ),
                        Text(
                          '${optOuts['all'] ?? 0}',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                            color: Colors.red,
                          ),
                        ),
                      ],
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Total Eligible',
                          style: const TextStyle(
                            fontSize: 11,
                            color: Colors.black54,
                          ),
                        ),
                        Text(
                          '$eligible',
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                            color: Colors.indigo,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GestureDetector(
                  onTap: () => setState(() => _expandMealAttendance = !_expandMealAttendance),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.checklist_outlined, size: 17, color: Colors.indigo),
                          SizedBox(width: 6),
                          Text(
                            'Meal Attendance',
                            style: TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 14,
                            ),
                          ),
                        ],
                      ),
                      Icon(
                        _expandMealAttendance ? Icons.expand_less : Icons.expand_more,
                        color: Colors.indigo,
                      ),
                    ],
                  ),
                ),
                if (_expandMealAttendance) ...[
                  const SizedBox(height: 12),
                  if (messResidents.isEmpty)
                    const Text(
                      'No residents data available.',
                      style: TextStyle(fontSize: 12, color: Colors.black54),
                    )
                  else
                    ...messResidents.map((resident) {
                      final name = resident['name']?.toString() ?? 'Unknown';
                      final room = resident['room']?.toString() ?? '—';
                      final optedOutMeals = _asList(resident['optedOutMeals']).cast<String>();
                      final allMeals = _asList(resident['allMeals']).cast<String>();

                      return Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          border: Border.all(color: Colors.grey.shade300),
                          borderRadius: BorderRadius.circular(8),
                        ),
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
                                        name,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 12,
                                        ),
                                      ),
                                      Text(
                                        'Room: $room',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: Colors.black54,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              children: allMeals.map((meal) {
                                final isOptedOut = optedOutMeals.contains(meal);
                                final mealLabel = '${meal[0].toUpperCase()}${meal.substring(1)}';
                                return Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: isOptedOut ? Colors.red.shade50 : Colors.green.shade50,
                                    border: Border.all(
                                      color: isOptedOut ? Colors.red.shade300 : Colors.green.shade300,
                                      width: 1,
                                    ),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    isOptedOut ? '✗ $mealLabel' : '✓ $mealLabel',
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w600,
                                      color: isOptedOut ? Colors.red.shade700 : Colors.green.shade700,
                                    ),
                                  ),
                                );
                              }).toList(),
                            ),
                            const SizedBox(height: 8),
                            if (_isWarden)
                              OutlinedButton.icon(
                                onPressed: () {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Residents manage their meal opt-outs. View summary below.'),
                                    ),
                                  );
                                },
                                icon: const Icon(Icons.info_outline, size: 16),
                                label: const Text('View Opt-Out Summary'),
                                style: OutlinedButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                          ],
                        ),
                      );
                    }).toList(),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                GestureDetector(
                  onTap: () => setState(() => _expandMealOptOut = !_expandMealOptOut),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.no_meals_outlined, size: 17, color: Colors.orange),
                          SizedBox(width: 6),
                          Text(
                            'Meal Opt-Out Management',
                            style: TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 14,
                            ),
                          ),
                        ],
                      ),
                      Icon(
                        _expandMealOptOut ? Icons.expand_less : Icons.expand_more,
                        color: Colors.orange,
                      ),
                    ],
                  ),
                ),
                if (_expandMealOptOut) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.orange.shade50,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: const Text(
                      'Cutoff Time: 8:00 PM evening prior\n\nResident can opt-out before cutoff time for next day meals.',
                      style: TextStyle(fontSize: 11, color: Colors.orange),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (messResidents.isEmpty)
                    const Text(
                      'No residents data available.',
                      style: TextStyle(fontSize: 12, color: Colors.black54),
                    )
                  else
                    ...messResidents.map((resident) {
                      final name = resident['name']?.toString() ?? 'Unknown';
                      final room = resident['room']?.toString() ?? '—';

                      return Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          border: Border.all(color: Colors.orange.shade200),
                          borderRadius: BorderRadius.circular(8),
                          color: Colors.orange.shade50,
                        ),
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
                                        name,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 12,
                                        ),
                                      ),
                                      Text(
                                        'Room: $room',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: Colors.black54,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            SizedBox(
                              width: double.infinity,
                              child: FilledButton.icon(
                                onPressed: () {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Residents can opt-out before cutoff time. Check meal attendance above.'),
                                    ),
                                  );
                                },
                                icon: const Icon(Icons.info_outline, size: 18),
                                label: const Text('How to Manage Opt-Outs'),
                                style: FilledButton.styleFrom(
                                  backgroundColor: Colors.orange,
                                  visualDensity: VisualDensity.compact,
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    }).toList(),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _showPublishNoticeDialog() async {
    final titleCtrl = TextEditingController();
    final bodyCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Publish Notice'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: titleCtrl,
              decoration: const InputDecoration(labelText: 'Title *'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: bodyCtrl,
              maxLines: 3,
              decoration: const InputDecoration(labelText: 'Message *'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Publish'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.post('/notices', {
        'hostelId': _selectedHostelId,
        'title': titleCtrl.text.trim(),
        'body': bodyCtrl.text.trim(),
        'audienceType': 'hostel',
      });
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Notice published.')));
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }
}
