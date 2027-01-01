import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import '../core/api_client.dart';
import '../core/app_theme.dart';
import '../core/models.dart';
import '../services/payment_service.dart';
import 'room_management.dart';

enum _OwnerSection {
  dashboard('Dashboard', Icons.dashboard_outlined),
  hostels('Hostels', Icons.apartment_outlined),
  staff('Staff & Invites', Icons.badge_outlined),
  bedMap('Bed Map', Icons.bed_outlined),
  residents('Residents & Leads', Icons.people_outline),
  billing('Billing & Receipts', Icons.receipt_long_outlined),
  ops('Ops & Gate', Icons.shield_outlined),
  community('Notices & Reports', Icons.campaign_outlined),
  subscription('Subscription', Icons.workspace_premium_outlined);

  final String label;
  final IconData icon;
  const _OwnerSection(this.label, this.icon);
}

class OwnerHome extends StatefulWidget {
  final SessionData session;
  final Future<void> Function() onSignOut;

  const OwnerHome({super.key, required this.session, required this.onSignOut});

  @override
  State<OwnerHome> createState() => _OwnerHomeState();
}

class _OwnerHomeState extends State<OwnerHome> {
  final _scaffoldKey = GlobalKey<ScaffoldState>();

  _OwnerSection _section = _OwnerSection.dashboard;
  bool _loading = true;
  String? _error;
  String? _banner;
  bool _bannerIsError = false;

  // Shared context
  List<Map<String, dynamic>> _hostels = [];
  String? _selectedHostelId;
  Map<String, dynamic>? _subscription;

  // Module datasets
  Map<String, dynamic>? _dashboard;
  List<Map<String, dynamic>> _staff = [];
  List<Map<String, dynamic>> _invitations = [];
  Map<String, dynamic>? _bedMap;
  List<Map<String, dynamic>> _enquiries = [];
  List<Map<String, dynamic>> _residents = [];
  List<Map<String, dynamic>> _invoices = [];
  List<Map<String, dynamic>> _payments = [];
  List<Map<String, dynamic>> _expenses = [];
  List<Map<String, dynamic>> _deposits = [];
  List<Map<String, dynamic>> _reminders = [];
  Map<String, dynamic>? _financialReport;
  List<Map<String, dynamic>> _complaints = [];
  List<Map<String, dynamic>> _leaves = [];
  List<Map<String, dynamic>> _gateLogs = [];
  List<Map<String, dynamic>> _visitors = [];
  List<Map<String, dynamic>> _notices = [];
  List<Map<String, dynamic>> _menus = [];
  Map<String, dynamic>? _menuSummary;

  // Sub-tabs
  int _residentsTab = 0; // 0 = Residents, 1 = Enquiries
  int _billingTab = 0; // 0=Invoices, 1=Payments, 2=Expenses, 3=Deposits, 4=Reminders, 5=Reports
  int _opsTab = 0; // 0=Complaints, 1=Leaves, 2=Gate, 3=Visitors
  int _communityTab = 0; // 0=Notices, 1=Menu & Opt-Outs, 2=Exports

  String _mealFilter = 'all';
  String _selectedMenuDate = _todayIso();
  String? _billingPreviewText;
  
  // Resident-wise billing search
  String? _selectedResidentForBilling;
  String _billingSearchQuery = '';
  List<Map<String, dynamic>> _filteredResidentsForBilling = [];

  static String _todayIso() {
    final now = DateTime.now();
    return '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
  }

  static String _currentPeriod() {
    final now = DateTime.now();
    return '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}';
  }

  List<Map<String, dynamic>> _asList(dynamic raw) =>
      (raw as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();

  String get _hq => _selectedHostelId != null && _selectedHostelId!.isNotEmpty ? '?hostelId=$_selectedHostelId' : '';
  String get _hqa => _selectedHostelId != null && _selectedHostelId!.isNotEmpty ? '&hostelId=$_selectedHostelId' : '';

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  void _notify(String message, {bool isError = false}) {
    if (!mounted) return;
    setState(() {
      _banner = message;
      _bannerIsError = isError;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? HfColors.danger : HfColors.success,
        duration: const Duration(seconds: 3),
      ),
    );
  }

  Future<void> _upgradeSubscription(Map<String, dynamic> plan) async {
    final planId = (plan['_id'] ?? plan['id'])?.toString();
    final planName = (plan['name'] ?? 'Plan').toString();
    final priceMonthlyPaise = (plan['priceMonthlyPaise'] as num?)?.toInt() ?? 0;
    final priceMonthlyRupees = priceMonthlyPaise / 100;

    if (planId == null) {
      _notify('Invalid plan selected', isError: true);
      return;
    }

    // Show confirmation dialog
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Upgrade to $planName'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Plan: $planName', style: const TextStyle(fontWeight: FontWeight.w600)),
            Text('Price: ₹${priceMonthlyRupees.toStringAsFixed(2)}/month',
                style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
            const SizedBox(height: 10),
            const Text('You will be redirected to Razorpay for secure payment.'),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Proceed to Payment'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    try {
      PaymentService.init(); // Initialize Razorpay
      
      // Initiate Razorpay payment for subscription
      await PaymentService.initiateSubscriptionPayment(
        planId: planId,
        planName: planName,
        amountRupees: priceMonthlyRupees,
        onSuccess: (result) {
          _notify('✓ Subscription upgraded successfully to $planName!');
          Future.delayed(const Duration(seconds: 2), () {
            _bootstrap(); // Reload subscription data
          });
        },
        onError: (error) {
          _notify('Payment failed: $error', isError: true);
        },
      );
    } catch (e) {
      _notify('Error initiating payment: $e', isError: true);
    }
  }

  Future<void> _bootstrap() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        ApiClient.get('/hostels'),
        ApiClient.get('/subscription'),
      ]);
      final hostels = _asList(results[0]['hostels']);
      String? picked = _selectedHostelId;
      if (picked == null || !hostels.any((h) => h['_id']?.toString() == picked)) {
        picked = hostels.isNotEmpty ? hostels.first['_id']?.toString() : null;
      }
      if (!mounted) return;
      setState(() {
        _hostels = hostels;
        _selectedHostelId = picked;
        _subscription = results[1];
      });
      await _loadSection(_section);
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _loadSection(_OwnerSection sec) async {
    setState(() {
      _loading = true;
      _error = null;
      _banner = null;
    });
    try {
      switch (sec) {
        case _OwnerSection.dashboard:
          final dash = await ApiClient.get('/dashboard$_hq');
          final sub = await ApiClient.get('/subscription');
          if (mounted) {
            setState(() {
              _dashboard = dash;
              _subscription = sub;
            });
          }
          break;
        case _OwnerSection.hostels:
          final res = await Future.wait([
            ApiClient.get('/hostels'),
            ApiClient.get('/subscription'),
          ]);
          if (mounted) {
            setState(() {
              _hostels = _asList(res[0]['hostels']);
              _subscription = res[1];
            });
          }
          break;
        case _OwnerSection.staff:
          final res = await Future.wait([
            ApiClient.get('/staff'),
            ApiClient.get('/staff/invitations'),
            ApiClient.get('/hostels'),
          ]);
          if (mounted) {
            setState(() {
              _staff = _asList(res[0]['staff'] ?? res[0]['users']);
              _invitations = _asList(res[1]['invitations']);
              _hostels = _asList(res[2]['hostels']);
            });
          }
          break;
        case _OwnerSection.bedMap:
          final bm = await ApiClient.get('/bed-map$_hq');
          final res = await ApiClient.get('/residents$_hq');
          if (mounted) {
            setState(() {
              _bedMap = bm;
              _residents = _asList(res['residents']);
            });
          }
          break;
        case _OwnerSection.residents:
          final res = await Future.wait([
            ApiClient.get('/residents$_hq'),
            ApiClient.get('/enquiries$_hq'),
            ApiClient.get('/bed-map$_hq'),
          ]);
          if (mounted) {
            setState(() {
              _residents = _asList(res[0]['residents']);
              _enquiries = _asList(res[1]['enquiries']);
              _bedMap = res[2];
            });
          }
          break;
        case _OwnerSection.billing:
          final res = await Future.wait([
            ApiClient.get('/invoices$_hq'),
            ApiClient.get('/payments$_hq'),
            ApiClient.get('/expenses$_hq'),
            ApiClient.get('/deposits$_hq'),
            ApiClient.get('/reminders$_hq'),
            ApiClient.get('/reports/financial$_hq'),
            ApiClient.get('/residents$_hq'),
          ]);
          if (mounted) {
            setState(() {
              _invoices = _asList(res[0]['invoices']);
              _payments = _asList(res[1]['payments']);
              _expenses = _asList(res[2]['expenses']);
              _deposits = _asList(res[3]['deposits']);
              _reminders = _asList(res[4]['reminders']);
              _financialReport = res[5];
              _residents = _asList(res[6]['residents']);
            });
          }
          break;
        case _OwnerSection.ops:
          final res = await Future.wait([
            ApiClient.get('/complaints$_hq'),
            ApiClient.get('/leaves$_hq'),
            ApiClient.get('/gate-logs$_hq'),
            ApiClient.get('/visitors$_hq'),
            ApiClient.get('/residents$_hq'),
          ]);
          if (mounted) {
            setState(() {
              _complaints = _asList(res[0]['complaints']);
              _leaves = _asList(res[1]['leaves']);
              _gateLogs = _asList(res[2]['logs']);
              _visitors = _asList(res[3]['visitors']);
              _residents = _asList(res[4]['residents']);
            });
          }
          break;
        case _OwnerSection.community:
          final noticesRes = await ApiClient.get('/notices$_hq');
          final menusRes = await ApiClient.get('/menu$_hq');
          Map<String, dynamic>? summary;
          try {
            summary = await ApiClient.get('/menu/summary?date=$_selectedMenuDate$_hqa');
          } catch (_) {}
          final resRes = await ApiClient.get('/residents$_hq');
          final invRes = await ApiClient.get('/invoices$_hq');
          if (mounted) {
            final allMenus = _asList(menusRes['allMenus'] ?? menusRes['menus']);
            final current = menusRes['menu'] is Map<String, dynamic> ? menusRes['menu'] as Map<String, dynamic> : null;
            setState(() {
              _notices = _asList(noticesRes['notices']);
              _menus = allMenus.isNotEmpty ? allMenus : (current != null ? [current] : []);
              _menuSummary = summary;
              _residents = _asList(resRes['residents']);
              _invoices = _asList(invRes['invoices']);
            });
          }
          break;
        case _OwnerSection.subscription:
          final sub = await ApiClient.get('/subscription');
          if (mounted) setState(() => _subscription = sub);
          break;
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _go(_OwnerSection sec) {
    Navigator.of(context).maybePop();
    setState(() => _section = sec);
    _loadSection(sec);
  }

  int get _bottomNavIndex {
    switch (_section) {
      case _OwnerSection.dashboard:
        return 0;
      case _OwnerSection.hostels:
        return 1;
      case _OwnerSection.bedMap:
        return 2;
      case _OwnerSection.billing:
        return 3;
      default:
        return 4;
    }
  }

  String get _currentPlanLabel {
    final org = _subscription?['organisation'] as Map<String, dynamic>?;
    final planObj = org?['planId'] is Map ? org!['planId'] as Map : null;
    final plan = (planObj?['name'] ?? widget.session.org?.planName ?? 'Trial').toString();
    return '$plan Plan';
  }

  int get _bedUsed {
    final usage = _subscription?['usage'] as Map<String, dynamic>?;
    return (usage?['bedsCount'] as num?)?.toInt() ?? 0;
  }

  int get _bedLimit {
    final usage = _subscription?['usage'] as Map<String, dynamic>?;
    return (usage?['effectiveBedLimit'] as num?)?.toInt() ?? 50;
  }

  @override
  Widget build(BuildContext context) {
    final orgName = widget.session.org?.name ?? 'HostelFlow';
    final orgStatus = (_subscription?['organisation']?['subscriptionStatus'] ?? widget.session.org?.subscriptionStatus ?? 'active')
        .toString()
        .toUpperCase();

    return Scaffold(
      key: _scaffoldKey,
      backgroundColor: HfColors.bg,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.menu_rounded),
          onPressed: () => _scaffoldKey.currentState?.openDrawer(),
        ),
        titleSpacing: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _section.label,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: HfColors.textPrimary),
            ),
            Text(
              '$orgName · $orgStatus',
              style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
        actions: [
          if (_hostels.isNotEmpty)
            Container(
              margin: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
              padding: const EdgeInsets.symmetric(horizontal: 8),
              decoration: BoxDecoration(
                border: Border.all(color: HfColors.borderStrong),
                borderRadius: BorderRadius.circular(8),
                color: HfColors.card,
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  value: _selectedHostelId ?? '',
                  isDense: true,
                  style: const TextStyle(fontSize: 12, color: HfColors.textPrimary, fontWeight: FontWeight.w500),
                  items: [
                    const DropdownMenuItem(
                      value: '',
                      child: Text('All Hostels', overflow: TextOverflow.ellipsis),
                    ),
                    ..._hostels.map((h) {
                      final id = h['_id'].toString();
                      final code = h['code']?.toString() ?? '';
                      return DropdownMenuItem(
                        value: id,
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 110),
                          child: Text(
                            code.isNotEmpty ? '${h['name']} ($code)' : (h['name'] ?? 'Hostel').toString(),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      );
                    }),
                  ],
                  onChanged: (val) {
                    setState(() => _selectedHostelId = (val == null || val.isEmpty) ? null : val);
                    _loadSection(_section);
                  },
                ),
              ),
            ),
          IconButton(
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh_rounded, size: 20),
            onPressed: () => _loadSection(_section),
          ),
        ],
        bottom: const PreferredSize(
          preferredSize: Size.fromHeight(1),
          child: Divider(height: 1, color: HfColors.border),
        ),
      ),
      drawer: _buildDrawer(),
      body: Column(
        children: [
          if (_banner != null)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              color: _bannerIsError ? HfColors.dangerBg : HfColors.successBg,
              child: Row(
                children: [
                  Icon(
                    _bannerIsError ? Icons.error_outline : Icons.check_circle_outline,
                    size: 16,
                    color: _bannerIsError ? HfColors.danger : HfColors.success,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _banner!,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: _bannerIsError ? HfColors.danger : HfColors.success,
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 16),
                    visualDensity: VisualDensity.compact,
                    onPressed: () => setState(() => _banner = null),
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
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.error_outline, color: HfColors.danger, size: 36),
                              const SizedBox(height: 10),
                              Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: HfColors.danger)),
                              const SizedBox(height: 12),
                              FilledButton(onPressed: () => _loadSection(_section), child: const Text('Retry')),
                            ],
                          ),
                        ),
                      )
                    : RefreshIndicator(
                        onRefresh: () => _loadSection(_section),
                        child: _buildCurrentBody(),
                      ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _bottomNavIndex,
        onDestinationSelected: (i) {
          switch (i) {
            case 0:
              setState(() => _section = _OwnerSection.dashboard);
              _loadSection(_section);
              break;
            case 1:
              setState(() => _section = _OwnerSection.hostels);
              _loadSection(_section);
              break;
            case 2:
              setState(() => _section = _OwnerSection.bedMap);
              _loadSection(_section);
              break;
            case 3:
              setState(() => _section = _OwnerSection.billing);
              _loadSection(_section);
              break;
            case 4:
              _scaffoldKey.currentState?.openDrawer();
              break;
          }
        },
        destinations: const [
          NavigationDestination(icon: Icon(Icons.dashboard_outlined), label: 'Dashboard'),
          NavigationDestination(icon: Icon(Icons.apartment_outlined), label: 'Hostels'),
          NavigationDestination(icon: Icon(Icons.bed_outlined), label: 'Bed Map'),
          NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'Billing'),
          NavigationDestination(icon: Icon(Icons.menu_rounded), label: 'More'),
        ],
      ),
    );
  }

  Widget _buildDrawer() {
    final pct = _bedLimit > 0 ? (_bedUsed / _bedLimit).clamp(0.0, 1.0) : 0.0;
    return Drawer(
      backgroundColor: HfColors.sidebarBg,
      child: SafeArea(
        child: Column(
          children: [
            // Brand header
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
              child: Row(
                children: [
                  Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: HfColors.primary,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(Icons.apartment_rounded, color: Colors.white, size: 19),
                  ),
                  const SizedBox(width: 10),
                  const Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('HostelFlow', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 15)),
                      Text(
                        'SAAS RELEASE 1',
                        style: TextStyle(color: HfColors.sidebarMuted, fontSize: 10, fontWeight: FontWeight.w600, letterSpacing: 0.6),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const Divider(color: HfColors.sidebarBorder, height: 1),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                children: _OwnerSection.values.map((s) {
                  final active = _section == s;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 3),
                    child: ListTile(
                      dense: true,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                      tileColor: active ? HfColors.primary : Colors.transparent,
                      leading: Icon(s.icon, size: 19, color: active ? Colors.white : HfColors.sidebarMuted),
                      title: Text(
                        s.label,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                          color: active ? Colors.white : HfColors.sidebarText,
                        ),
                      ),
                      onTap: () => _go(s),
                    ),
                  );
                }).toList(),
              ),
            ),
            // Plan usage card (clickable -> Subscription)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => _go(_OwnerSection.subscription),
                child: Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: HfColors.sidebarBorder,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFF334155)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(_currentPlanLabel, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600)),
                          Text('$_bedUsed/$_bedLimit beds', style: const TextStyle(color: HfColors.sidebarMuted, fontSize: 11)),
                        ],
                      ),
                      const SizedBox(height: 6),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: LinearProgressIndicator(
                          value: pct,
                          minHeight: 5,
                          backgroundColor: const Color(0xFF334155),
                          valueColor: const AlwaysStoppedAnimation(HfColors.primary),
                        ),
                      ),
                      const SizedBox(height: 6),
                      const Text(
                        'Manage / Upgrade Plan →',
                        style: TextStyle(color: Color(0xFFA5B4FC), fontSize: 11, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const Divider(color: HfColors.sidebarBorder, height: 1),
            ListTile(
              dense: true,
              title: Text(
                widget.session.user.name,
                style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w600),
              ),
              subtitle: Text(
                widget.session.user.role.toUpperCase(),
                style: const TextStyle(color: HfColors.sidebarMuted, fontSize: 10, fontWeight: FontWeight.w600),
              ),
              trailing: IconButton(
                tooltip: 'Sign Out',
                icon: const Icon(Icons.logout_rounded, color: HfColors.sidebarMuted, size: 19),
                onPressed: widget.onSignOut,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildCurrentBody() {
    switch (_section) {
      case _OwnerSection.dashboard:
        return _buildDashboard();
      case _OwnerSection.hostels:
        return _buildHostels();
      case _OwnerSection.staff:
        return _buildStaff();
      case _OwnerSection.bedMap:
        return _buildBedMap();
      case _OwnerSection.residents:
        return _buildResidentsAndLeads();
      case _OwnerSection.billing:
        return _buildBilling();
      case _OwnerSection.ops:
        return _buildOps();
      case _OwnerSection.community:
        return _buildCommunity();
      case _OwnerSection.subscription:
        return _buildSubscription();
    }
  }

  // ==================== 1. DASHBOARD ====================
  Widget _buildDashboard() {
    final occ = _dashboard?['occupancy'] as Map<String, dynamic>? ?? {};
    final fin = _dashboard?['finance'] as Map<String, dynamic>? ?? _dashboard?['financials'] as Map<String, dynamic>? ?? {};
    final ops = _dashboard?['operations'] as Map<String, dynamic>? ?? {};
    final recentPayments = _asList(_dashboard?['recentPayments']);
    final recentGate = _asList(_dashboard?['recentLogs'] ?? _dashboard?['recentGateLogs']);
    final rawExpensesByCat = _dashboard?['expensesByCategory'];
    final expenseEntries = rawExpensesByCat is Map
        ? rawExpensesByCat.entries
            .map((e) => MapEntry(e.key.toString(), (e.value as num?) ?? 0))
            .toList()
        : _asList(rawExpensesByCat)
            .map((e) => MapEntry(
                  (e['_id'] ?? e['category'] ?? 'Other').toString(),
                  (e['totalPaise'] as num?) ?? (e['amountPaise'] as num?) ?? 0,
                ))
            .toList();

    final totalBeds = (occ['totalBeds'] as num?)?.toInt() ?? 0;
    final occupiedBeds = (occ['occupiedBeds'] as num?)?.toInt() ?? (occ['occupied'] as num?)?.toInt() ?? 0;
    final vacantBeds = (occ['vacantBeds'] as num?)?.toInt() ?? (occ['vacant'] as num?)?.toInt() ?? 0;
    final onNotice = (occ['onNoticeBeds'] as num?)?.toInt() ?? (occ['onNotice'] as num?)?.toInt() ?? 0;
    final occPct = (occ['occupancyRate'] as num?)?.round() ??
        (occ['ratePct'] as num?)?.round() ??
        (totalBeds > 0 ? ((occupiedBeds * 100) / totalBeds).round() : 0);

    final collectedPaise = (fin['totalCollectedPaise'] as num?) ?? (fin['collectedPaise'] as num?) ?? 0;
    final billedPaise = (fin['totalBilledPaise'] as num?) ?? (fin['billedPaise'] as num?) ?? 0;
    final duePaise = (fin['totalDuesPaise'] as num?) ?? (fin['pendingDuePaise'] as num?) ?? 0;
    final depositsPaise = (fin['totalDepositsHeldPaise'] as num?) ?? (fin['depositsHeldPaise'] as num?) ?? 0;
    final expensePaise = (fin['totalExpensesPaise'] as num?) ?? (fin['expensesPaise'] as num?) ?? 0;
    final netPaise = (fin['netOperatingPaise'] as num?) ?? (collectedPaise - expensePaise);
    final collRate = (fin['collectionRate'] as num?)?.round() ?? (billedPaise > 0 ? ((collectedPaise * 100) / billedPaise).round() : 0);

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // KPI Grid
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          crossAxisSpacing: 10,
          mainAxisSpacing: 10,
          childAspectRatio: 1.55,
          children: [
            _kpiCard(
              'OCCUPANCY',
              '$occPct%',
              '$occupiedBeds/$totalBeds beds · $vacantBeds vacant · $onNotice notice',
              Icons.bed_outlined,
              HfColors.primary,
              HfColors.primaryLight,
            ),
            _kpiCard(
              'RENT COLLECTED',
              formatINR(collectedPaise),
              '$collRate% of ${formatINR(billedPaise)} billed',
              Icons.currency_rupee_rounded,
              HfColors.success,
              HfColors.successBg,
            ),
            _kpiCard(
              'PENDING DUES',
              formatINR(duePaise),
              'Deposits held: ${formatINR(depositsPaise)}',
              Icons.account_balance_wallet_outlined,
              HfColors.warning,
              HfColors.warningBg,
            ),
            _kpiCard(
              'OPEN COMPLAINTS',
              '${(ops['openComplaints'] as num?)?.toInt() ?? 0}',
              '${(ops['pendingLeaves'] as num?)?.toInt() ?? 0} pending leave(s)',
              Icons.report_problem_outlined,
              HfColors.danger,
              HfColors.dangerBg,
            ),
          ],
        ),
        const SizedBox(height: 12),

        // Financial Summary (Liability Separate)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Row(
                  children: [
                    Icon(Icons.verified_user_outlined, size: 17, color: HfColors.primary),
                    SizedBox(width: 6),
                    Text('Financial Summary (Liability Separate)', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  ],
                ),
                const SizedBox(height: 10),
                _summaryRow('Total Collected (Income)', formatINR(collectedPaise), valueColor: HfColors.success),
                _summaryRow('Total Expenses', '- ${formatINR(expensePaise)}', valueColor: HfColors.danger),
                const Divider(height: 16),
                _summaryRow('Net Operating Cashflow', formatINR(netPaise), bold: true),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: HfColors.bg,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: HfColors.border),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Security Deposits Held', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                            Text(
                              'Tracked strictly as a refundable liability, never counted as income.',
                              style: TextStyle(fontSize: 10, color: HfColors.textMuted),
                            ),
                          ],
                        ),
                      ),
                      Text(formatINR(depositsPaise), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Expense Breakdown
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Expense Breakdown by Category', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                const SizedBox(height: 8),
                if (expenseEntries.isEmpty)
                  const Text('No expenses recorded yet.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))
                else
                  ...expenseEntries.map((e) => _summaryRow(
                        '${e.key[0].toUpperCase()}${e.key.substring(1)}',
                        formatINR(e.value),
                      )),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Recent Payments
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Recent Payments', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                const SizedBox(height: 8),
                if (recentPayments.isEmpty)
                  const Text('No payments recorded yet.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))
                else
                  ...recentPayments.take(5).map((p) {
                    final r = p['residentId'] is Map ? p['residentId'] : null;
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text((r?['name'] ?? 'Resident').toString(), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      subtitle: Text('${p['mode'] ?? 'cash'} · ${formatDate(p['paidAt'] ?? p['createdAt'])}', style: const TextStyle(fontSize: 11)),
                      trailing: Text(formatINR(p['amountPaise'] as num?), style: const TextStyle(fontWeight: FontWeight.w700, color: HfColors.success)),
                    );
                  }),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Recent Gate Activity
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Recent Gate Activity', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                const SizedBox(height: 8),
                if (recentGate.isEmpty)
                  const Text('No gate logs recorded yet.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))
                else
                  ...recentGate.take(5).map((g) {
                    final r = g['residentId'] is Map ? g['residentId'] : null;
                    final dir = (g['direction'] ?? '').toString();
                    final isIn = dir == 'in' || dir == 'entry';
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(isIn ? Icons.login : Icons.logout, size: 18, color: isIn ? HfColors.success : HfColors.warning),
                      title: Text((r?['name'] ?? 'Resident').toString(), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      subtitle: Text(formatDateTime(g['at'] ?? g['timestamp'] ?? g['createdAt']), style: const TextStyle(fontSize: 11)),
                      trailing: buildStatusBadge(
                        isIn ? 'IN' : 'OUT',
                        fg: isIn ? HfColors.success : HfColors.warning,
                        bg: isIn ? HfColors.successBg : HfColors.warningBg,
                      ),
                    );
                  }),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _kpiCard(String label, String value, String sub, IconData icon, Color color, Color bg) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(label, style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: HfColors.textMuted)),
                ),
                Container(
                  padding: const EdgeInsets.all(5),
                  decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
                  child: Icon(icon, size: 16, color: color),
                ),
              ],
            ),
            Text(value, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: HfColors.textPrimary)),
            Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10, color: HfColors.textMuted)),
          ],
        ),
      ),
    );
  }

  Widget _summaryRow(String label, String value, {Color? valueColor, bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(fontSize: 12, fontWeight: bold ? FontWeight.w700 : FontWeight.w400, color: HfColors.textSecondary)),
          Text(value, style: TextStyle(fontSize: 13, fontWeight: bold ? FontWeight.w800 : FontWeight.w600, color: valueColor ?? HfColors.textPrimary)),
        ],
      ),
    );
  }

  // ==================== 2. HOSTELS ====================
  Widget _buildHostels() {
    final usage = _subscription?['usage'] as Map<String, dynamic>? ?? {};
    final maxHostels = (usage['hostelLimit'] as num?)?.toInt() ?? 1;
    final activeHostels = (usage['hostelsCount'] as num?)?.toInt() ?? _hostels.where((h) => h['deleted'] != true).length;
    final atLimit = usage['atHostelLimit'] == true || (maxHostels > 0 && activeHostels >= maxHostels);

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Hostels & Subscription Limits', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      const SizedBox(height: 2),
                      Text(
                        '$activeHostels active hostel(s) of ${maxHostels < 0 ? 'Unlimited' : maxHostels} allowed · $_bedUsed/${_bedLimit < 0 ? 'Unlimited' : _bedLimit} beds used',
                        style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
                      ),
                    ],
                  ),
                ),
                FilledButton.icon(
                  onPressed: atLimit ? null : () => _showHostelDialog(),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('Add Hostel'),
                ),
              ],
            ),
          ),
        ),
        if (atLimit) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: HfColors.warningBg,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: HfColors.warningBorder),
            ),
            child: Row(
              children: [
                const Icon(Icons.warning_amber_rounded, color: HfColors.warning, size: 18),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'You have reached your plan limit of $maxHostels hostel(s).',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF92400E)),
                  ),
                ),
                TextButton(
                  onPressed: () => _go(_OwnerSection.subscription),
                  child: const Text('Upgrade Plan →', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 12),
        ..._hostels.map((h) {
          final stats = h['bedStats'] as Map<String, dynamic>? ?? h['stats'] as Map<String, dynamic>? ?? {};
          final curfew = (h['curfewTime'] ?? '22:30').toString();
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Row(
                          children: [
                            Flexible(
                              child: Text((h['name'] ?? 'Hostel').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                            ),
                            const SizedBox(width: 8),
                            buildStatusBadge((h['code'] ?? '').toString(), fg: HfColors.primary, bg: HfColors.primaryLight),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.edit_outlined, size: 18),
                        onPressed: () => _showHostelDialog(existing: h),
                      ),
                      IconButton(
                        icon: const Icon(Icons.delete_outline, size: 18, color: HfColors.danger),
                        onPressed: () => _confirmDeactivateHostel(h),
                      ),
                    ],
                  ),
                  Text(
                    '${h['address'] ?? ''}, ${h['city'] ?? ''} · ${h['type'] ?? 'co-ed'} · Curfew ${_fmt12h(curfew)}',
                    style: const TextStyle(fontSize: 12, color: HfColors.textMuted),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      _miniStat('Total', '${stats['totalBeds'] ?? stats['total'] ?? 0}', HfColors.bg, HfColors.textPrimary),
                      const SizedBox(width: 6),
                      _miniStat('Occupied', '${stats['occupied'] ?? 0}', HfColors.primaryLight, HfColors.primary),
                      const SizedBox(width: 6),
                      _miniStat('Vacant', '${stats['vacant'] ?? 0}', HfColors.successBg, HfColors.success),
                      const SizedBox(width: 6),
                      _miniStat('Notice', '${stats['onNotice'] ?? stats['notice'] ?? 0}', HfColors.purpleBg, HfColors.purple),
                      const SizedBox(width: 6),
                      _miniStat('Reserved', '${stats['reserved'] ?? 0}', HfColors.warningBg, HfColors.warning),
                    ],
                  ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }

  Widget _miniStat(String label, String val, Color bg, Color fg) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 6),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
        child: Column(
          children: [
            Text(val, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: fg)),
            Text(label, style: const TextStyle(fontSize: 9, color: HfColors.textMuted)),
          ],
        ),
      ),
    );
  }

  String _fmt12h(String hhmm) {
    final parts = hhmm.split(':');
    if (parts.length != 2) return hhmm;
    final h = int.tryParse(parts[0]) ?? 0;
    final m = int.tryParse(parts[1]) ?? 0;
    final period = h >= 12 ? 'PM' : 'AM';
    final h12 = h % 12 == 0 ? 12 : h % 12;
    return '$h12:${m.toString().padLeft(2, '0')} $period';
  }

  Future<void> _showHostelDialog({Map<String, dynamic>? existing}) async {
    final nameCtrl = TextEditingController(text: existing?['name']?.toString() ?? '');
    final codeCtrl = TextEditingController(text: existing?['code']?.toString() ?? '');
    final addrCtrl = TextEditingController(text: existing?['address']?.toString() ?? '');
    final cityCtrl = TextEditingController(text: existing?['city']?.toString() ?? '');
    final rawType = existing?['type']?.toString().toLowerCase().replaceAll('-', '') ?? 'coed';
    String type = ['boys', 'girls', 'coed'].contains(rawType) ? rawType : 'coed';
    String curfew = existing?['curfewTime']?.toString() ?? '22:30';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text(existing == null ? 'Create New Hostel' : 'Edit Hostel'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Hostel Name *')),
                if (existing == null) ...[
                  const SizedBox(height: 10),
                  TextField(controller: codeCtrl, decoration: const InputDecoration(labelText: 'Code * (e.g. KTH)')),
                ],
                const SizedBox(height: 10),
                TextField(controller: addrCtrl, decoration: const InputDecoration(labelText: 'Address *')),
                const SizedBox(height: 10),
                TextField(controller: cityCtrl, decoration: const InputDecoration(labelText: 'City *')),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: ['boys', 'girls', 'coed'].contains(type) ? type : 'coed',
                  decoration: const InputDecoration(labelText: 'Type'),
                  items: const [
                    DropdownMenuItem(value: 'boys', child: Text('Boys')),
                    DropdownMenuItem(value: 'girls', child: Text('Girls')),
                    DropdownMenuItem(value: 'coed', child: Text('Co-ed')),
                  ],
                  onChanged: (v) => setS(() => type = v ?? 'coed'),
                ),
                const SizedBox(height: 10),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Curfew Time (AM/PM)', style: TextStyle(fontSize: 13)),
                  subtitle: Text(_fmt12h(curfew), style: const TextStyle(fontWeight: FontWeight.w700)),
                  trailing: const Icon(Icons.access_time_rounded),
                  onTap: () async {
                    final parts = curfew.split(':');
                    final picked = await showTimePicker(
                      context: ctx,
                      initialTime: TimeOfDay(
                        hour: int.tryParse(parts[0]) ?? 22,
                        minute: int.tryParse(parts.length > 1 ? parts[1] : '30') ?? 30,
                      ),
                    );
                    if (picked != null) {
                      setS(() => curfew = '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}');
                    }
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(existing == null ? 'Create Hostel' : 'Save')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      if (existing == null) {
        await ApiClient.post('/hostels', {
          'name': nameCtrl.text.trim(),
          'code': codeCtrl.text.trim().toUpperCase(),
          'address': addrCtrl.text.trim(),
          'city': cityCtrl.text.trim(),
          'type': type,
          'curfewTime': curfew,
        });
        _notify('Hostel created successfully.');
      } else {
        // Backend PATCH /hostels/:id uses .strict() and does not accept `code`
        await ApiClient.patch('/hostels/${existing['_id']}', {
          'name': nameCtrl.text.trim(),
          'address': addrCtrl.text.trim(),
          'city': cityCtrl.text.trim(),
          'type': type,
          'curfewTime': curfew,
        });
        _notify('Hostel updated successfully.');
      }
      await _loadSection(_OwnerSection.hostels);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _confirmDeactivateHostel(Map<String, dynamic> h) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Deactivate Hostel'),
        content: Text('Deactivate "${h['name']}"?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: HfColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Deactivate'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.delete('/hostels/${h['_id']}');
      _notify('Hostel deactivated.');
      await _bootstrap();
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  // ==================== 3. STAFF & INVITES ====================
  Widget _buildStaff() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text('Staff (${_staff.length})', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
            FilledButton.icon(
              onPressed: _showInviteStaffDialog,
              icon: const Icon(Icons.person_add_outlined, size: 16),
              label: const Text('Invite Staff'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        if (_staff.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No staff members yet.')))
        else
          ..._staff.map((s) {
            final active = s['isActive'] != false;
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: HfColors.primaryLight,
                  child: Text((s['name'] ?? 'S').toString().substring(0, 1).toUpperCase(), style: const TextStyle(color: HfColors.primary, fontWeight: FontWeight.w700)),
                ),
                title: Row(
                  children: [
                    Flexible(child: Text((s['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14))),
                    const SizedBox(width: 6),
                    buildStatusBadge(
                      (s['role'] ?? '').toString().toUpperCase(),
                      fg: HfColors.primary,
                      bg: HfColors.primaryLight,
                    ),
                  ],
                ),
                subtitle: Text('${s['phone'] ?? ''} · ${s['email'] ?? 'No email'}', style: const TextStyle(fontSize: 12)),
                trailing: TextButton(
                  onPressed: () async {
                    try {
                      await ApiClient.post('/staff/${s['_id']}/${active ? 'deactivate' : 'reactivate'}', {});
                      _notify(active ? 'Staff deactivated.' : 'Staff reactivated.');
                      await _loadSection(_OwnerSection.staff);
                    } catch (e) {
                      _notify(e.toString(), isError: true);
                    }
                  },
                  child: Text(active ? 'Deactivate' : 'Reactivate', style: TextStyle(color: active ? HfColors.danger : HfColors.success, fontSize: 12)),
                ),
              ),
            );
          }),
        const SizedBox(height: 14),
        Text('Pending Invitations (${_invitations.length})', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
        const SizedBox(height: 8),
        if (_invitations.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No pending invitations.')))
        else
          ..._invitations.map((inv) => Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  title: Text((inv['name'] ?? inv['email'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                  subtitle: Text('${inv['role']} · ${inv['phone'] ?? ''} · ${inv['status']}', style: const TextStyle(fontSize: 11)),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: 'Resend',
                        icon: const Icon(Icons.send_outlined, size: 18, color: HfColors.primary),
                        onPressed: () async {
                          try {
                            await ApiClient.post('/staff/invitations/${inv['_id']}/resend', {});
                            _notify('Invitation resent.');
                          } catch (e) {
                            _notify(e.toString(), isError: true);
                          }
                        },
                      ),
                      IconButton(
                        tooltip: 'Revoke',
                        icon: const Icon(Icons.delete_outline, size: 18, color: HfColors.danger),
                        onPressed: () async {
                          try {
                            await ApiClient.delete('/staff/invitations/${inv['_id']}');
                            _notify('Invitation revoked.');
                            await _loadSection(_OwnerSection.staff);
                          } catch (e) {
                            _notify(e.toString(), isError: true);
                          }
                        },
                      ),
                    ],
                  ),
                ),
              )),
      ],
    );
  }

  Future<void> _showInviteStaffDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final emailCtrl = TextEditingController();
    String role = 'warden';
    final selectedHostels = <String>{?_selectedHostelId};

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Invite Staff Member'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Full Name *')),
                const SizedBox(height: 10),
                TextField(controller: phoneCtrl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile Number *')),
                const SizedBox(height: 10),
                TextField(controller: emailCtrl, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email Address *')),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: role,
                  decoration: const InputDecoration(labelText: 'Role'),
                  items: const [
                    DropdownMenuItem(value: 'warden', child: Text('Warden')),
                    DropdownMenuItem(value: 'accountant', child: Text('Accountant')),
                    DropdownMenuItem(value: 'guard', child: Text('Guard')),
                  ],
                  onChanged: (v) => setS(() => role = v ?? 'warden'),
                ),
                const SizedBox(height: 10),
                const Text('Assign Hostels:', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                ..._hostels.map((h) {
                  final id = h['_id'].toString();
                  return CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: selectedHostels.contains(id),
                    title: Text((h['name'] ?? '').toString(), style: const TextStyle(fontSize: 12)),
                    onChanged: (checked) {
                      setS(() {
                        if (checked == true) {
                          selectedHostels.add(id);
                        } else {
                          selectedHostels.remove(id);
                        }
                      });
                    },
                  );
                }),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send Invite')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.post('/staff/invite', {
        'name': nameCtrl.text.trim(),
        'phone': phoneCtrl.text.trim(),
        'email': emailCtrl.text.trim(),
        'role': role,
        'hostelIds': selectedHostels.toList(),
      });
      _notify('Staff invitation sent.');
      await _loadSection(_OwnerSection.staff);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  // ==================== 4. BED MAP & ROOMS ====================
  Widget _buildBedMap() {
    final floors = _asList(_bedMap?['floors']);
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Room & Bed Management', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      Text('Create rooms, add beds, or toggle maintenance', style: TextStyle(fontSize: 11, color: HfColors.textMuted)),
                    ],
                  ),
                ),
                FilledButton.icon(
                  onPressed: () async {
                    await Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => RoomManagementScreen(
                          session: widget.session,
                          selectedHostelId: _selectedHostelId,
                        ),
                      ),
                    );
                    await _loadSection(_OwnerSection.bedMap);
                  },
                  icon: const Icon(Icons.meeting_room_outlined, size: 16),
                  label: const Text('Manage Rooms'),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        // Legend
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            buildStatusBadge('Vacant', fg: HfColors.success, bg: HfColors.successBg, border: HfColors.successBorder),
            buildStatusBadge('Occupied', fg: HfColors.primary, bg: HfColors.primaryLight, border: HfColors.primaryBorder),
            buildStatusBadge('Reserved', fg: HfColors.warning, bg: HfColors.warningBg, border: HfColors.warningBorder),
            buildStatusBadge('On Notice', fg: HfColors.purple, bg: HfColors.purpleBg, border: HfColors.purpleBorder),
            buildStatusBadge('Maintenance', fg: HfColors.textSecondary, bg: const Color(0xFFF1F5F9), border: HfColors.borderStrong),
          ],
        ),
        const SizedBox(height: 12),
        if (floors.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(20), child: Text('No rooms yet. Tap "Manage Rooms" to create rooms & beds.')))
        else
          ...floors.map((f) {
            final rooms = _asList(f['rooms']);
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text('Floor ${f['floor']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: HfColors.textSecondary)),
                ),
                ...rooms.map((r) {
                  final beds = _asList(r['beds']);
                  return Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text('Room ${r['number']} · ${r['sharing']}-sharing', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                              Text('${formatINR(r['baseRentPaise'] as num?)}/mo', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12, color: HfColors.primary)),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: beds.map((b) {
                              final st = (b['status'] ?? 'vacant').toString();
                              Color fg = HfColors.success;
                              Color bg = HfColors.successBg;
                              Color bd = HfColors.successBorder;
                              if (st == 'occupied') {
                                fg = HfColors.primary;
                                bg = HfColors.primaryLight;
                                bd = HfColors.primaryBorder;
                              } else if (st == 'reserved') {
                                fg = HfColors.warning;
                                bg = HfColors.warningBg;
                                bd = HfColors.warningBorder;
                              } else if (st == 'notice' || st == 'on_notice') {
                                fg = HfColors.purple;
                                bg = HfColors.purpleBg;
                                bd = HfColors.purpleBorder;
                              } else if (st == 'maintenance') {
                                fg = HfColors.textSecondary;
                                bg = const Color(0xFFF1F5F9);
                                bd = HfColors.borderStrong;
                              }
                              final resName = b['resident'] is Map ? b['resident']['name']?.toString() : null;
                              return InkWell(
                                borderRadius: BorderRadius.circular(8),
                                onTap: () => _showBedActionDialog(b, r),
                                child: Container(
                                  width: 82,
                                  padding: const EdgeInsets.all(8),
                                  decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8), border: Border.all(color: bd)),
                                  child: Column(
                                    children: [
                                      Text('Bed ${b['label']}', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: fg)),
                                      Text(
                                        resName ?? st.toUpperCase(),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(fontSize: 9, color: fg),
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

  Future<void> _showBedActionDialog(Map<String, dynamic> bed, Map<String, dynamic> room) async {
    final st = (bed['status'] ?? 'vacant').toString();
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Room ${room['number']} · Bed ${bed['label']}'),
        content: Text('Status: ${st.toUpperCase()}'),
        actions: [
          if (st == 'vacant' || st == 'maintenance')
            FilledButton(
              onPressed: () async {
                Navigator.pop(ctx);
                try {
                  final next = st == 'vacant' ? 'maintenance' : 'vacant';
                  await ApiClient.patch('/beds/${bed['_id']}/status', {'status': next});
                  _notify('Bed marked as $next.');
                  await _loadSection(_OwnerSection.bedMap);
                } catch (e) {
                  _notify(e.toString(), isError: true);
                }
              },
              child: Text(st == 'vacant' ? 'Mark Maintenance' : 'Mark Vacant'),
            ),
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }

  // ==================== 5. RESIDENTS & LEADS ====================
  Widget _buildResidentsAndLeads() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: [
              ChoiceChip(
                label: Text('Residents (${_residents.length})'),
                selected: _residentsTab == 0,
                onSelected: (_) => setState(() => _residentsTab = 0),
              ),
              const SizedBox(width: 8),
              ChoiceChip(
                label: Text('Enquiries (${_enquiries.length})'),
                selected: _residentsTab == 1,
                onSelected: (_) => setState(() => _residentsTab = 1),
              ),
              const Spacer(),
              if (_residentsTab == 0)
                FilledButton.icon(
                  onPressed: _showCheckInDialog,
                  icon: const Icon(Icons.person_add, size: 15),
                  label: const Text('Check-in', style: TextStyle(fontSize: 12)),
                )
              else
                FilledButton.icon(
                  onPressed: _showAddEnquiryDialog,
                  icon: const Icon(Icons.add, size: 15),
                  label: const Text('New Lead', style: TextStyle(fontSize: 12)),
                ),
            ],
          ),
        ),
        Expanded(
          child: _residentsTab == 0 ? _buildResidentsList() : _buildEnquiriesList(),
        ),
      ],
    );
  }

  Widget _buildResidentsList() {
    if (_residents.isEmpty) {
      return const Center(child: Text('No residents found.'));
    }
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _residents.length,
      itemBuilder: (_, i) {
        final r = _residents[i];
        final st = (r['status'] ?? 'active').toString();
        final room = r['roomId'] is Map ? r['roomId']['number'] : null;
        final bed = r['bedId'] is Map ? r['bedId']['label'] : null;
        return Card(
          margin: const EdgeInsets.only(bottom: 10),
          child: ListTile(
            title: Row(
              children: [
                Flexible(child: Text((r['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14))),
                const SizedBox(width: 6),
                buildStatusBadge(
                  st.toUpperCase(),
                  fg: st == 'active' ? HfColors.success : st == 'notice' ? HfColors.purple : HfColors.textMuted,
                  bg: st == 'active' ? HfColors.successBg : st == 'notice' ? HfColors.purpleBg : const Color(0xFFF1F5F9),
                ),
              ],
            ),
            subtitle: Text(
              '${r['phone'] ?? ''} · Room ${room ?? '—'} Bed ${bed ?? '—'} · Rent ${formatINR(r['monthlyRentPaise'] as num?)}',
              style: const TextStyle(fontSize: 11),
            ),
            trailing: PopupMenuButton<String>(
              onSelected: (v) => _handleResidentAction(r, v),
              itemBuilder: (_) => [
                const PopupMenuItem(value: 'kyc', child: Text('Add KYC Document')),
                const PopupMenuItem(value: 'notice', child: Text('Serve Notice')),
                const PopupMenuItem(value: 'settlement', child: Text('Settlement Preview')),
                const PopupMenuItem(value: 'moveout', child: Text('Move Out')),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _handleResidentAction(Map<String, dynamic> r, String action) async {
    final id = r['_id'].toString();
    try {
      if (action == 'kyc') {
        final refCtrl = TextEditingController();
        String docType = 'aadhaar';
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => StatefulBuilder(
            builder: (ctx, setS) => AlertDialog(
              title: Text('Add KYC · ${r['name']}'),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: docType,
                    items: const [
                      DropdownMenuItem(value: 'aadhaar', child: Text('Aadhaar')),
                      DropdownMenuItem(value: 'pan', child: Text('PAN')),
                      DropdownMenuItem(value: 'college_id', child: Text('College ID')),
                    ],
                    onChanged: (v) => setS(() => docType = v ?? 'aadhaar'),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: refCtrl, decoration: const InputDecoration(labelText: 'Document Ref / Number *')),
                ],
              ),
              actions: [
                TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save KYC')),
              ],
            ),
          ),
        );
        if (ok == true) {
          await ApiClient.post('/residents/$id/kyc', {'type': docType, 'fileRef': refCtrl.text.trim()});
          _notify('KYC document saved.');
        }
      } else if (action == 'notice') {
        await ApiClient.post('/residents/$id/notice', {
          'lastDate': DateTime.now().add(const Duration(days: 30)).toIso8601String(),
        });
        _notify('Notice period recorded.');
        await _loadSection(_OwnerSection.residents);
      } else if (action == 'settlement') {
        final res = await ApiClient.get('/residents/$id/settlement-preview');
        if (!mounted) return;
        showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text('Settlement · ${r['name']}'),
            content: Text(
              'Deposit Held: ${formatINR(res['depositHeldPaise'] as num?)}\n'
              'Unpaid Dues: ${formatINR(res['pendingDuesPaise'] as num?)}\n'
              'Refundable: ${formatINR(res['netRefundPaise'] as num?)}',
            ),
            actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close'))],
          ),
        );
      } else if (action == 'moveout') {
        final confirm = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text('Move Out ${r['name']}?'),
            content: const Text('This vacates the bed and finalizes the resident settlement.'),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: HfColors.danger),
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Confirm Move Out'),
              ),
            ],
          ),
        );
        if (confirm == true) {
          await ApiClient.post('/residents/$id/move-out', {'moveOutDate': DateTime.now().toIso8601String()});
          _notify('Resident moved out.');
          await _loadSection(_OwnerSection.residents);
        }
      }
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _showCheckInDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final rentCtrl = TextEditingController(text: '8500');
    final depCtrl = TextEditingController(text: '8500');
    final vacantBeds = <Map<String, dynamic>>[];
    for (final f in _asList(_bedMap?['floors'])) {
      for (final rm in _asList(f['rooms'])) {
        for (final bd in _asList(rm['beds'])) {
          if (bd['status'] == 'vacant') {
            vacantBeds.add({...bd, 'roomNumber': rm['number'], 'rentPaise': rm['baseRentPaise']});
          }
        }
      }
    }
    String? bedId = vacantBeds.isNotEmpty ? vacantBeds.first['_id'].toString() : null;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Check-in Resident'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Full Name *')),
                const SizedBox(height: 10),
                TextField(controller: phoneCtrl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile Number *')),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: bedId,
                  decoration: const InputDecoration(labelText: 'Vacant Bed *'),
                  items: vacantBeds.map((b) {
                    return DropdownMenuItem(
                      value: b['_id'].toString(),
                      child: Text('Room ${b['roomNumber']} · Bed ${b['label']}'),
                    );
                  }).toList(),
                  onChanged: (v) => setS(() => bedId = v),
                ),
                const SizedBox(height: 10),
                TextField(controller: rentCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Monthly Rent (₹) *')),
                const SizedBox(height: 10),
                TextField(controller: depCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Security Deposit (₹) *')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Check-in')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    if (bedId == null) {
      _notify('No vacant bed available. Create rooms first.', isError: true);
      return;
    }
    try {
      await ApiClient.post('/residents/check-in', {
        'hostelId': _selectedHostelId,
        'bedId': bedId,
        'name': nameCtrl.text.trim(),
        'phone': phoneCtrl.text.trim(),
        'monthlyRentRupees': num.tryParse(rentCtrl.text.trim()) ?? 0,
        'depositRupees': num.tryParse(depCtrl.text.trim()) ?? 0,
        'joiningDate': DateTime.now().toIso8601String(),
      });
      _notify('Resident checked in successfully.');
      await _loadSection(_OwnerSection.residents);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildEnquiriesList() {
    if (_enquiries.isEmpty) {
      return const Center(child: Text('No enquiries / leads found.'));
    }
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _enquiries.length,
      itemBuilder: (_, i) {
        final e = _enquiries[i];
        final st = (e['status'] ?? 'new').toString();
        return Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            title: Row(
              children: [
                Flexible(child: Text((e['name'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14))),
                const SizedBox(width: 6),
                buildStatusBadge(st.toUpperCase(), fg: HfColors.info, bg: HfColors.infoBg),
              ],
            ),
            subtitle: Text('${e['phone'] ?? ''} · ${e['preferredSharing'] ?? '—'} sharing · ${e['source'] ?? 'walk-in'}', style: const TextStyle(fontSize: 11)),
          ),
        );
      },
    );
  }

  Future<void> _showAddEnquiryDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final sharingCtrl = TextEditingController(text: '2');
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('New Enquiry'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Prospect Name *')),
            const SizedBox(height: 10),
            TextField(controller: phoneCtrl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile Number *')),
            const SizedBox(height: 10),
            TextField(controller: sharingCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Preferred Sharing')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save Lead')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.post('/enquiries', {
        'hostelId': _selectedHostelId,
        'name': nameCtrl.text.trim(),
        'phone': phoneCtrl.text.trim(),
        'preferredSharing': int.tryParse(sharingCtrl.text.trim()) ?? 2,
      });
      _notify('Enquiry created.');
      await _loadSection(_OwnerSection.residents);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  // ==================== 6. BILLING & RECEIPTS ====================
  Widget _buildBilling() {
    final tabs = [
      'Invoices (${_invoices.length})',
      'Payments (${_payments.length})',
      'Expenses (${_expenses.length})',
      'Deposits (${_deposits.length})',
      'Reminders (${_reminders.length})',
      'Reports',
    ];
    return Column(
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: List.generate(tabs.length, (i) {
              return Padding(
                padding: const EdgeInsets.only(right: 6),
                child: ChoiceChip(
                  label: Text(tabs[i], style: const TextStyle(fontSize: 12)),
                  selected: _billingTab == i,
                  onSelected: (_) => setState(() => _billingTab = i),
                ),
              );
            }),
          ),
        ),
        Expanded(
          child: [
            _buildInvoicesTab(),
            _buildPaymentsTab(),
            _buildExpensesTab(),
            _buildDepositsTab(),
            _buildRemindersTab(),
            _buildFinancialReportTab(),
          ][_billingTab],
        ),
      ],
    );
  }

  Widget _buildInvoicesTab() {
    // Filter invoices based on selected resident
    final filteredInvoices = _selectedResidentForBilling == null
        ? _invoices
        : _invoices.where((inv) {
            final resId = (inv['residentId'] is Map ? inv['residentId']['_id'] : inv['residentId'])?.toString();
            return resId == _selectedResidentForBilling;
          }).toList();

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Resident-wise search section
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Search by Resident', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                const SizedBox(height: 8),
                TextField(
                  onChanged: (v) {
                    setState(() {
                      _billingSearchQuery = v.toLowerCase();
                      _filteredResidentsForBilling = _residents
                          .where((r) =>
                              (r['name'] ?? '').toString().toLowerCase().contains(_billingSearchQuery) ||
                              (r['phone'] ?? '').toString().toLowerCase().contains(_billingSearchQuery))
                          .toList();
                    });
                  },
                  decoration: InputDecoration(
                    hintText: 'Name or phone...',
                    prefixIcon: const Icon(Icons.search, size: 18),
                    suffixIcon: _billingSearchQuery.isNotEmpty
                        ? IconButton(
                            icon: const Icon(Icons.clear, size: 18),
                            onPressed: () => setState(() {
                              _billingSearchQuery = '';
                              _filteredResidentsForBilling = [];
                              _selectedResidentForBilling = null;
                            }),
                          )
                        : null,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                    isDense: true,
                  ),
                ),
                if (_billingSearchQuery.isNotEmpty && _filteredResidentsForBilling.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: _filteredResidentsForBilling.map((r) {
                      final isSelected = _selectedResidentForBilling == r['_id'].toString();
                      return FilterChip(
                        label: Text('${r['name']} (${r['phone']})', style: const TextStyle(fontSize: 11)),
                        selected: isSelected,
                        onSelected: (sel) {
                          setState(() {
                            _selectedResidentForBilling = sel ? r['_id'].toString() : null;
                            _billingSearchQuery = '';
                            _filteredResidentsForBilling = [];
                          });
                        },
                      );
                    }).toList(),
                  ),
                ],
                if (_selectedResidentForBilling != null) ...[
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: HfColors.primaryLight,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Filtered: ${_residents.firstWhere((r) => r['_id'].toString() == _selectedResidentForBilling, orElse: () => {})['name'] ?? 'Unknown'}',
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
                        ),
                        InkWell(
                          onTap: () => setState(() {
                            _selectedResidentForBilling = null;
                            _billingSearchQuery = '';
                            _filteredResidentsForBilling = [];
                          }),
                          child: const Icon(Icons.close, size: 16),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: () => _runMonthlyBilling(preview: true),
              icon: const Icon(Icons.preview_outlined, size: 16),
              label: const Text('Preview Rent Run'),
            ),
            FilledButton.icon(
              onPressed: () => _runMonthlyBilling(preview: false),
              icon: const Icon(Icons.auto_awesome_outlined, size: 16),
              label: const Text('Generate Monthly'),
            ),
            OutlinedButton.icon(
              onPressed: _showRecordPaymentDialog,
              icon: const Icon(Icons.payments_outlined, size: 16),
              label: const Text('Record Payment'),
            ),
          ],
        ),
        if (_billingPreviewText != null) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: HfColors.primaryLight,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: HfColors.primaryBorder),
            ),
            child: Text(_billingPreviewText!, style: const TextStyle(fontSize: 12, color: HfColors.primaryDark)),
          ),
        ],
        const SizedBox(height: 12),
        if (filteredInvoices.isEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Text(
                _selectedResidentForBilling != null ? 'No invoices for this resident.' : 'No invoices found.',
              ),
            ),
          )
        else
          ...filteredInvoices.map((inv) {
            final st = (inv['status'] ?? 'unpaid').toString();
            final canAct = st != 'reversed' && st != 'paid' && st != 'waived';
            final r = inv['residentId'] is Map ? inv['residentId'] : null;
            return Card(
              margin: const EdgeInsets.only(bottom: 10),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text((inv['invoiceNumber'] ?? inv['number'] ?? 'INV').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                        ),
                        buildStatusBadge(
                          st.toUpperCase(),
                          fg: st == 'paid'
                              ? HfColors.success
                              : st == 'reversed'
                                  ? HfColors.textMuted
                                  : st == 'unpaid'
                                      ? HfColors.danger
                                      : HfColors.warning,
                          bg: st == 'paid'
                              ? HfColors.successBg
                              : st == 'reversed'
                                  ? const Color(0xFFF1F5F9)
                                  : st == 'unpaid'
                                      ? HfColors.dangerBg
                                      : HfColors.warningBg,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text('${r?['name'] ?? 'Resident'} · ${inv['period'] ?? ''} · ${inv['type'] ?? inv['kind'] ?? ''}', style: const TextStyle(fontSize: 12, color: HfColors.textSecondary)),
                    const SizedBox(height: 4),
                    Text(
                      'Total: ${formatINR(inv['totalPaise'] as num?)}${(inv['lateFeePaise'] as num? ?? 0) > 0 ? ' (+${formatINR(inv['lateFeePaise'] as num?)} late)' : ''} · Paid: ${formatINR(inv['paidPaise'] as num?)} · Due: ${formatDate(inv['dueAt'] ?? inv['dueDate'])}',
                      style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
                    ),
                    if (canAct) ...[
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          OutlinedButton(
                            onPressed: () => _showRecordPaymentDialog(residentId: r?['_id']?.toString()),
                            child: const Text('Pay', style: TextStyle(fontSize: 12)),
                          ),
                          const SizedBox(width: 8),
                          TextButton(
                            onPressed: () => _waiveInvoice(inv['_id'].toString()),
                            child: const Text('Waive', style: TextStyle(fontSize: 12, color: HfColors.danger)),
                          ),
                        ],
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

  Future<void> _runMonthlyBilling({required bool preview}) async {
    try {
      final res = await ApiClient.post('/invoices/generate', {
        'hostelId': _selectedHostelId,
        'period': _currentPeriod(),
        'preview': preview,
      });
      final gen = (res['generated'] as num?)?.toInt() ?? 0;
      final skipped = (res['skipped'] as num?)?.toInt() ?? 0;
      final details = (res['skipReasons'] as Map<String, dynamic>?)?.entries.map((e) => '${e.value} ${e.key}').join(', ') ?? '';
      final msg = preview
          ? 'Preview for ${_currentPeriod()}: $gen new invoice(s) would be generated${skipped > 0 ? ' ($skipped skipped${details.isNotEmpty ? ': $details' : ''})' : ''}.'
          : 'Generated $gen invoice(s) for ${_currentPeriod()}.';
      setState(() => _billingPreviewText = msg);
      if (!preview) await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _waiveInvoice(String invoiceId) async {
    try {
      await ApiClient.post('/invoices/$invoiceId/waive', {'reason': 'Owner waived via mobile'});
      _notify('Invoice waived.');
      await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _showRecordPaymentDialog({String? residentId}) async {
    final amtCtrl = TextEditingController();
    String mode = 'upi';
    String? resId = residentId ?? (_residents.isNotEmpty ? _residents.first['_id'].toString() : null);

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Record Payment (FIFO)'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: resId,
                decoration: const InputDecoration(labelText: 'Resident *'),
                items: _residents
                    .map((r) => DropdownMenuItem(value: r['_id'].toString(), child: Text((r['name'] ?? '').toString())))
                    .toList(),
                onChanged: (v) => setS(() => resId = v),
              ),
              const SizedBox(height: 10),
              TextField(controller: amtCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Amount (₹) *')),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: mode,
                decoration: const InputDecoration(labelText: 'Mode'),
                items: const [
                  DropdownMenuItem(value: 'upi', child: Text('UPI')),
                  DropdownMenuItem(value: 'cash', child: Text('Cash')),
                  DropdownMenuItem(value: 'bank_transfer', child: Text('Bank Transfer')),
                ],
                onChanged: (v) => setS(() => mode = v ?? 'upi'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Record Payment')),
          ],
        ),
      ),
    );
    if (ok != true || resId == null) return;
    try {
      await ApiClient.post('/payments', {
        'hostelId': _selectedHostelId,
        'residentId': resId,
        'amountRupees': num.tryParse(amtCtrl.text.trim()) ?? 0,
        'mode': mode,
      });
      _notify('Payment recorded successfully.');
      await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildPaymentsTab() {
    if (_payments.isEmpty) return const Center(child: Text('No payments recorded yet.'));
    
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _payments.length,
      itemBuilder: (_, i) {
        final p = _payments[i];
        final resData = p['residentId'] is Map ? p['residentId'] : null;
        final status = (p['status'] ?? 'pending').toString();
        final amount = ((p['amountPaise'] as num?) ?? 0) / 100;
        final mode = (p['mode'] ?? 'cash').toString().toUpperCase();
        final reference = (p['receiptNumber'] ?? p['_id']).toString();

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
                          Text('RCP-${reference.substring(reference.length > 8 ? reference.length - 8 : 0)}',
                              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                          Text(resData?['name'] ?? 'Unknown', style: const TextStyle(fontSize: 11, color: HfColors.textSecondary)),
                        ],
                      ),
                    ),
                    buildStatusBadge(
                      status == 'captured' ? 'CAPTURED' : status == 'reversed' ? 'REVERSED' : 'PENDING',
                      fg: status == 'captured' ? HfColors.success : status == 'reversed' ? HfColors.danger : HfColors.warning,
                      bg: status == 'captured' ? HfColors.successBg : status == 'reversed' ? HfColors.dangerBg : HfColors.warningBg,
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 14,
                  runSpacing: 8,
                  children: [
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Amount', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                        Text(formatINR(amount), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                      ],
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Mode', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                        Text(mode, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                      ],
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Date', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                        Text(formatDate(p['paidAt'] ?? p['createdAt']), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => _showPaymentReceiptDialog(p),
                        icon: const Icon(Icons.receipt, size: 14),
                        label: const Text('Receipt', style: TextStyle(fontSize: 11)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    if (status == 'captured')
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () => _reversePaymentDialog(p['_id'].toString(), resData?['name'] ?? 'Resident'),
                          icon: const Icon(Icons.undo, size: 14),
                          label: const Text('Reverse', style: TextStyle(fontSize: 11, color: HfColors.danger)),
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }
  
  Future<void> _showPaymentReceiptDialog(Map<String, dynamic> payment) async {
    final resData = payment['residentId'] is Map ? payment['residentId'] : null;
    final reference = (payment['receiptNumber'] ?? payment['_id']).toString();
    final amount = ((payment['amountPaise'] as num?) ?? 0) / 100;
    final mode = (payment['mode'] ?? 'cash').toString();
    final date = payment['paidAt'] ?? payment['createdAt'];

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Payment Receipt'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: double.maxFinite,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(border: Border.all(color: HfColors.border), borderRadius: BorderRadius.circular(8)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('PAYMENT RECEIPT', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                    const Divider(),
                    _buildReceiptRow('Receipt #', 'RCP-${reference.substring(reference.length > 8 ? reference.length - 8 : 0)}'),
                    _buildReceiptRow('Resident', resData?['name'] ?? 'Unknown'),
                    _buildReceiptRow('Payment Mode', mode.toUpperCase()),
                    _buildReceiptRow('Reference', reference.substring(0, 8)),
                    const Divider(),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text('Amount Paid', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                          Text(formatINR(amount), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14, color: HfColors.primary)),
                        ],
                      ),
                    ),
                    const Divider(),
                    _buildReceiptRow('Date', formatDateTime(date), isSmall: true),
                  ],
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => _downloadReceiptPdf(payment, resData, reference, amount, mode, date),
            child: const Text('Download PDF'),
          ),
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }
  
  Future<void> _downloadReceiptPdf(
    Map<String, dynamic> payment,
    Map<String, dynamic>? resData,
    String reference,
    double amount,
    String mode,
    dynamic date,
  ) async {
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
                    style: pw.TextStyle(fontSize: 20, fontWeight: pw.FontWeight.bold),
                  ),
                ),
                pw.SizedBox(height: 20),
                pw.Text('Receipt Details:', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                pw.SizedBox(height: 10),
                pw.Text('Receipt #: RCP-${reference.substring(reference.length > 8 ? reference.length - 8 : 0)}'),
                pw.Text('Resident: ${resData?['name'] ?? 'Unknown'}'),
                pw.Text('Payment Mode: ${mode.toUpperCase()}'),
                pw.Text('Reference: ${reference.substring(0, 8)}'),
                pw.SizedBox(height: 20),
                pw.Divider(),
                pw.SizedBox(height: 10),
                pw.Row(
                  mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                  children: [
                    pw.Text('Amount Paid:', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                    pw.Text('₹${amount.toStringAsFixed(2)}', style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold)),
                  ],
                ),
                pw.SizedBox(height: 10),
                pw.Divider(),
                pw.SizedBox(height: 20),
                pw.Text('Date: ${formatDateTime(date)}', style: pw.TextStyle(fontSize: 11)),
                pw.SizedBox(height: 40),
                pw.Text('This is an electronically generated receipt.', style: pw.TextStyle(fontSize: 9, color: PdfColors.grey600)),
              ],
            );
          },
        ),
      );
      
      await Printing.sharePdf(
        bytes: await pdf.save(),
        filename: 'receipt_${reference.substring(0, 8)}.pdf',
      );
      
      _notify('Receipt PDF shared successfully.');
    } catch (e) {
      _notify('Failed to generate PDF: ${e.toString()}', isError: true);
    }
  }
  
  Widget _buildReceiptRow(String label, String value, {bool isSmall = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: TextStyle(fontSize: isSmall ? 9 : 11, color: HfColors.textSecondary)),
          Text(value, style: TextStyle(fontSize: isSmall ? 9 : 11, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
  
  Future<void> _reversePaymentDialog(String paymentId, String residentName) async {
    final reasonCtrl = TextEditingController();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reverse Payment'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Resident: $residentName', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
              const SizedBox(height: 12),
              TextField(
                controller: reasonCtrl,
                maxLines: 2,
                decoration: const InputDecoration(labelText: 'Reason for reversal', border: OutlineInputBorder()),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: HfColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirm Reversal'),
          ),
        ],
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.post('/payments/$paymentId/reverse', {
        'reason': reasonCtrl.text.trim(),
      });
      _notify('Payment reversed successfully.');
      await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildExpensesTab() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.icon(
            onPressed: _showRecordExpenseDialog,
            icon: const Icon(Icons.add, size: 16),
            label: const Text('Record Expense'),
          ),
        ),
        const SizedBox(height: 10),
        if (_expenses.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No expenses recorded.')))
        else
          ..._expenses.map((ex) {
            final rev = ex['status'] == 'reversed';
            final hasBill = (ex['billFile']?.toString().isNotEmpty ?? false) ||
                ex['billAttachment'] != null ||
                (ex['billUrl']?.toString().isNotEmpty ?? false);
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                title: Text('${ex['category'] ?? 'Expense'} · ${formatINR(ex['amountPaise'] as num?)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                subtitle: Text('${ex['description'] ?? ''} · ${formatDate(ex['date'] ?? ex['expenseDate'] ?? ex['createdAt'])}', style: const TextStyle(fontSize: 11)),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (hasBill)
                      IconButton(
                        tooltip: 'View Bill',
                        icon: const Icon(Icons.attach_file_rounded, color: HfColors.primary, size: 18),
                        onPressed: () => _previewExpenseBill(ex['_id'].toString()),
                      ),
                    if (rev)
                      buildStatusBadge('REVERSED', fg: HfColors.textMuted, bg: const Color(0xFFF1F5F9))
                    else
                      TextButton(
                        onPressed: () async {
                          try {
                            await ApiClient.post('/expenses/${ex['_id']}/reverse', {'reason': 'Owner reversal'});
                            _notify('Expense reversed.');
                            await _loadSection(_OwnerSection.billing);
                          } catch (e) {
                            _notify(e.toString(), isError: true);
                          }
                        },
                        child: const Text('Reverse', style: TextStyle(color: HfColors.danger, fontSize: 12)),
                      ),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }

  Future<void> _previewExpenseBill(String expenseId) async {
    try {
      final uri = Uri.parse('${ApiClient.apiBase}/expenses/$expenseId/bill');
      final res = await http.get(uri, headers: {
        if (ApiClient.token != null) 'Authorization': 'Bearer ${ApiClient.token}',
      });
      if (res.statusCode != 200) {
        _notify('Could not load bill attachment (${res.statusCode})', isError: true);
        return;
      }
      final ct = (res.headers['content-type'] ?? '').toLowerCase();
      final bytes = Uint8List.fromList(res.bodyBytes);
      if (!mounted) return;
      showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Expense Bill Attachment'),
          content: ct.contains('image')
              ? Image.memory(bytes, fit: BoxFit.contain)
              : Text('Attachment loaded (${bytes.length} bytes, $ct).'),
          actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close'))],
        ),
      );
    } catch (e) {
      _notify('Could not load bill attachment: $e', isError: true);
    }
  }

  Future<void> _showRecordExpenseDialog() async {
    final descCtrl = TextEditingController();
    final amtCtrl = TextEditingController();
    String category = 'electricity';
    String? hostelId = (_selectedHostelId != null && _selectedHostelId!.isNotEmpty)
        ? _selectedHostelId
        : (_hostels.isNotEmpty ? _hostels.first['_id']?.toString() : null);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Record Expense'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (_hostels.length > 1) ...[
                DropdownButtonFormField<String>(
                  initialValue: hostelId,
                  decoration: const InputDecoration(labelText: 'Hostel *'),
                  items: _hostels
                      .map((h) => DropdownMenuItem(value: h['_id'].toString(), child: Text((h['name'] ?? '').toString())))
                      .toList(),
                  onChanged: (v) => setS(() => hostelId = v),
                ),
                const SizedBox(height: 10),
              ],
              DropdownButtonFormField<String>(
                initialValue: category,
                decoration: const InputDecoration(labelText: 'Category *'),
                items: const [
                  DropdownMenuItem(value: 'electricity', child: Text('Electricity')),
                  DropdownMenuItem(value: 'water', child: Text('Water')),
                  DropdownMenuItem(value: 'salary', child: Text('Salary')),
                  DropdownMenuItem(value: 'maintenance', child: Text('Maintenance')),
                  DropdownMenuItem(value: 'food', child: Text('Food / Groceries')),
                  DropdownMenuItem(value: 'internet', child: Text('Internet')),
                  DropdownMenuItem(value: 'rent', child: Text('Rent')),
                  DropdownMenuItem(value: 'other', child: Text('Other')),
                ],
                onChanged: (v) => setS(() => category = v ?? 'electricity'),
              ),
              const SizedBox(height: 10),
              TextField(controller: descCtrl, decoration: const InputDecoration(labelText: 'Description *')),
              const SizedBox(height: 10),
              TextField(controller: amtCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Amount (₹) *')),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    if (hostelId == null || hostelId!.isEmpty) {
      _notify('Please select a hostel first.', isError: true);
      return;
    }
    final amount = num.tryParse(amtCtrl.text.trim()) ?? 0;
    if (amount <= 0) {
      _notify('Enter a valid amount greater than 0.', isError: true);
      return;
    }
    if (descCtrl.text.trim().length < 2) {
      _notify('Description must be at least 2 characters.', isError: true);
      return;
    }
    try {
      await ApiClient.post('/expenses', {
        'hostelId': hostelId,
        'category': category,
        'description': descCtrl.text.trim(),
        'amountRupees': amount,
        'date': DateTime.now().toIso8601String(),
      });
      _notify('Expense recorded.');
      await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildDepositsTab() {
    if (_deposits.isEmpty) return const Center(child: Text('No security deposits recorded.'));

    // Separate held and settled deposits
    final heldDeposits = _deposits.where((d) => (d['status'] ?? '') != 'settled').toList();
    final settledDeposits = _deposits.where((d) => (d['status'] ?? '') == 'settled').toList();

    final totalHeld = heldDeposits.fold<num>(0, (sum, d) => sum + ((d['heldAmountPaise'] as num?) ?? (d['amountPaise'] as num?) ?? 0)) / 100;
    final totalRefunded = settledDeposits.fold<num>(0, (sum, d) => sum + ((d['refundedAmountPaise'] as num?) ?? 0)) / 100;

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Summary
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('SECURITY DEPOSITS HELD (LIABILITY)', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    Text(formatINR(totalHeld), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                    Text('(${heldDeposits.length} pending)', style: const TextStyle(fontSize: 9, color: HfColors.textSecondary)),
                  ],
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('TOTAL REFUNDED (SETTLED)', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    Text(formatINR(totalRefunded), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                    Text('(${settledDeposits.length} completed)', style: const TextStyle(fontSize: 9, color: HfColors.textSecondary)),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        // Deposits list
        ..._deposits.map((dep) {
          final resData = dep['residentId'] is Map ? dep['residentId'] : null;
          final hostelData = dep['hostelId'] is Map ? dep['hostelId'] : null;
          final status = (dep['status'] ?? 'held').toString();
          final held = ((dep['heldAmountPaise'] as num?) ?? (dep['amountPaise'] as num?) ?? 0) / 100;
          final deductions = ((dep['deductionsPaise'] as num?) ?? 0) / 100;
          final refunded = ((dep['refundedAmountPaise'] as num?) ?? 0) / 100;

          return Card(
            margin: const EdgeInsets.only(bottom: 10),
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
                            Text(resData?['name'] ?? 'Unknown', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                            Text(hostelData?['name'] ?? '', style: const TextStyle(fontSize: 10, color: HfColors.textSecondary)),
                          ],
                        ),
                      ),
                      buildStatusBadge(
                        status == 'settled' ? 'SETTLED' : 'HELD',
                        fg: status == 'settled' ? HfColors.success : HfColors.warning,
                        bg: status == 'settled' ? HfColors.successBg : HfColors.warningBg,
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 12,
                    runSpacing: 8,
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Held', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                          Text(formatINR(held), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 11)),
                        ],
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Deductions', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                          Text(
                            formatINR(deductions),
                            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 11, color: deductions > 0 ? HfColors.danger : HfColors.textPrimary),
                          ),
                        ],
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Refunded', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                          Text(
                            formatINR(refunded),
                            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 11, color: refunded > 0 ? HfColors.success : HfColors.textPrimary),
                          ),
                        ],
                      ),
                    ],
                  ),
                  if (status == 'held')
                    Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: SizedBox(
                        width: double.maxFinite,
                        child: FilledButton(
                          onPressed: () => _settleDepositDialog(dep['_id'].toString(), resData?['name'] ?? 'Resident', held),
                          child: const Text('Settle Deposit', style: TextStyle(fontSize: 12)),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          );
        }).toList(),
      ],
    );
  }

  Future<void> _settleDepositDialog(String depositId, String residentName, num totalHeld) async {
    final deductionCtrl = TextEditingController();
    final reasonCtrl = TextEditingController();

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Settle Deposit'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Resident: $residentName', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
              Text('Total Held: ${formatINR(totalHeld)}', style: const TextStyle(fontSize: 12, color: HfColors.textSecondary)),
              const SizedBox(height: 12),
              TextField(
                controller: deductionCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Deductions (₹)', border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: reasonCtrl,
                maxLines: 2,
                decoration: const InputDecoration(labelText: 'Reason (optional)', border: OutlineInputBorder()),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Settle')),
        ],
      ),
    );

    if (ok != true) return;

    try {
      await ApiClient.patch('/deposits/$depositId/settle', {
        'deductionsPaise': (num.tryParse(deductionCtrl.text.trim()) ?? 0) * 100,
        'reason': reasonCtrl.text.trim(),
      });
      _notify('Deposit settled successfully.');
      await _loadSection(_OwnerSection.billing);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildRemindersTab() {
    if (_reminders.isEmpty) return const Center(child: Text('No reminders found.'));
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _reminders.length,
      itemBuilder: (_, i) {
        final rem = _reminders[i];
        final st = (rem['status'] ?? '').toString();
        final label = st == 'queued_mock' ? 'QUEUED (MOCK)' : st.toUpperCase();
        return Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            title: Text((rem['channel'] ?? 'reminder').toString().toUpperCase(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
            subtitle: Text((rem['message'] ?? '').toString(), maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11)),
            trailing: buildStatusBadge(
              label,
              fg: st == 'sent' ? HfColors.success : HfColors.warning,
              bg: st == 'sent' ? HfColors.successBg : HfColors.warningBg,
            ),
          ),
        );
      },
    );
  }

  Widget _buildFinancialReportTab() {
    final fr = _financialReport ?? {};
    
    // Calculate metrics
    final totalBilled = ((fr['billedPaise'] as num?) ?? (fr['totalBilledPaise'] as num?) ?? 0) / 100;
    final totalCollected = ((fr['collectedPaise'] as num?) ?? (fr['totalCollectedPaise'] as num?) ?? 0) / 100;
    final pendingDues = totalBilled - totalCollected;
    final totalExpenses = ((fr['expensesPaise'] as num?) ?? (fr['totalExpensesPaise'] as num?) ?? 0) / 100;
    final netOperating = totalCollected - totalExpenses;
    
    // Group expenses by category
    final expensesByCategory = <String, num>{};
    for (final exp in _expenses) {
      final category = (exp['category'] ?? 'other').toString();
      expensesByCategory[category] = (expensesByCategory[category] ?? 0) + ((exp['amountPaise'] as num?) ?? 0) / 100;
    }
    
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Summary Cards
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Financial Summary Report', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    _buildReportMetricBox('Total Billed', formatINR(totalBilled), HfColors.primary),
                    _buildReportMetricBox('Rent Collected', formatINR(totalCollected), HfColors.success),
                    _buildReportMetricBox('Pending Dues', formatINR(pendingDues), HfColors.danger),
                    _buildReportMetricBox('Net Operating', formatINR(netOperating), HfColors.info),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        // Expenses by Category
        if (expensesByCategory.isNotEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Expenses by Category', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: expensesByCategory.entries.map((e) {
                      return _buildExpenseCategoryBox(e.key.toUpperCase(), formatINR(e.value));
                    }).toList(),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
  
  Widget _buildReportMetricBox(String label, String value, Color color) {
    return Container(
      width: 100,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: TextStyle(fontSize: 9, color: color, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          Text(value, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
  
  Widget _buildExpenseCategoryBox(String category, String amount) {
    return Container(
      width: 100,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: HfColors.primaryLight,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: HfColors.primaryBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(category, style: const TextStyle(fontSize: 9, color: HfColors.primary, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          Text(amount, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }

  // ==================== 7. OPS & GATE ====================
  Widget _buildOps() {
    final insideCount = _visitors.where((v) => v['checkOutAt'] == null).length;
    final outCount = _visitors.length - insideCount;
    return Column(
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: [
              ChoiceChip(label: Text('Complaints (${_complaints.length})'), selected: _opsTab == 0, onSelected: (_) => setState(() => _opsTab = 0)),
              const SizedBox(width: 6),
              ChoiceChip(label: Text('Leaves (${_leaves.length})'), selected: _opsTab == 1, onSelected: (_) => setState(() => _opsTab = 1)),
              const SizedBox(width: 6),
              ChoiceChip(label: Text('Gate (${_gateLogs.length})'), selected: _opsTab == 2, onSelected: (_) => setState(() => _opsTab = 2)),
              const SizedBox(width: 6),
              ChoiceChip(
                label: Text('Visitors (${_visitors.length} · $insideCount in · $outCount out)'),
                selected: _opsTab == 3,
                onSelected: (_) => setState(() => _opsTab = 3),
              ),
            ],
          ),
        ),
        Expanded(
          child: [
            _buildComplaintsTab(),
            _buildLeavesTab(),
            _buildGateTab(),
            _buildVisitorsTab(),
          ][_opsTab],
        ),
      ],
    );
  }

  Widget _buildComplaintsTab() {
    if (_complaints.isEmpty) return const Center(child: Text('No complaints logged.'));
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _complaints.length,
      itemBuilder: (_, i) {
        final c = _complaints[i];
        final st = (c['status'] ?? 'open').toString();
        final r = c['residentId'] is Map ? c['residentId'] : null;
        return Card(
          margin: const EdgeInsets.only(bottom: 10),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(child: Text((c['title'] ?? c['category'] ?? 'Complaint').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13))),
                    buildStatusBadge(
                      st.toUpperCase(),
                      fg: st == 'resolved' ? HfColors.success : HfColors.warning,
                      bg: st == 'resolved' ? HfColors.successBg : HfColors.warningBg,
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text('${r?['name'] ?? 'Resident'} · ${c['description'] ?? ''}', style: const TextStyle(fontSize: 12, color: HfColors.textSecondary)),
                if (st != 'resolved') ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      if (st == 'open')
                        OutlinedButton(
                          onPressed: () => _updateComplaint(c['_id'].toString(), 'in_progress'),
                          child: const Text('Start', style: TextStyle(fontSize: 12)),
                        ),
                      const SizedBox(width: 8),
                      FilledButton(
                        onPressed: () => _updateComplaint(c['_id'].toString(), 'resolved'),
                        child: const Text('Resolve', style: TextStyle(fontSize: 12)),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _updateComplaint(String id, String status) async {
    try {
      await ApiClient.patch('/complaints/$id/status', {'status': status, 'note': 'Updated by Owner'});
      _notify('Complaint marked $status.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildLeavesTab() {
    if (_leaves.isEmpty) return const Center(child: Text('No leave requests.'));
    return ListView.builder(
      padding: const EdgeInsets.all(14),
      itemCount: _leaves.length,
      itemBuilder: (_, i) {
        final l = _leaves[i];
        final st = (l['status'] ?? 'pending').toString();
        final r = l['residentId'] is Map ? l['residentId'] : null;
        final fromDate = formatDate(l['fromDate']);
        final toDate = formatDate(l['toDate']);
        final reason = (l['reason'] ?? '').toString();
        final guardianNotified = l['guardianNotified'] == true;
        
        return Card(
          margin: const EdgeInsets.only(bottom: 12),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Header with name and status
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text((r?['name'] ?? 'Resident').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                          if (guardianNotified)
                            const Text('Guardian Notified', style: TextStyle(fontSize: 9, color: HfColors.success, fontWeight: FontWeight.w600)),
                        ],
                      ),
                    ),
                    buildStatusBadge(
                      st == 'pending' ? 'PENDING' : st == 'approved' ? 'APPROVED' : st == 'rejected' ? 'REJECTED' : st == 'returned' ? 'RETURNED' : st == 'cancelled' ? 'CANCELLED' : st.toUpperCase(),
                      fg: st == 'approved' ? HfColors.success : st == 'pending' ? HfColors.info : st == 'rejected' ? HfColors.danger : HfColors.textSecondary,
                      bg: st == 'approved' ? HfColors.successBg : st == 'pending' ? HfColors.infoBg : st == 'rejected' ? HfColors.dangerBg : const Color(0xFFF1F5F9),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                
                // Dates and reason
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 14,
                      runSpacing: 8,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('Dates', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                            Text('$fromDate → $toDate', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: HfColors.textPrimary)),
                          ],
                        ),
                        if (reason.isNotEmpty)
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text('Reason', style: TextStyle(fontSize: 9, color: HfColors.textMuted, fontWeight: FontWeight.w600)),
                              Text(reason, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600), maxLines: 2, overflow: TextOverflow.ellipsis),
                            ],
                          ),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                
                // Actions based on status
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    if (st == 'pending') ...[
                      FilledButton(
                        onPressed: () => _approveLeaveDialog(l['_id'].toString(), r?['name'] ?? 'Resident'),
                        child: const Text('Approve', style: TextStyle(fontSize: 11)),
                      ),
                      OutlinedButton(
                        onPressed: () => _rejectLeaveDialog(l['_id'].toString(), r?['name'] ?? 'Resident'),
                        child: const Text('Reject', style: TextStyle(fontSize: 11, color: HfColors.danger)),
                      ),
                    ] else if (st == 'approved' && l['returnedAt'] == null) ...[
                      FilledButton(
                        onPressed: () => _markLeaveReturned(l['_id'].toString(), r?['name'] ?? 'Resident'),
                        child: const Text('Mark Returned', style: TextStyle(fontSize: 11)),
                      ),
                      OutlinedButton(
                        onPressed: () => _cancelLeaveDialog(l['_id'].toString(), r?['name'] ?? 'Resident'),
                        child: const Text('Cancel', style: TextStyle(fontSize: 11)),
                      ),
                    ] else if (st == 'returned') ...[
                      const SizedBox(height: 0),
                    ],
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _approveLeaveDialog(String leaveId, String residentName) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Approve Leave'),
        content: Text('Approve leave for $residentName? Guardian will be notified.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Approve')),
        ],
      ),
    );
    if (ok != true) return;
    
    try {
      await ApiClient.patch('/leaves/$leaveId/decision', {'status': 'approved'});
      _notify('Leave approved.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _rejectLeaveDialog(String leaveId, String residentName) async {
    final reasonCtrl = TextEditingController();
    
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Leave'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Reject leave for $residentName?', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
            const SizedBox(height: 12),
            TextField(
              controller: reasonCtrl,
              maxLines: 2,
              decoration: const InputDecoration(labelText: 'Rejection reason (optional)', border: OutlineInputBorder()),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: HfColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    
    try {
      await ApiClient.patch('/leaves/$leaveId/decision', {
        'status': 'rejected',
        'rejectionReason': reasonCtrl.text.trim(),
      });
      _notify('Leave rejected.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _markLeaveReturned(String leaveId, String residentName) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Mark Returned'),
        content: Text('Mark $residentName as returned from leave?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Mark Returned')),
        ],
      ),
    );
    if (ok != true) return;
    
    try {
      await ApiClient.post('/leaves/$leaveId/returned', {});
      _notify('Resident marked as returned.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _cancelLeaveDialog(String leaveId, String residentName) async {
    final reasonCtrl = TextEditingController();
    
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel Leave'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Cancel leave for $residentName?', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
            const SizedBox(height: 12),
            TextField(
              controller: reasonCtrl,
              maxLines: 2,
              decoration: const InputDecoration(labelText: 'Cancellation reason (optional)', border: OutlineInputBorder()),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: HfColors.warning),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Cancel Leave'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    
    try {
      await ApiClient.post('/leaves/$leaveId/cancel', {
        'reason': reasonCtrl.text.trim(),
      });
      _notify('Leave cancelled.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildGateTab() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Row(
          children: [
            Expanded(
              child: FilledButton.icon(
                onPressed: _scanQrGateLog,
                icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                label: const Text('Scan QR'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: _showManualGateDialog,
                icon: const Icon(Icons.edit_note_rounded, size: 18),
                label: const Text('Manual Entry'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (_gateLogs.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No gate logs yet.')))
        else
          ..._gateLogs.map((g) {
            final r = g['residentId'] is Map ? g['residentId'] : null;
            final isIn = g['direction'] == 'in';
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: Icon(isIn ? Icons.login : Icons.logout, color: isIn ? HfColors.success : HfColors.warning),
                title: Text((r?['name'] ?? 'Resident').toString(), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                subtitle: Text('${g['method'] ?? 'qr'} · ${formatDateTime(g['timestamp'] ?? g['createdAt'])}', style: const TextStyle(fontSize: 11)),
                trailing: buildStatusBadge(isIn ? 'IN' : 'OUT', fg: isIn ? HfColors.success : HfColors.warning, bg: isIn ? HfColors.successBg : HfColors.warningBg),
              ),
            );
          }),
      ],
    );
  }

  Future<void> _scanQrGateLog() async {
    final code = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Scan Resident QR Pass'),
        content: SizedBox(
          width: 280,
          height: 280,
          child: MobileScanner(
            onDetect: (cap) {
              final raw = cap.barcodes.firstOrNull?.rawValue;
              if (raw != null && raw.isNotEmpty) Navigator.pop(ctx, raw);
            },
          ),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel'))],
      ),
    );
    if (code == null || code.isEmpty) return;
    try {
      await ApiClientRoomBedHelpers.submitGateEntry(_selectedHostelId ?? '', null, code, 'in');
      _notify('Gate entry logged via QR.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Future<void> _showManualGateDialog() async {
    String? resId = _residents.isNotEmpty ? _residents.first['_id'].toString() : null;
    String direction = 'out';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Manual Gate Entry'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: resId,
                items: _residents.map((r) => DropdownMenuItem(value: r['_id'].toString(), child: Text((r['name'] ?? '').toString()))).toList(),
                onChanged: (v) => setS(() => resId = v),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: direction,
                items: const [
                  DropdownMenuItem(value: 'in', child: Text('Check IN')),
                  DropdownMenuItem(value: 'out', child: Text('Check OUT')),
                ],
                onChanged: (v) => setS(() => direction = v ?? 'out'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Log')),
          ],
        ),
      ),
    );
    if (ok != true || resId == null) return;
    try {
      await ApiClientRoomBedHelpers.submitGateEntry(_selectedHostelId ?? '', resId, null, direction);
      _notify('Gate $direction logged.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildVisitorsTab() {
    final inside = _visitors.where((v) => v['checkOutAt'] == null).length;
    final out = _visitors.length - inside;
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Row(
          children: [
            _miniStat('Total visitors', '${_visitors.length}', HfColors.card, HfColors.textPrimary),
            const SizedBox(width: 8),
            _miniStat('Currently inside', '$inside', HfColors.successBg, HfColors.success),
            const SizedBox(width: 8),
            _miniStat('Checked out', '$out', const Color(0xFFF1F5F9), HfColors.textSecondary),
          ],
        ),
        const SizedBox(height: 10),
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.icon(
            onPressed: _showVisitorCheckInDialog,
            icon: const Icon(Icons.person_add_alt_1, size: 16),
            label: const Text('Check-in Visitor'),
          ),
        ),
        const SizedBox(height: 10),
        if (_visitors.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No visitor records.')))
        else
          ..._visitors.map((v) {
            final isOut = v['checkOutAt'] != null;
            final r = v['residentId'] is Map ? v['residentId'] : null;
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                title: Text((v['name'] ?? 'Visitor').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                subtitle: Text('Visiting ${r?['name'] ?? '—'} · ${v['purpose'] ?? 'Visit'}', style: const TextStyle(fontSize: 11)),
                trailing: isOut
                    ? buildStatusBadge('CHECKED OUT', fg: HfColors.textSecondary, bg: const Color(0xFFF1F5F9))
                    : OutlinedButton(
                        onPressed: () async {
                          try {
                            await ApiClient.patch('/visitors/${v['_id']}/checkout', {});
                            _notify('Visitor checked out.');
                            await _loadSection(_OwnerSection.ops);
                          } catch (e) {
                            _notify(e.toString(), isError: true);
                          }
                        },
                        child: const Text('Check out', style: TextStyle(fontSize: 12)),
                      ),
              ),
            );
          }),
      ],
    );
  }

  Future<void> _showVisitorCheckInDialog() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final purposeCtrl = TextEditingController(text: 'Visit');
    String? resId = _residents.isNotEmpty ? _residents.first['_id'].toString() : null;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Check-in Visitor'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Visitor Name *')),
              const SizedBox(height: 10),
              TextField(controller: phoneCtrl, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Phone')),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: resId,
                decoration: const InputDecoration(labelText: 'Visiting Resident'),
                items: _residents.map((r) => DropdownMenuItem(value: r['_id'].toString(), child: Text((r['name'] ?? '').toString()))).toList(),
                onChanged: (v) => setS(() => resId = v),
              ),
              const SizedBox(height: 10),
              TextField(controller: purposeCtrl, decoration: const InputDecoration(labelText: 'Purpose')),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Check-in')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await ApiClient.post('/visitors', {
        'hostelId': _selectedHostelId,
        'name': nameCtrl.text.trim(),
        'phone': phoneCtrl.text.trim(),
        'purpose': purposeCtrl.text.trim(),
        'residentId': ?resId,
      });
      _notify('Visitor checked in.');
      await _loadSection(_OwnerSection.ops);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  // ==================== 8. NOTICES & REPORTS ====================
  Widget _buildCommunity() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
          child: Row(
            children: [
              ChoiceChip(label: Text('Notices (${_notices.length})'), selected: _communityTab == 0, onSelected: (_) => setState(() => _communityTab = 0)),
              const SizedBox(width: 6),
              ChoiceChip(label: const Text('Menu & Opt-Outs'), selected: _communityTab == 1, onSelected: (_) => setState(() => _communityTab = 1)),
              const SizedBox(width: 6),
              ChoiceChip(label: const Text('Exports'), selected: _communityTab == 2, onSelected: (_) => setState(() => _communityTab = 2)),
            ],
          ),
        ),
        Expanded(
          child: [_buildNoticesTab(), _buildMenuTab(), _buildExportsTab()][_communityTab],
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
          const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No notices published yet.')))
        else
          ..._notices.map((n) => Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  title: Text((n['title'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  subtitle: Text('${n['body'] ?? ''}\n${formatDateTime(n['createdAt'])}', style: const TextStyle(fontSize: 12)),
                  isThreeLine: true,
                ),
              )),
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
            TextField(controller: titleCtrl, decoration: const InputDecoration(labelText: 'Title *')),
            const SizedBox(height: 10),
            TextField(controller: bodyCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Message *')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Publish')),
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
      _notify('Notice published.');
      await _loadSection(_OwnerSection.community);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildMenuTab() {
    final optOuts = _menuSummary?['optOutCounts'] as Map<String, dynamic>? ?? {};
    final expected = _menuSummary?['expectedCounts'] as Map<String, dynamic>? ?? {};
    final totalEligible = (_menuSummary?['totalEligibleResidents'] as num?)?.toInt() ?? 0;
    final cutoffHour = (_menuSummary?['cutoffHour'] as num?)?.toInt() ?? 20;
    final rows = _asList(_menuSummary?['residents']);
    final currentMenu = _menus.isNotEmpty ? _menus.first : null;
    final days = _asList(currentMenu?['days']);

    String fmtHour(int h) {
      final p = h >= 12 ? 'PM' : 'AM';
      final h12 = h % 12 == 0 ? 12 : h % 12;
      return '$h12:00 $p';
    }

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Action buttons matching Web CommunityView
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            FilledButton.icon(
              onPressed: () => _showMenuEditorDialog(),
              icon: const Icon(Icons.add, size: 16),
              label: const Text('Create Menu', style: TextStyle(fontSize: 12)),
            ),
            if (currentMenu != null) ...[
              OutlinedButton.icon(
                onPressed: () => _showMenuEditorDialog(existing: currentMenu),
                icon: const Icon(Icons.edit_outlined, size: 15),
                label: const Text('Edit Current', style: TextStyle(fontSize: 12)),
              ),
              OutlinedButton.icon(
                onPressed: () => _showMenuEditorDialog(existing: currentMenu, copyToNextWeek: true),
                icon: const Icon(Icons.copy_outlined, size: 15),
                label: const Text('Copy to Next Week', style: TextStyle(fontSize: 12)),
              ),
            ],
          ],
        ),
        const SizedBox(height: 12),

        // Current Weekly Menu Card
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
                        Icon(Icons.restaurant_menu_rounded, size: 17, color: HfColors.primary),
                        SizedBox(width: 6),
                        Text('Weekly Mess Menu', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                      ],
                    ),
                    if (currentMenu?['weekStart'] != null)
                      buildStatusBadge('Week of ${currentMenu!['weekStart']}', fg: HfColors.primary, bg: HfColors.primaryLight),
                  ],
                ),
                const SizedBox(height: 10),
                if (days.isEmpty)
                  const Text('No menu published yet. Tap "Create Menu" above.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))
                else
                  ...days.map((d) {
                    String mv(dynamic v) {
                      final s = (v ?? '').toString().trim();
                      return s.isEmpty ? '—' : s;
                    }
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      decoration: BoxDecoration(
                        border: Border.all(color: HfColors.border),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                            decoration: const BoxDecoration(
                              color: HfColors.primaryLight,
                              borderRadius: BorderRadius.vertical(top: Radius.circular(9)),
                            ),
                            child: Text((d['day'] ?? '').toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: HfColors.primary)),
                          ),
                          Padding(
                            padding: const EdgeInsets.all(10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                _ownerMealRow('Breakfast', mv(d['breakfast'])),
                                const SizedBox(height: 4),
                                _ownerMealRow('Lunch', mv(d['lunch'])),
                                const SizedBox(height: 4),
                                _ownerMealRow('Dinner', mv(d['dinner'])),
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
        const SizedBox(height: 12),

        // Date-wise Meal Attendance & Opt-Out Summary (COM-2)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Expanded(
                      child: Text('Meal Attendance & Opt-Out Summary', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                    ),
                    TextButton.icon(
                      onPressed: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: DateTime.tryParse(_selectedMenuDate) ?? DateTime.now(),
                          firstDate: DateTime.now().subtract(const Duration(days: 60)),
                          lastDate: DateTime.now().add(const Duration(days: 30)),
                        );
                        if (picked != null) {
                          setState(() {
                            _selectedMenuDate =
                                '${picked.year.toString().padLeft(4, '0')}-${picked.month.toString().padLeft(2, '0')}-${picked.day.toString().padLeft(2, '0')}';
                          });
                          await _loadSection(_OwnerSection.community);
                        }
                      },
                      icon: const Icon(Icons.calendar_today_outlined, size: 14),
                      label: Text(_selectedMenuDate, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                    ),
                  ],
                ),
                Text(
                  'Eligible mess residents: $totalEligible · Cutoff: ${fmtHour(cutoffHour)} evening before',
                  style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    _miniStat('Breakfast (out: ${optOuts['breakfast'] ?? 0})', '${expected['breakfast'] ?? 0} exp', HfColors.warningBg, HfColors.warning),
                    const SizedBox(width: 6),
                    _miniStat('Lunch (out: ${optOuts['lunch'] ?? 0})', '${expected['lunch'] ?? 0} exp', HfColors.warningBg, HfColors.warning),
                    const SizedBox(width: 6),
                    _miniStat('Dinner (out: ${optOuts['dinner'] ?? 0})', '${expected['dinner'] ?? 0} exp', HfColors.warningBg, HfColors.warning),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 6,
                  children: ['all', 'breakfast', 'lunch', 'dinner'].map((m) {
                    return ChoiceChip(
                      label: Text(m[0].toUpperCase() + m.substring(1), style: const TextStyle(fontSize: 11)),
                      selected: _mealFilter == m,
                      onSelected: (_) => setState(() => _mealFilter = m),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        if (rows.isEmpty)
          const Card(child: Padding(padding: EdgeInsets.all(14), child: Text('No eligible mess residents for this filter.', style: TextStyle(fontSize: 12, color: HfColors.textMuted))))
        else
          ...rows.map((r) {
            final bOut = r['breakfast'] == 'opted_out';
            final lOut = r['lunch'] == 'opted_out';
            final dOut = r['dinner'] == 'opted_out';
            final b = bOut ? 'Opted Out' : 'Expected';
            final l = lOut ? 'Opted Out' : 'Expected';
            final d = dOut ? 'Opted Out' : 'Expected';
            return Card(
              margin: const EdgeInsets.only(bottom: 6),
              child: ListTile(
                dense: true,
                title: Text(
                  '${r['name'] ?? ''} · Room ${r['roomNumber'] ?? '—'} Bed ${r['bedLabel'] ?? '—'}',
                  style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12),
                ),
                subtitle: Text(
                  _mealFilter == 'all'
                      ? 'Breakfast: $b · Lunch: $l · Dinner: $d'
                      : '${_mealFilter[0].toUpperCase()}${_mealFilter.substring(1)}: ${_mealFilter == 'breakfast' ? b : _mealFilter == 'lunch' ? l : d}',
                  style: const TextStyle(fontSize: 11),
                ),
              ),
            );
          }),
      ],
    );
  }

  Widget _ownerMealRow(String label, String value) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 72,
          child: Text(label, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: HfColors.textMuted)),
        ),
        Expanded(child: Text(value, style: const TextStyle(fontSize: 11, color: HfColors.textPrimary))),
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
                      decoration: const InputDecoration(labelText: 'Hostel *'),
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
                    subtitle: Text(weekStart, style: const TextStyle(fontWeight: FontWeight.w700)),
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
                          Text(dayNames[i], style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12, color: HfColors.primary)),
                          const SizedBox(height: 4),
                          TextField(controller: bCtrls[i], decoration: const InputDecoration(labelText: 'Breakfast', isDense: true)),
                          const SizedBox(height: 4),
                          TextField(controller: lCtrls[i], decoration: const InputDecoration(labelText: 'Lunch', isDense: true)),
                          const SizedBox(height: 4),
                          TextField(controller: dCtrls[i], decoration: const InputDecoration(labelText: 'Dinner', isDense: true)),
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
      _notify('Please select a hostel first.', isError: true);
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
      _notify('Weekly menu saved!');
      await _loadSection(_OwnerSection.community);
    } catch (e) {
      _notify(e.toString(), isError: true);
    }
  }

  Widget _buildExportsTab() {
    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: ListTile(
            leading: const Icon(Icons.table_chart_outlined, color: HfColors.primary),
            title: const Text('Residents Occupancy CSV', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
            subtitle: const Text('Copies active & on-notice residents CSV to clipboard', style: TextStyle(fontSize: 11)),
            trailing: FilledButton(
              onPressed: () async {
                final sb = StringBuffer('Name,Phone,Status,Joining Date\n');
                for (final r in _residents) {
                  sb.writeln('"${r['name']}","${r['phone']}","${r['status']}","${formatDate(r['joiningDate'])}"');
                }
                await Clipboard.setData(ClipboardData(text: sb.toString()));
                _notify('Residents CSV copied (${_residents.length} rows).');
              },
              child: const Text('Copy CSV'),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Card(
          child: ListTile(
            leading: const Icon(Icons.receipt_long_outlined, color: HfColors.success),
            title: const Text('Invoices CSV', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
            subtitle: const Text('Copies billing invoices CSV to clipboard', style: TextStyle(fontSize: 11)),
            trailing: FilledButton(
              onPressed: () async {
                final sb = StringBuffer('Invoice,Period,Kind,Status,Total,Paid,DueDate\n');
                for (final inv in _invoices) {
                  sb.writeln('"${inv['number']}","${inv['period']}","${inv['kind']}","${inv['status']}",${((inv['totalPaise'] as num? ?? 0) / 100)},${((inv['paidPaise'] as num? ?? 0) / 100)},"${formatDate(inv['dueDate'])}"');
                }
                await Clipboard.setData(ClipboardData(text: sb.toString()));
                _notify('Invoices CSV copied (${_invoices.length} rows).');
              },
              child: const Text('Copy CSV'),
            ),
          ),
        ),
      ],
    );
  }

  // ==================== 9. SUBSCRIPTION ====================
  Widget _buildSubscription() {
    final org = _subscription?['organisation'] as Map<String, dynamic>? ?? {};
    final planObj = org['planId'] is Map ? org['planId'] as Map : null;
    final usage = _subscription?['usage'] as Map<String, dynamic>? ?? {};
    final plans = _asList(_subscription?['plans']);
    final paymentHistory = _asList(_subscription?['paymentHistory']);
    final currentPlanCode = (planObj?['code'] ?? 'trial').toString();
    final currentPlanName = (planObj?['name'] ?? 'Trial').toString();
    final maxHostels = (usage['hostelLimit'] as num?)?.toInt() ?? 1;
    final maxBeds = (usage['effectiveBedLimit'] as num?)?.toInt() ?? 50;
    final usedHostels = (usage['hostelsCount'] as num?)?.toInt() ?? 0;
    final usedBeds = (usage['bedsCount'] as num?)?.toInt() ?? 0;
    final daysRemaining = (_subscription?['daysRemaining'] as num?)?.toInt();

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('Current Plan: $currentPlanName', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                    buildStatusBadge(
                      (org['subscriptionStatus'] ?? 'active').toString().toUpperCase(),
                      fg: HfColors.primary,
                      bg: HfColors.primaryLight,
                    ),
                  ],
                ),
                if (daysRemaining != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    '$daysRemaining day(s) remaining${org['renewsAt'] != null ? ' · Renews ${formatDate(org['renewsAt'])}' : ''}',
                    style: const TextStyle(fontSize: 12, color: HfColors.textMuted),
                  ),
                ],
                const SizedBox(height: 12),
                _summaryRow('Hostels Used', '$usedHostels / ${maxHostels < 0 ? 'Unlimited' : maxHostels}'),
                LinearProgressIndicator(
                  value: maxHostels > 0 ? (usedHostels / maxHostels).clamp(0.0, 1.0) : 0.05,
                  backgroundColor: HfColors.bg,
                  valueColor: const AlwaysStoppedAnimation(HfColors.primary),
                ),
                const SizedBox(height: 10),
                _summaryRow('Beds Used', '$usedBeds / ${maxBeds < 0 ? 'Unlimited' : maxBeds}'),
                LinearProgressIndicator(
                  value: maxBeds > 0 ? (usedBeds / maxBeds).clamp(0.0, 1.0) : 0.05,
                  backgroundColor: HfColors.bg,
                  valueColor: const AlwaysStoppedAnimation(HfColors.primary),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Text('Available Plans', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
        const SizedBox(height: 8),
        ...plans.map((p) {
          final code = (p['code'] ?? '').toString();
          final isCurrent = code == currentPlanCode;
          final isCustom = p['isCustomPricing'] == true;
          final hLim = (p['hostelLimit'] as num?)?.toInt() ?? 1;
          final bLim = (p['bedLimit'] as num?)?.toInt() ?? 50;
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: BorderSide(color: isCurrent ? HfColors.primary : HfColors.border, width: isCurrent ? 1.5 : 1),
            ),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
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
                                Text((p['name'] ?? code).toString(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                if (isCurrent) ...[
                                  const SizedBox(width: 6),
                                  buildStatusBadge('CURRENT', fg: HfColors.primary, bg: HfColors.primaryLight),
                                ],
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${hLim < 0 ? 'Unlimited' : hLim} hostel(s) · ${bLim < 0 ? 'Unlimited' : bLim} beds',
                              style: const TextStyle(fontSize: 12, color: HfColors.textMuted),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            isCustom
                                ? (p['customPricingLabel'] ?? 'Custom').toString()
                                : '${formatINR(p['priceMonthlyPaise'] as num?)}/mo',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: HfColors.textPrimary),
                          ),
                          if (!isCurrent && code != 'trial' && !isCustom) ...[
                            const SizedBox(height: 6),
                            FilledButton(
                              onPressed: () async {
                                await _upgradeSubscription(p);
                              },
                              child: const Text('Upgrade', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                            ),
                          ] else if (isCurrent) ...[
                            const SizedBox(height: 6),
                            TextButton(
                              onPressed: null,
                              child: const Text('Active Plan', style: TextStyle(fontSize: 12)),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                  if (p['features'] != null || p['description'] != null) ...[
                    const SizedBox(height: 12),
                    const Divider(height: 12),
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (p['description'] != null)
                            Text(
                              p['description']?.toString() ?? '',
                              style: const TextStyle(fontSize: 12, color: HfColors.textMuted),
                            ),
                          if (p['features'] != null) ...[
                            const SizedBox(height: 6),
                            ..._asList(p['features']).map((f) {
                              final feature = (f['name'] ?? f.toString()) as String;
                              return Padding(
                                padding: const EdgeInsets.symmetric(vertical: 2),
                                child: Row(
                                  children: [
                                    const Text('• ', style: TextStyle(color: HfColors.primary, fontWeight: FontWeight.bold)),
                                    Expanded(
                                      child: Text(
                                        feature,
                                        style: const TextStyle(fontSize: 11, color: HfColors.textPrimary),
                                      ),
                                    ),
                                  ],
                                ),
                              );
                            }),
                          ],
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        }),
        if (paymentHistory.isNotEmpty) ...[
          const SizedBox(height: 20),
          const Text('Subscription Payment History', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          const SizedBox(height: 8),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: DataTable(
                  columnSpacing: 16,
                  dataRowHeight: 48,
                  headingRowHeight: 40,
                  columns: const [
                    DataColumn(label: Text('DATE', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600))),
                    DataColumn(label: Text('PLAN', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600))),
                    DataColumn(label: Text('AMOUNT', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600))),
                    DataColumn(label: Text('STATUS', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600))),
                  ],
                  rows: paymentHistory.take(10).map((payment) {
                    final date = formatDate(payment['createdAt']);
                    final plan = (payment['planName'] ?? payment['planId'] ?? 'N/A').toString();
                    final amount = formatINR(payment['amountPaise'] as num?);
                    final status = (payment['status'] ?? 'pending').toString().toUpperCase();
                    final statusColor = status == 'SUCCESS' ? HfColors.success : status == 'FAILED' ? HfColors.danger : HfColors.warning;
                    
                    return DataRow(cells: [
                      DataCell(Text(date, style: const TextStyle(fontSize: 12))),
                      DataCell(Text(plan, style: const TextStyle(fontSize: 12))),
                      DataCell(Text(amount, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600))),
                      DataCell(
                        buildStatusBadge(status, fg: statusColor, bg: statusColor.withOpacity(0.1))
                      ),
                    ]);
                  }).toList(),
                ),
              ),
            ),
          ),
          if (paymentHistory.length > 10) ...[
            const SizedBox(height: 8),
            Center(
              child: Text(
                'Showing latest 10 of ${paymentHistory.length} payments',
                style: const TextStyle(fontSize: 11, color: HfColors.textMuted),
              ),
            ),
          ],
        ],
      ],
    );
  }
}
