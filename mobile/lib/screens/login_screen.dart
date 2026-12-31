import 'package:material_ui/material_ui.dart';
import '../core/api_client.dart';
import '../core/app_theme.dart';
import '../core/models.dart';

enum _AuthMode { otp, password, signup }

class LoginScreen extends StatefulWidget {
  final void Function(SessionData session) onSignedIn;

  const LoginScreen({super.key, required this.onSignedIn});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _otpCtrl = TextEditingController();

  // Free Trial signup controllers
  final _orgNameCtrl = TextEditingController();
  final _ownerNameCtrl = TextEditingController();
  final _cityCtrl = TextEditingController();
  final _firstHostelCtrl = TextEditingController();
  final _signupPasswordCtrl = TextEditingController();

  _AuthMode _mode = _AuthMode.password;
  bool _showPassword = false;
  bool _showSignupPassword = false;
  bool _busy = false;
  String? _error;
  String? _info;
  String? _proofId;
  bool _otpSent = false;

  static const _demoRoles = [
    ('Owner', '9820011223', 'Sunrise Stays'),
    ('Warden', '9820011224', 'Kothrud Boys'),
    ('Guard', '9820011226', 'Gate & Visitors'),
    ('Resident', '9890112201', 'Aarav Sharma'),
  ];

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    _otpCtrl.dispose();
    _orgNameCtrl.dispose();
    _ownerNameCtrl.dispose();
    _cityCtrl.dispose();
    _firstHostelCtrl.dispose();
    _signupPasswordCtrl.dispose();
    super.dispose();
  }

  void _switchMode(_AuthMode mode) {
    setState(() {
      _mode = mode;
      _error = null;
      _info = null;
      _otpSent = false;
      if (mode != _AuthMode.signup) {
        _proofId = null;
      }
    });
  }

  Future<void> _requestOtp() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.length < 10) {
      setState(() => _error = 'Enter a valid 10-digit mobile number.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final path = _mode == _AuthMode.signup ? '/auth/signup/request-otp' : '/auth/request-otp';
      final body = _mode == _AuthMode.signup
          ? {'phone': phone}
          : {'phone': phone, 'purpose': 'login'};
      final res = await ApiClient.post(path, body);
      setState(() {
        _otpSent = true;
        _info = (res['message'] ?? 'OTP sent. Use 123456 in dev mode.').toString();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verifySignupOtp() async {
    final phone = _phoneCtrl.text.trim();
    final otp = _otpCtrl.text.trim();
    if (phone.length < 10 || otp.length != 6) {
      setState(() => _error = 'Enter your mobile number and 6-digit OTP.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = await ApiClient.post('/auth/signup/verify-otp', {
        'phone': phone,
        'otp': otp,
      });
      setState(() {
        _proofId = res['proofId']?.toString();
        _info = 'Mobile number verified. Complete your organisation details below.';
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _completeSignup() async {
    final proofId = _proofId;
    final phone = _phoneCtrl.text.trim();
    final orgName = _orgNameCtrl.text.trim();
    final ownerName = _ownerNameCtrl.text.trim();
    final city = _cityCtrl.text.trim();
    final firstHostelName = _firstHostelCtrl.text.trim();
    final password = _signupPasswordCtrl.text;

    if (proofId == null || proofId.isEmpty) {
      setState(() => _error = 'Verify your mobile number with OTP first.');
      return;
    }
    if (orgName.isEmpty || ownerName.isEmpty || city.isEmpty || firstHostelName.isEmpty) {
      setState(() => _error = 'Fill in organisation, owner, city, and first hostel name.');
      return;
    }
    if (password.length < 8) {
      setState(() => _error = 'Password must be at least 8 characters.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = await ApiClient.post('/auth/signup', {
        'proofId': proofId,
        'orgName': orgName,
        'ownerName': ownerName,
        'phone': phone,
        'city': city,
        'firstHostelName': firstHostelName,
        'password': password,
      });
      final jwt = (res['token'] ?? '').toString();
      final user = AuthUser.fromJson(res['user'] as Map<String, dynamic>);
      final org = res['organisation'] is Map<String, dynamic>
          ? OrganisationInfo.fromJson(res['organisation'] as Map<String, dynamic>)
          : null;
      await ApiClient.saveSession(jwt, user, org);
      widget.onSignedIn(SessionData(token: jwt, user: user, org: org));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signIn() async {
    final phone = _phoneCtrl.text.trim();
    if (phone.isEmpty) {
      setState(() => _error = 'Enter your mobile number.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      final res = _mode == _AuthMode.otp
          ? await ApiClient.post('/auth/verify-otp', {
              'phone': phone,
              'otp': _otpCtrl.text.trim(),
              'purpose': 'login',
            })
          : await ApiClient.post('/auth/login', {
              'phone': phone,
              'password': _passwordCtrl.text,
            });
      final jwt = (res['token'] ?? '').toString();
      final user = AuthUser.fromJson(res['user'] as Map<String, dynamic>);
      final org = res['organisation'] is Map<String, dynamic>
          ? OrganisationInfo.fromJson(res['organisation'] as Map<String, dynamic>)
          : null;
      await ApiClient.saveSession(jwt, user, org);
      widget.onSignedIn(SessionData(token: jwt, user: user, org: org));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _editServerUrl() async {
    final ctrl = TextEditingController(text: ApiClient.apiBase);
    final saved = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('API Server URL'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Android Emulator: http://10.0.2.2:3000/api\nReal phone (same Wi-Fi): http://<PC-IP>:3000/api',
              style: TextStyle(fontSize: 12, color: HfColors.textMuted),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              decoration: const InputDecoration(
                labelText: 'API Base URL',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctrl.text), child: const Text('Save')),
        ],
      ),
    );
    if (saved != null && saved.trim().isNotEmpty) {
      await ApiClient.setApiBase(saved);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('API URL updated to ${ApiClient.apiBase}')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: HfColors.sidebarBg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Web-matching HostelFlow Hero Header
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: const BoxDecoration(
                      color: HfColors.primary,
                      borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Row(
                              children: [
                                Container(
                                  width: 34,
                                  height: 34,
                                  decoration: BoxDecoration(
                                    color: Colors.white.withValues(alpha: 0.2),
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: const Icon(Icons.apartment_rounded, color: Colors.white, size: 20),
                                ),
                                const SizedBox(width: 10),
                                const Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'HostelFlow · Multi-Tenant SaaS',
                                      style: TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w700,
                                        fontSize: 13,
                                      ),
                                    ),
                                    Text(
                                      'SAAS RELEASE 1',
                                      style: TextStyle(
                                        color: Color(0xFFE0E7FF),
                                        fontSize: 10,
                                        fontWeight: FontWeight.w600,
                                        letterSpacing: 0.6,
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                            IconButton(
                              tooltip: 'Configure API Server URL',
                              onPressed: _editServerUrl,
                              icon: const Icon(Icons.settings_outlined, color: Colors.white70, size: 20),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                        const Text(
                          'Run every bed, rupee & gate movement from one place.',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 19,
                            fontWeight: FontWeight.w800,
                            height: 1.25,
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          'Automated billing, move-out settlements, KYC consent checks, and offline-ready gate logs.',
                          style: TextStyle(color: Color(0xFFE0E7FF), fontSize: 12),
                        ),
                      ],
                    ),
                  ),

                  // White Form Card
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: const BoxDecoration(
                      color: HfColors.card,
                      borderRadius: BorderRadius.vertical(bottom: Radius.circular(18)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        // 3-Mode Tab Bar matching web login
                        Container(
                          padding: const EdgeInsets.all(4),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF1F5F9),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Row(
                            children: [
                              _ModeTab(
                                label: 'Mobile OTP',
                                selected: _mode == _AuthMode.otp,
                                onTap: () => _switchMode(_AuthMode.otp),
                              ),
                              _ModeTab(
                                label: 'Password',
                                selected: _mode == _AuthMode.password,
                                onTap: () => _switchMode(_AuthMode.password),
                              ),
                              _ModeTab(
                                label: 'Free Trial',
                                selected: _mode == _AuthMode.signup,
                                onTap: () => _switchMode(_AuthMode.signup),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 14),

                        if (_error != null)
                          Container(
                            padding: const EdgeInsets.all(10),
                            margin: const EdgeInsets.only(bottom: 12),
                            decoration: BoxDecoration(
                              color: HfColors.dangerBg,
                              border: Border.all(color: HfColors.dangerBorder),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              _error!,
                              style: const TextStyle(color: HfColors.danger, fontSize: 12, fontWeight: FontWeight.w500),
                            ),
                          ),

                        if (_info != null)
                          Container(
                            padding: const EdgeInsets.all(10),
                            margin: const EdgeInsets.only(bottom: 12),
                            decoration: BoxDecoration(
                              color: HfColors.successBg,
                              border: Border.all(color: HfColors.successBorder),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              _info!,
                              style: const TextStyle(color: HfColors.success, fontSize: 12, fontWeight: FontWeight.w500),
                            ),
                          ),

                        if (_mode == _AuthMode.signup) ...[
                          _buildSignupForm(),
                        ] else ...[
                          TextField(
                            controller: _phoneCtrl,
                            keyboardType: TextInputType.phone,
                            decoration: const InputDecoration(
                              labelText: 'Mobile Number',
                              prefixIcon: Icon(Icons.phone_android_rounded, size: 18),
                            ),
                          ),
                          const SizedBox(height: 12),
                          if (_mode == _AuthMode.otp)
                            Row(
                              children: [
                                Expanded(
                                  child: TextField(
                                    controller: _otpCtrl,
                                    keyboardType: TextInputType.number,
                                    maxLength: 6,
                                    decoration: const InputDecoration(
                                      labelText: '6-digit OTP',
                                      counterText: '',
                                      prefixIcon: Icon(Icons.pin_outlined, size: 18),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                OutlinedButton(
                                  onPressed: _busy ? null : _requestOtp,
                                  style: OutlinedButton.styleFrom(minimumSize: const Size(100, 48)),
                                  child: Text(_otpSent ? 'Resend' : 'Send OTP'),
                                ),
                              ],
                            )
                          else
                            TextField(
                              controller: _passwordCtrl,
                              obscureText: !_showPassword,
                              decoration: InputDecoration(
                                labelText: 'Password',
                                prefixIcon: const Icon(Icons.key_outlined, size: 18),
                                suffixIcon: IconButton(
                                  tooltip: _showPassword ? 'Hide password' : 'Show password',
                                  icon: Icon(
                                    _showPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                                    size: 18,
                                  ),
                                  onPressed: () => setState(() => _showPassword = !_showPassword),
                                ),
                              ),
                            ),
                          const SizedBox(height: 16),
                          FilledButton(
                            onPressed: _busy ? null : _signIn,
                            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                            child: _busy
                                ? const SizedBox(
                                    width: 20,
                                    height: 20,
                                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                  )
                                : const Text('Sign In', style: TextStyle(fontWeight: FontWeight.w600)),
                          ),
                          const SizedBox(height: 18),
                          const Text(
                            'QUICK DEMO ACCOUNTS (Password: Demo@123 · OTP: 123456)',
                            style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: HfColors.textMuted),
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: _demoRoles.map((r) {
                              return ActionChip(
                                visualDensity: VisualDensity.compact,
                                side: const BorderSide(color: HfColors.border),
                                backgroundColor: HfColors.bg,
                                label: Text(
                                  '${r.$1} · ${r.$2}',
                                  style: const TextStyle(fontSize: 11, color: HfColors.textSecondary),
                                ),
                                onPressed: () {
                                  _phoneCtrl.text = r.$2;
                                  if (_mode == _AuthMode.otp) {
                                    _otpCtrl.text = '123456';
                                  } else {
                                    _passwordCtrl.text = 'Demo@123';
                                  }
                                  setState(() {});
                                },
                              );
                            }).toList(),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSignupForm() {
    if (_proofId == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Start your 14-day free trial. Verify your mobile number with OTP first.',
            style: TextStyle(fontSize: 12, color: HfColors.textSecondary),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _phoneCtrl,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(
              labelText: 'Owner Mobile Number *',
              prefixIcon: Icon(Icons.phone_android_rounded, size: 18),
            ),
          ),
          const SizedBox(height: 12),
          if (_otpSent) ...[
            TextField(
              controller: _otpCtrl,
              keyboardType: TextInputType.number,
              maxLength: 6,
              decoration: const InputDecoration(
                labelText: '6-digit OTP *',
                counterText: '',
                prefixIcon: Icon(Icons.pin_outlined, size: 18),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: _busy ? null : _requestOtp,
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46)),
                    child: const Text('Resend OTP'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FilledButton(
                    onPressed: _busy ? null : _verifySignupOtp,
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(46)),
                    child: _busy
                        ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                        : const Text('Verify OTP'),
                  ),
                ),
              ],
            ),
          ] else
            FilledButton(
              onPressed: _busy ? null : _requestOtp,
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
              child: _busy
                  ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                  : const Text('Send OTP'),
            ),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _orgNameCtrl,
          decoration: const InputDecoration(labelText: 'Organisation Name *'),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _ownerNameCtrl,
          decoration: const InputDecoration(labelText: 'Owner Name *'),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _cityCtrl,
          decoration: const InputDecoration(labelText: 'City *'),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _firstHostelCtrl,
          decoration: const InputDecoration(labelText: 'First Hostel Name *'),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _signupPasswordCtrl,
          obscureText: !_showSignupPassword,
          decoration: InputDecoration(
            labelText: 'Create Password (min 8 chars) *',
            suffixIcon: IconButton(
              tooltip: _showSignupPassword ? 'Hide password' : 'Show password',
              icon: Icon(
                _showSignupPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                size: 18,
              ),
              onPressed: () => setState(() => _showSignupPassword = !_showSignupPassword),
            ),
          ),
        ),
        const SizedBox(height: 14),
        FilledButton(
          onPressed: _busy ? null : _completeSignup,
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
          child: _busy
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
              : const Text('Create Org & Start 14-Day Trial', style: TextStyle(fontWeight: FontWeight.w600)),
        ),
      ],
    );
  }
}

class _ModeTab extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;

  const _ModeTab({required this.label, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            color: selected ? HfColors.card : Colors.transparent,
            borderRadius: BorderRadius.circular(8),
            boxShadow: selected
                ? const [BoxShadow(color: Color(0x14000000), blurRadius: 4, offset: Offset(0, 1))]
                : null,
          ),
          child: Text(
            label,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 12,
              fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
              color: selected ? HfColors.primary : HfColors.textMuted,
            ),
          ),
        ),
      ),
    );
  }
}
