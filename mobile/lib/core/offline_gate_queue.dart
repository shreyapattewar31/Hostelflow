import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import 'models.dart';

/// Persistent offline gate log queue (OPS-7).
/// Entries carry a unique `clientId` so batch sync is safely idempotent.
class OfflineGateQueue {
  static const String _key = 'hf_offline_gate_queue';

  static Future<List<OfflineGateEntry>> load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null || raw.isEmpty) return [];
    final list = jsonDecode(raw) as List<dynamic>;
    return list
        .whereType<Map<String, dynamic>>()
        .map(OfflineGateEntry.fromJson)
        .toList();
  }

  static Future<void> save(List<OfflineGateEntry> entries) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode(entries.map((e) => e.toJson()).toList()));
  }

  static Future<void> enqueue(OfflineGateEntry entry) async {
    final existing = await load();
    existing.add(entry);
    await save(existing);
  }

  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }
}
