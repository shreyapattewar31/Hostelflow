import 'package:material_ui/material_ui.dart';

/// HostelFlow Design Tokens — exact match to the Next.js + Tailwind web app.
class HfColors {
  static const Color sidebarBg = Color(0xFF0F172A); // slate-900
  static const Color sidebarBorder = Color(0xFF1E293B); // slate-800
  static const Color sidebarMuted = Color(0xFF94A3B8); // slate-400
  static const Color sidebarText = Color(0xFFE2E8F0); // slate-200

  static const Color primary = Color(0xFF4F46E5); // indigo-600
  static const Color primaryDark = Color(0xFF4338CA); // indigo-700
  static const Color primaryLight = Color(0xFFEEF2FF); // indigo-50
  static const Color primaryBorder = Color(0xFFC7D2FE); // indigo-200

  static const Color bg = Color(0xFFF8FAFC); // slate-50
  static const Color card = Color(0xFFFFFFFF); // white
  static const Color border = Color(0xFFE2E8F0); // slate-200
  static const Color borderStrong = Color(0xFFCBD5E1); // slate-300

  static const Color textPrimary = Color(0xFF0F172A); // slate-900
  static const Color textSecondary = Color(0xFF475569); // slate-600
  static const Color textMuted = Color(0xFF64748B); // slate-500

  static const Color success = Color(0xFF059669); // emerald-600
  static const Color successBg = Color(0xFFECFDF5); // emerald-50
  static const Color successBorder = Color(0xFFA7F3D0); // emerald-200

  static const Color warning = Color(0xFFD97706); // amber-600
  static const Color warningBg = Color(0xFFFFFBEB); // amber-50
  static const Color warningBorder = Color(0xFFFDE68A); // amber-200

  static const Color danger = Color(0xFFE11D48); // rose-600
  static const Color dangerBg = Color(0xFFFFF1F2); // rose-50
  static const Color dangerBorder = Color(0xFFFECDD3); // rose-200

  static const Color purple = Color(0xFF9333EA); // purple-600
  static const Color purpleBg = Color(0xFFFAF5FF); // purple-50
  static const Color purpleBorder = Color(0xFFE9D5FF); // purple-200

  static const Color info = Color(0xFF0284C7); // sky-600
  static const Color infoBg = Color(0xFFF0F9FF); // sky-50
  static const Color infoBorder = Color(0xFFBAE6FD); // sky-200
}

ThemeData buildHostelFlowTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: HfColors.primary,
    primary: HfColors.primary,
    surface: HfColors.card,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: HfColors.bg,
    appBarTheme: const AppBarTheme(
      backgroundColor: HfColors.card,
      foregroundColor: HfColors.textPrimary,
      elevation: 0,
      scrolledUnderElevation: 0.5,
      surfaceTintColor: Colors.transparent,
    ),
    cardTheme: CardThemeData(
      color: HfColors.card,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: HfColors.border),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: HfColors.card,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(color: HfColors.borderStrong),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(color: HfColors.borderStrong),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(color: HfColors.primary, width: 1.5),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: HfColors.primary,
        foregroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: HfColors.textPrimary,
        side: const BorderSide(color: HfColors.borderStrong),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: HfColors.card,
      indicatorColor: HfColors.primaryLight,
      surfaceTintColor: Colors.transparent,
      iconTheme: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.selected)) {
          return const IconThemeData(color: HfColors.primary);
        }
        return const IconThemeData(color: HfColors.textMuted);
      }),
      labelTextStyle: WidgetStateProperty.resolveWith((states) {
        return TextStyle(
          fontSize: 11,
          fontWeight: states.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500,
          color: states.contains(WidgetState.selected) ? HfColors.primary : HfColors.textMuted,
        );
      }),
    ),
  );
}

Widget buildStatusBadge(String label, {required Color fg, required Color bg, Color? border}) {
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(999),
      border: border != null ? Border.all(color: border) : null,
    ),
    child: Text(
      label,
      style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: fg),
    ),
  );
}
