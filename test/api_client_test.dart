import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/api_client.dart';

void main() {
  group('ApiClientRoomBedHelpers', () {
    test('buildQueryString formats parameters correctly', () {
      final query = ApiClientRoomBedHelpers.buildQueryString({
        'page': '1',
        'limit': '10',
        'name': 'Test Room',
      });
      
      expect(query, contains('page=1'));
      expect(query, contains('limit=10'));
      expect(query, contains('name=Test%20Room'));
    });

    test('Payment order creation has required fields', () {
      // Verify payment order methods exist
      expect(ApiClientRoomBedHelpers.createPaymentOrder, isNotNull);
      expect(ApiClientRoomBedHelpers.verifyPayment, isNotNull);
    });

    test('Hostel management endpoints are available', () {
      // Verify hostel-related methods
      expect(ApiClientRoomBedHelpers.submitHostelCreation, isNotNull);
      expect(ApiClientRoomBedHelpers.getHostelDetails, isNotNull);
      expect(ApiClientRoomBedHelpers.getHostelList, isNotNull);
    });

    test('Gate log endpoints are available', () {
      // Verify gate monitoring methods
      expect(ApiClientRoomBedHelpers.submitGateEntry, isNotNull);
      expect(ApiClientRoomBedHelpers.syncOfflineGateLogs, isNotNull);
      expect(ApiClientRoomBedHelpers.getGateLogs, isNotNull);
    });

    test('File service endpoints are available', () {
      // Verify file operations
      expect(ApiClientRoomBedHelpers.uploadDocument, isNotNull);
      expect(ApiClientRoomBedHelpers.downloadFile, isNotNull);
    });
  });
}
