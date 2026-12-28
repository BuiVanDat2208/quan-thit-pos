import 'dart:async';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'utils.dart';

/// Quản lý kết nối Socket.IO namespace `/realtime` và tham gia room `store:{storeId}`.
class SocketService {
  io.Socket? _socket;
  String? _currentStoreId;
  bool _connected = false;
  int _lastOnlineDevicesCount = 0;

  final _paymentCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _orderCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _orderCreatedCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _tableCreatedCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _inventoryCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _moneySyncCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _notificationPushCtrl =
      StreamController<Map<String, dynamic>>.broadcast();
  final _dataChangedCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _devicesOnlineCtrl = StreamController<Map<String, dynamic>>.broadcast();
  final _userPermissionsUpdatedCtrl =
      StreamController<Map<String, dynamic>>.broadcast();
  final _connCtrl = StreamController<bool>.broadcast();

  Stream<Map<String, dynamic>> get onPaymentReceived => _paymentCtrl.stream;
  Stream<Map<String, dynamic>> get paymentStream => _paymentCtrl.stream;
  Stream<Map<String, dynamic>> get onOrderUpdated => _orderCtrl.stream;
  Stream<Map<String, dynamic>> get orderCreatedStream =>
      _orderCreatedCtrl.stream;
  Stream<Map<String, dynamic>> get tableCreatedStream =>
      _tableCreatedCtrl.stream;
  Stream<Map<String, dynamic>> get onInventoryUpdated => _inventoryCtrl.stream;
  Stream<Map<String, dynamic>> get moneySyncStream => _moneySyncCtrl.stream;
  Stream<Map<String, dynamic>> get notificationPushStream =>
      _notificationPushCtrl.stream;
  Stream<Map<String, dynamic>> get dataChangedStream =>
      _dataChangedCtrl.stream;
  Stream<Map<String, dynamic>> get devicesOnlineStream =>
      _devicesOnlineCtrl.stream;
  Stream<Map<String, dynamic>> get userPermissionsUpdatedStream =>
      _userPermissionsUpdatedCtrl.stream;
  Stream<bool> get connectionStatusStream => _connCtrl.stream;
  Stream<bool> get onConnectionChanged => _connCtrl.stream;
  bool get isConnected => _socket?.connected == true;
  int get lastOnlineDevicesCount => _lastOnlineDevicesCount;

  void connect({
    required String serverUrl,
    required String accessToken,
    String? storeId,
  }) {
    disconnect();
    _currentStoreId = storeId;

    final cleanUrl = serverUrl.endsWith('/')
        ? serverUrl.substring(0, serverUrl.length - 1)
        : serverUrl;

    final opts = io.OptionBuilder()
        .setTransports(['websocket', 'polling'])
        .disableAutoConnect()
        .enableReconnection()
        .setReconnectionDelay(3000)
        .setAuth({
          'token': accessToken,
          if (storeId != null) 'storeId': storeId,
        })
        .setExtraHeaders({
          'Authorization': 'Bearer $accessToken',
          if (storeId != null) 'X-Store-Id': storeId,
        })
        .build();

    _socket = io.io('$cleanUrl/realtime', opts);

    _socket!.onConnect((_) {
      _connected = true;
      _connCtrl.add(true);
      if (_currentStoreId != null) {
        joinStore(_currentStoreId!);
      }
    });

    _socket!.onDisconnect((_) {
      _connected = false;
      _lastOnlineDevicesCount = 0;
      _connCtrl.add(false);
    });

    _socket!.onConnectError((_) {
      _connected = false;
      _connCtrl.add(false);
    });

    _socket!.on('payment.received', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _paymentCtrl.add(map);
    });

    _socket!.on('order.updated', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _orderCtrl.add(map);
    });

    _socket!.on('order.created', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _orderCreatedCtrl.add(map);
    });

    _socket!.on('table.updated', (data) {
      _dataChangedCtrl.add({'resource': 'tables', 'action': 'updated'});
    });

    _socket!.on('table.created', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _tableCreatedCtrl.add(map);
    });

    _socket!.on('inventory.updated', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _inventoryCtrl.add(map);
    });

    _socket!.on('sync.money', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _moneySyncCtrl.add(map);
    });

    _socket!.on('notification.push', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _notificationPushCtrl.add(map);
    });

    _socket!.on('data.changed', (data) {
      final map = asMap(data);
      _dataChangedCtrl.add(
        map.isNotEmpty ? map : <String, dynamic>{'entity': 'all'},
      );
    });

    _socket!.on('devices.online', (data) {
      final Map<String, dynamic> map;
      if (data is int) {
        map = <String, dynamic>{'count': data};
      } else {
        map = asMap(data);
      }
      if (map.isNotEmpty) {
        final rawDevices = map['devices'];
        final count = rawDevices is List
            ? rawDevices.length
            : asInt(
                map['count'] ?? map['onlineCount'] ?? map['total'] ?? 0,
              );
        _lastOnlineDevicesCount = count;
        _devicesOnlineCtrl.add(map);
      }
    });

    _socket!.on('session.revoked', (_) => _userPermissionsUpdatedCtrl.add({'revoked':true}));
    _socket!.on('user.permissions.updated', (data) {
      final map = asMap(data);
      if (map.isNotEmpty) _userPermissionsUpdatedCtrl.add(map);
    });

    _socket!.connect();
  }

  void joinStore(String storeId) {
    _currentStoreId = storeId;
    if (_socket != null && (isConnected || _connected)) {
      _socket!.emit('join.store', {'storeId': storeId});
      _socket!.emit('join', {'storeId': storeId, 'room': 'store:$storeId'});
      _socket!.emit('joinStore', storeId);
    }
  }

  void disconnect() {
    _socket?.dispose();
    _socket = null;
    _lastOnlineDevicesCount = 0;
    if (_connected) {
      _connected = false;
      _connCtrl.add(false);
    }
  }

  void dispose() {
    disconnect();
    _paymentCtrl.close();
    _orderCtrl.close();
    _orderCreatedCtrl.close();
    _tableCreatedCtrl.close();
    _inventoryCtrl.close();
    _moneySyncCtrl.close();
    _notificationPushCtrl.close();
    _dataChangedCtrl.close();
    _devicesOnlineCtrl.close();
    _userPermissionsUpdatedCtrl.close();
    _connCtrl.close();
  }
}
