import 'dart:convert';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import '../models/models.dart';
import 'utils.dart';

/// Cơ sở dữ liệu offline SQLite (sqflite) của Quan Thit POS:
/// cache sản phẩm, bàn/phòng, khách hàng, hóa đơn điện tử & hàng đợi đồng bộ đơn hàng.
class LocalDb {
  Database? _db;

  Future<Database> get database async {
    if (_db != null) return _db!;
    final dbPath = await getDatabasesPath();
    final fullPath = p.join(dbPath, 'quan_thit_offline.db');
    _db = await openDatabase(
      fullPath,
      version: 5,
      onCreate: (db, version) async {
        await db.execute('''
          CREATE TABLE products (
            id TEXT PRIMARY KEY,
            sku TEXT,
            barcode TEXT,
            name TEXT NOT NULL,
            searchKey TEXT NOT NULL,
            unit TEXT,
            price INTEGER NOT NULL,
            cost INTEGER NOT NULL,
            stock INTEGER NOT NULL DEFAULT 0,
            trackStock INTEGER NOT NULL DEFAULT 1,
            imageUrl TEXT,
            categoryId TEXT,
            rawJson TEXT NOT NULL
          )
        ''');
        await db.execute('CREATE INDEX idx_products_barcode ON products(barcode)');
        await db.execute('CREATE INDEX idx_products_search ON products(searchKey)');

        await db.execute('''
          CREATE TABLE customers (
            id TEXT PRIMARY KEY,
            phone TEXT,
            name TEXT NOT NULL,
            searchKey TEXT NOT NULL,
            points INTEGER NOT NULL DEFAULT 0,
            debt INTEGER NOT NULL DEFAULT 0,
            rawJson TEXT NOT NULL
          )
        ''');
        await db.execute('CREATE INDEX idx_customers_search ON customers(searchKey)');

        await db.execute('''
          CREATE TABLE pending_orders (
            clientId TEXT PRIMARY KEY,
            storeId TEXT,
            payloadJson TEXT NOT NULL,
            createdAt TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          )
        ''');

        await db.execute('''
          CREATE TABLE pending_customers (
            clientId TEXT PRIMARY KEY,
            payloadJson TEXT NOT NULL,
            createdAt TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          )
        ''');

        await db.execute('''
          CREATE TABLE sync_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          )
        ''');

        await db.execute('''
          CREATE TABLE notifications (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'info',
            isRead INTEGER NOT NULL DEFAULT 0,
            createdAt TEXT NOT NULL
          )
        ''');
        await db.execute(
          'CREATE INDEX idx_notifications_created ON notifications(createdAt)',
        );

        await _createV3Tables(db);
        await _createV4Tables(db);
        await _createV5Tables(db);
      },
      onUpgrade: (db, oldVersion, newVersion) async {
        if (oldVersion < 2) {
          await db.execute('''
            CREATE TABLE IF NOT EXISTS notifications (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              message TEXT NOT NULL,
              type TEXT NOT NULL DEFAULT 'info',
              isRead INTEGER NOT NULL DEFAULT 0,
              createdAt TEXT NOT NULL
            )
          ''');
          await db.execute(
            'CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(createdAt)',
          );
        }
        if (oldVersion < 3) {
          await _createV3Tables(db);
        }
        if (oldVersion < 4) {
          await _createV4Tables(db);
        }
        if (oldVersion < 5) {
          await _createV5Tables(db);
        }
      },
    );
    return _db!;
  }

  Future<void> _createV3Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS dining_tables (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        area TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'EMPTY',
        guestCount INTEGER NOT NULL DEFAULT 0,
        isTimedRoom INTEGER NOT NULL DEFAULT 0,
        hourlyRate INTEGER NOT NULL DEFAULT 0,
        roundingMinutes INTEGER NOT NULL DEFAULT 15,
        startedAt TEXT,
        itemsJson TEXT NOT NULL DEFAULT '[]',
        discount INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        customerJson TEXT,
        updatedAt TEXT NOT NULL
      )
    ''');

    await db.execute('''
      CREATE TABLE IF NOT EXISTS einvoices (
        id TEXT PRIMARY KEY,
        invoiceNo TEXT NOT NULL,
        serial TEXT NOT NULL,
        templateCode TEXT NOT NULL,
        orderId TEXT NOT NULL,
        orderCode TEXT NOT NULL,
        customerName TEXT NOT NULL,
        customerTaxCode TEXT,
        customerEmail TEXT,
        subtotal INTEGER NOT NULL,
        vatRate INTEGER NOT NULL DEFAULT 8,
        vatAmount INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'SENT_TAX',
        lookupCode TEXT NOT NULL,
        issuedAt TEXT NOT NULL
      )
    ''');
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_einvoices_issued ON einvoices(issuedAt)',
    );
  }

  Future<void> _createV4Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS local_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT UNIQUE,
        email TEXT,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'CASHIER',
        active INTEGER NOT NULL DEFAULT 1,
        createdAt TEXT NOT NULL
      )
    ''');
    await _seedLocalUsersInDb(db);
  }

  Future<void> _createV5Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS takeaway_orders (
        id TEXT PRIMARY KEY,
        payloadJson TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      )
    ''');
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_takeaway_updated ON takeaway_orders(updatedAt)',
    );
  }

  Future<void> _seedLocalUsersInDb(Database db) async {
    final count = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM local_users'),
        ) ??
        0;
    if (count > 0) return;

    final nowIso = DateTime.now().toIso8601String();
    await db.insert(
      'local_users',
      {
        'id': 'local-owner',
        'name': 'Bùi Văn Đạt (Chủ quán)',
        'phone': '0901234567',
        'email': 'admin@demo.vn',
        'password': '123456',
        'role': 'OWNER',
        'active': 1,
        'createdAt': nowIso,
      },
      conflictAlgorithm: ConflictAlgorithm.ignore,
    );
    await db.insert(
      'local_users',
      {
        'id': 'local-cashier-1',
        'name': 'Lê Thu Ngân',
        'phone': '0903333444',
        'email': 'cashier@demo.vn',
        'password': '123456',
        'role': 'CASHIER',
        'active': 1,
        'createdAt': nowIso,
      },
      conflictAlgorithm: ConflictAlgorithm.ignore,
    );
  }

  String _normalizePhone(String phone) =>
      phone.replaceAll(RegExp(r'[\s\-\.\(\)]'), '').trim();

  // ---------------- Local Users (Owner & Staff by SĐT) ----------------
  Future<void> seedLocalUsersIfEmpty() async {
    final db = await database;
    await _seedLocalUsersInDb(db);
  }

  Future<List<Map<String, dynamic>>> getLocalUsers() async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final rows = await db.query(
      'local_users',
      orderBy: "CASE WHEN role = 'OWNER' THEN 0 ELSE 1 END, createdAt ASC",
    );
    return rows.map((r) => Map<String, dynamic>.from(r)).toList();
  }

  Future<Map<String, dynamic>?> getLocalUserById(String userId) async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final rows = await db.query(
      'local_users',
      where: 'id = ?',
      whereArgs: [userId],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return Map<String, dynamic>.from(rows.first);
  }

  Future<Map<String, dynamic>?> getLocalOwner() async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final rows = await db.query(
      'local_users',
      where: 'role = ?',
      whereArgs: ['OWNER'],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return Map<String, dynamic>.from(rows.first);
  }

  Future<Map<String, dynamic>?> findLocalUserByPhoneOrEmail(
    String identifier,
  ) async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final trimmed = identifier.trim();
    if (trimmed.isEmpty) return null;
    final cleanPhone = _normalizePhone(trimmed);
    final lowerEmail = trimmed.toLowerCase();
    final rows = await db.query(
      'local_users',
      where:
          "LOWER(email) = ? OR phone = ? OR REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '.', '') = ?",
      whereArgs: [lowerEmail, trimmed, cleanPhone],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return Map<String, dynamic>.from(rows.first);
  }

  Future<Map<String, dynamic>> createLocalStaff({
    required String name,
    required String phone,
    required String password,
    String role = 'CASHIER',
  }) async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final cleanName = name.trim();
    final cleanPhone = _normalizePhone(phone);
    if (cleanName.isEmpty) {
      throw Exception('Vui lòng nhập họ tên nhân viên');
    }
    if (cleanPhone.length < 9) {
      throw Exception('Số điện thoại không hợp lệ (cần ít nhất 9 số)');
    }
    if (password.length < 6) {
      throw Exception('Mật khẩu cần ít nhất 6 ký tự');
    }

    final existing = await findLocalUserByPhoneOrEmail(cleanPhone);
    if (existing != null) {
      throw Exception('Số điện thoại $cleanPhone đã được sử dụng');
    }

    final normalizedRole =
        role.toUpperCase() == 'MANAGER' ? 'MANAGER' : 'CASHIER';
    final record = <String, dynamic>{
      'id': 'local-staff-${DateTime.now().millisecondsSinceEpoch}',
      'name': cleanName,
      'phone': cleanPhone,
      'email': '$cleanPhone@quanthit.vn',
      'password': password,
      'role': normalizedRole,
      'active': 1,
      'createdAt': DateTime.now().toIso8601String(),
    };

    await db.insert(
      'local_users',
      record,
      conflictAlgorithm: ConflictAlgorithm.abort,
    );
    return record;
  }

  Future<void> updateLocalUserPassword(
    String userId,
    String newPassword,
  ) async {
    if (newPassword.length < 6) {
      throw Exception('Mật khẩu mới cần ít nhất 6 ký tự');
    }
    final db = await database;
    await db.update(
      'local_users',
      {'password': newPassword},
      where: 'id = ?',
      whereArgs: [userId],
    );
  }

  Future<void> toggleLocalUserActive(String userId, bool active) async {
    if (userId == 'local-owner' && !active) {
      throw Exception('Không thể khóa tài khoản Chủ sở hữu');
    }
    final db = await database;
    await db.update(
      'local_users',
      {'active': active ? 1 : 0},
      where: 'id = ?',
      whereArgs: [userId],
    );
  }

  Future<void> deleteLocalUser(String userId) async {
    if (userId == 'local-owner') {
      throw Exception('Không thể xóa tài khoản Chủ sở hữu');
    }
    final db = await database;
    await db.delete(
      'local_users',
      where: 'id = ?',
      whereArgs: [userId],
    );
  }

  Future<bool> verifyOwnerPassword(String password) async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    final rows = await db.query(
      'local_users',
      where: 'role = ? AND active = 1',
      whereArgs: ['OWNER'],
    );
    return rows.any((r) => (r['password'] as String?) == password);
  }

  Future<void> changeOwnerPassword(
    String currentPassword,
    String newPassword,
  ) async {
    if (newPassword.length < 6) {
      throw Exception('Mật khẩu mới cần ít nhất 6 ký tự');
    }
    final valid = await verifyOwnerPassword(currentPassword);
    if (!valid) {
      throw Exception('Mật khẩu hiện tại không đúng');
    }
    final db = await database;
    await db.update(
      'local_users',
      {'password': newPassword},
      where: 'role = ?',
      whereArgs: ['OWNER'],
    );
  }

  // ---------------- Products ----------------
  Future<void> upsertProducts(List<Product> products) async {
    final db = await database;
    final batch = db.batch();
    for (final item in products) {
      batch.insert(
        'products',
        {
          'id': item.id,
          'sku': item.sku,
          'barcode': item.barcode,
          'name': item.name,
          'searchKey': searchKey(
              '${item.name} ${item.sku ?? ''} ${item.barcode ?? ''} ${item.categoryName ?? ''}'),
          'unit': item.unit,
          'price': item.price,
          'cost': item.cost,
          'stock': item.stock,
          'trackStock': item.trackStock ? 1 : 0,
          'imageUrl': item.imageUrl,
          'categoryId': item.categoryId,
          'rawJson': jsonEncode(item.toJson()),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<List<Product>> getProducts({String? query, int limit = 200}) async {
    final db = await database;
    final q = query == null ? '' : searchKey(query);
    final rows = q.isEmpty
        ? await db.query('products', orderBy: 'id ASC', limit: limit)
        : await db.query(
            'products',
            where: 'searchKey LIKE ?',
            whereArgs: ['%$q%'],
            orderBy: 'name ASC',
            limit: limit,
          );
    return rows.map((r) {
      final raw = jsonDecode(r['rawJson'] as String) as Map<String, dynamic>;
      return Product.fromJson(raw);
    }).toList();
  }

  Future<Product?> findProductByBarcode(String barcode) async {
    final db = await database;
    final rows = await db.query(
      'products',
      where: 'barcode = ? OR sku = ?',
      whereArgs: [barcode, barcode],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final raw = jsonDecode(rows.first['rawJson'] as String) as Map<String, dynamic>;
    return Product.fromJson(raw);
  }

  // ---------------- Customers ----------------
  Future<void> upsertCustomers(List<Customer> customers) async {
    final db = await database;
    final batch = db.batch();
    for (final c in customers) {
      batch.insert(
        'customers',
        {
          'id': c.id,
          'phone': c.phone,
          'name': c.name,
          'searchKey': searchKey('${c.name} ${c.phone ?? ''}'),
          'points': c.points,
          'debt': c.debt,
          'rawJson': jsonEncode(c.toJson()),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<List<Customer>> getCustomers({String? query, int limit = 100}) async {
    final db = await database;
    final q = query == null ? '' : searchKey(query);
    final rows = q.isEmpty
        ? await db.query('customers', orderBy: 'name ASC', limit: limit)
        : await db.query(
            'customers',
            where: 'searchKey LIKE ?',
            whereArgs: ['%$q%'],
            orderBy: 'name ASC',
            limit: limit,
          );
    return rows.map((r) {
      final raw = jsonDecode(r['rawJson'] as String) as Map<String, dynamic>;
      return Customer.fromJson(raw);
    }).toList();
  }

  // ---------------- Dining Tables / VIP Rooms ----------------
  Future<List<DiningTable>> getTables() async {
    final db = await database;
    final rows = await db.query('dining_tables', orderBy: 'id ASC');
    return rows.map(DiningTable.fromDbMap).toList();
  }

  Future<void> upsertTables(List<DiningTable> tables) async {
    final db = await database;
    final batch = db.batch();
    for (final t in tables) {
      batch.insert(
        'dining_tables',
        t.toDbMap(),
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<void> upsertTable(DiningTable table) => upsertTables([table]);

  // ---------------- E-Invoices (Nghị định 70) ----------------
  Future<List<EInvoiceRecord>> getEInvoices({int limit = 200}) async {
    final db = await database;
    final rows = await db.query(
      'einvoices',
      orderBy: 'issuedAt DESC',
      limit: limit,
    );
    return rows.map(EInvoiceRecord.fromDbMap).toList();
  }

  Future<void> upsertEInvoice(EInvoiceRecord record) async {
    final db = await database;
    await db.insert(
      'einvoices',
      record.toDbMap(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  // ---------------- Pending offline orders ----------------
  Future<void> savePendingOrder({
    required String clientId,
    required String? storeId,
    required Map<String, dynamic> payload,
  }) async {
    final db = await database;
    await db.insert(
      'pending_orders',
      {
        'clientId': clientId,
        'storeId': storeId,
        'payloadJson': jsonEncode(payload),
        'createdAt': DateTime.now().toIso8601String(),
        'synced': 0,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<List<Map<String, dynamic>>> getPendingOrders() async {
    final db = await database;
    final rows = await db.query(
      'pending_orders',
      where: 'synced = 0',
      orderBy: 'createdAt ASC',
    );
    return rows.map((r) {
      final map = jsonDecode(r['payloadJson'] as String) as Map<String, dynamic>;
      map['clientId'] = r['clientId'];
      return map;
    }).toList();
  }

  Future<void> markOrdersSynced(List<String> clientIds) async {
    if (clientIds.isEmpty) return;
    final db = await database;
    final batch = db.batch();
    for (final id in clientIds) {
      batch.delete('pending_orders', where: 'clientId = ?', whereArgs: [id]);
    }
    await batch.commit(noResult: true);
  }

  // ---------------- Pending offline customers ----------------
  Future<void> savePendingCustomer({
    required String clientId,
    required Map<String, dynamic> payload,
  }) async {
    final db = await database;
    await db.insert(
      'pending_customers',
      {
        'clientId': clientId,
        'payloadJson': jsonEncode(payload),
        'createdAt': DateTime.now().toIso8601String(),
        'synced': 0,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<List<Map<String, dynamic>>> getPendingCustomers() async {
    final db = await database;
    final rows = await db.query(
      'pending_customers',
      where: 'synced = 0',
      orderBy: 'createdAt ASC',
    );
    return rows.map((r) {
      final map = jsonDecode(r['payloadJson'] as String) as Map<String, dynamic>;
      map['clientId'] = r['clientId'];
      return map;
    }).toList();
  }

  Future<void> markCustomersSynced(List<String> clientIds) async {
    if (clientIds.isEmpty) return;
    final db = await database;
    final batch = db.batch();
    for (final id in clientIds) {
      batch.delete('pending_customers', where: 'clientId = ?', whereArgs: [id]);
    }
    await batch.commit(noResult: true);
  }

  Future<int> getPendingCount() async {
    final db = await database;
    final o = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM pending_orders WHERE synced = 0'),
        ) ??
        0;
    final c = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM pending_customers WHERE synced = 0'),
        ) ??
        0;
    return o + c;
  }

  // ---------------- Sync metadata ----------------
  Future<String?> getLastSync() async {
    final db = await database;
    final rows = await db.query('sync_meta', where: 'key = ?', whereArgs: ['lastSync']);
    if (rows.isEmpty) return null;
    return rows.first['value'] as String?;
  }

  Future<void> setLastSync(String iso) async {
    final db = await database;
    await db.insert(
      'sync_meta',
      {'key': 'lastSync', 'value': iso},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<void> clearAll() async {
    final db = await database;
    await db.delete('products');
    await db.delete('customers');
    await db.delete('pending_orders');
    await db.delete('pending_customers');
    await db.delete('sync_meta');
    await db.delete('notifications');
    await db.delete('dining_tables');
    await db.delete('einvoices');
    await db.delete('takeaway_orders');
  }

  // ---------------- Active Takeaway Orders ----------------
  Future<List<Order>> getTakeawayOrders() async {
    final db = await database;
    final rows = await db.query(
      'takeaway_orders',
      orderBy: 'updatedAt DESC',
    );
    return rows.map((r) {
      final raw = jsonDecode(r['payloadJson'] as String) as Map<String, dynamic>;
      return Order.fromJson(raw, offlinePending: true);
    }).toList();
  }

  Future<void> upsertTakeawayOrder(Order order) async {
    final db = await database;
    final nowIso = DateTime.now().toIso8601String();
    await db.insert(
      'takeaway_orders',
      {
        'id': order.id,
        'payloadJson': jsonEncode(order.toJson()),
        'createdAt': order.createdAt ?? nowIso,
        'updatedAt': nowIso,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<void> deleteTakeawayOrder(String id) async {
    final db = await database;
    await db.delete('takeaway_orders', where: 'id = ?', whereArgs: [id]);
  }

  // ---------------- Local CRUD helpers ----------------
  Future<void> upsertProduct(Product product) => upsertProducts([product]);

  Future<void> deleteProduct(String id) async {
    final db = await database;
    await db.delete('products', where: 'id = ?', whereArgs: [id]);
  }

  Future<void> upsertCustomer(Customer customer) => upsertCustomers([customer]);

  Future<void> markOrderPaidLocal(
    String clientId, {
    int? paidAmount,
    String method = 'VIETQR',
  }) async {
    final db = await database;
    final rows = await db.query(
      'pending_orders',
      where: 'clientId = ?',
      whereArgs: [clientId],
      limit: 1,
    );
    if (rows.isEmpty) return;
    final map =
        jsonDecode(rows.first['payloadJson'] as String) as Map<String, dynamic>;
    final total = asInt(map['total']);
    final paid = paidAmount ?? total;
    map['status'] = 'PAID';
    map['paid'] = paid;
    map['debt'] = (total - paid) < 0 ? 0 : (total - paid);
    map['paymentMethod'] = method;
    await db.update(
      'pending_orders',
      {'payloadJson': jsonEncode(map)},
      where: 'clientId = ?',
      whereArgs: [clientId],
    );
  }

  Future<void> updateLocalOrderStatus(String clientId, String status) async {
    final db = await database;
    final rows = await db.query(
      'pending_orders',
      where: 'clientId = ?',
      whereArgs: [clientId],
      limit: 1,
    );
    if (rows.isEmpty) return;
    final map =
        jsonDecode(rows.first['payloadJson'] as String) as Map<String, dynamic>;
    map['status'] = status;
    await db.update(
      'pending_orders',
      {'payloadJson': jsonEncode(map)},
      where: 'clientId = ?',
      whereArgs: [clientId],
    );
  }

  Future<List<Map<String, dynamic>>> getAllLocalOrders() async {
    final db = await database;
    final rows = await db.query(
      'pending_orders',
      orderBy: 'createdAt DESC',
    );
    return rows.map((r) {
      final map = jsonDecode(r['payloadJson'] as String) as Map<String, dynamic>;
      map['clientId'] = r['clientId'];
      return map;
    }).toList();
  }

  // ---------------- Notifications ----------------
  Future<void> insertNotification({
    required String id,
    required String title,
    required String message,
    String type = 'info',
    bool isRead = false,
    required String createdAt,
  }) async {
    final db = await database;
    await db.insert(
      'notifications',
      {
        'id': id,
        'title': title,
        'message': message,
        'type': type,
        'isRead': isRead ? 1 : 0,
        'createdAt': createdAt,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<List<Map<String, dynamic>>> getNotifications({int limit = 100}) async {
    final db = await database;
    return db.query(
      'notifications',
      orderBy: 'createdAt DESC',
      limit: limit,
    );
  }

  Future<void> markNotificationRead(String id) async {
    final db = await database;
    await db.update(
      'notifications',
      {'isRead': 1},
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  Future<void> markAllNotificationsRead() async {
    final db = await database;
    await db.update('notifications', {'isRead': 1});
  }

  Future<void> clearNotifications() async {
    final db = await database;
    await db.delete('notifications');
  }

  // ---------------- Demo seed for Quan Thit F&B POS ----------------
  static const List<Product> quanThitSeedProducts = [
    Product(
      id: 'qt-sp-01',
      sku: 'BBQ-DACBIET',
      barcode: '8936100000001',
      name: 'Thịt nướng BBQ đặc biệt',
      unit: 'Đĩa',
      price: 189000,
      cost: 95000,
      stock: 80,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-02',
      sku: 'BBQ-BACHI',
      barcode: '8936100000002',
      name: 'Ba chỉ nướng sốt Hàn',
      unit: 'Đĩa',
      price: 145000,
      cost: 72000,
      stock: 90,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-03',
      sku: 'BBQ-NAMBO',
      barcode: '8936100000003',
      name: 'Nầm bò nướng bơ tỏi',
      unit: 'Đĩa',
      price: 135000,
      cost: 68000,
      stock: 65,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-04',
      sku: 'BBQ-SUONSUN',
      barcode: '8936100000004',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 125000,
      cost: 62000,
      stock: 60,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-05',
      sku: 'BBQ-BOCUON',
      barcode: '8936100000005',
      name: 'Bò cuộn nấm kim châm',
      unit: 'Đĩa',
      price: 115000,
      cost: 55000,
      stock: 70,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-06',
      sku: 'LAU-THAI',
      barcode: '8936100000006',
      name: 'Lẩu Thái Tomyum hải sản',
      unit: 'Nồi',
      price: 280000,
      cost: 145000,
      stock: 40,
      categoryName: 'Lẩu',
    ),
    Product(
      id: 'qt-sp-07',
      sku: 'LAU-RIEUCUA',
      barcode: '8936100000007',
      name: 'Lẩu riêu cua bắp bò',
      unit: 'Nồi',
      price: 295000,
      cost: 155000,
      stock: 35,
      categoryName: 'Lẩu',
    ),
    Product(
      id: 'qt-sp-08',
      sku: 'KV-KHOAI',
      barcode: '8936100000008',
      name: 'Khoai tây chiên bơ tỏi',
      unit: 'Đĩa',
      price: 45000,
      cost: 16000,
      stock: 100,
      categoryName: 'Khai vị',
    ),
    Product(
      id: 'qt-sp-09',
      sku: 'KV-SALAD',
      barcode: '8936100000009',
      name: 'Salad rau trộn dầu giấm',
      unit: 'Đĩa',
      price: 40000,
      cost: 15000,
      stock: 85,
      categoryName: 'Khai vị',
    ),
    Product(
      id: 'qt-sp-10',
      sku: 'DU-TIGER',
      barcode: '8934822212339',
      name: 'Bia Tiger Crystal lon',
      unit: 'Lon',
      price: 25000,
      cost: 16500,
      stock: 240,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-11',
      sku: 'DU-HEINEKEN',
      barcode: '8934822212346',
      name: 'Bia Heineken Silver lon',
      unit: 'Lon',
      price: 30000,
      cost: 20500,
      stock: 180,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-12',
      sku: 'DU-COCA',
      barcode: '8935049501541',
      name: 'Coca-Cola lon 330ml',
      unit: 'Lon',
      price: 18000,
      cost: 9000,
      stock: 160,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-13',
      sku: 'DU-LAVIE',
      barcode: '8935001712018',
      name: 'Nước suối LaVie 500ml',
      unit: 'Chai',
      price: 12000,
      cost: 4500,
      stock: 200,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-14',
      sku: 'DU-TRADA',
      barcode: '8936100000014',
      name: 'Trà đá / Khăn lạnh',
      unit: 'Phần',
      price: 5000,
      cost: 1500,
      stock: 500,
      trackStock: false,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-15',
      sku: 'VIP-STD',
      barcode: '8936100000015',
      name: 'Phòng VIP tiêu chuẩn (tính giờ)',
      unit: 'Giờ',
      price: 150000,
      cost: 0,
      stock: 99,
      trackStock: false,
      categoryName: 'Phòng VIP',
      isTimed: true,
      roundingMinutes: 15,
    ),
    Product(
      id: 'qt-sp-16',
      sku: 'VIP-LARGE',
      barcode: '8936100000016',
      name: 'Phòng VIP tiệc lớn (tính giờ)',
      unit: 'Giờ',
      price: 250000,
      cost: 0,
      stock: 99,
      trackStock: false,
      categoryName: 'Phòng VIP',
      isTimed: true,
      roundingMinutes: 30,
    ),
  ];

  Future<void> seedTablesIfEmpty() async {
    final db = await database;
    final tableCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM dining_tables'),
        ) ??
        0;
    if (tableCount > 0) return;

    final now = DateTime.now();
    final bbq = quanThitSeedProducts[0];
    final bachi = quanThitSeedProducts[1];
    final lauThai = quanThitSeedProducts[5];
    final tiger = quanThitSeedProducts[9];
    final coca = quanThitSeedProducts[11];

    final tables = <DiningTable>[
      // Tầng 1: 6 bàn
      DiningTable(id: 'tbl-01', name: 'Bàn 01', area: 'Tầng 1'),
      DiningTable(
        id: 'tbl-02',
        name: 'Bàn 02',
        area: 'Tầng 1',
        status: 'OCCUPIED',
        guestCount: 4,
        startedAt: now.subtract(const Duration(minutes: 28)),
        items: [
          TableOrderItem(
            lineId: 'seed-l1',
            product: bbq,
            qty: 1,
            modifiers: const [
              ItemModifier(name: 'Cay vừa'),
              ItemModifier(name: 'Thêm rau', extraPrice: 10000),
            ],
            sentToKitchen: true,
          ),
          TableOrderItem(
            lineId: 'seed-l2',
            product: bachi,
            qty: 1,
            sentToKitchen: true,
          ),
          TableOrderItem(
            lineId: 'seed-l3',
            product: tiger,
            qty: 4,
            modifiers: const [ItemModifier(name: 'Ít đá')],
            sentToKitchen: true,
          ),
        ],
      ),
      DiningTable(id: 'tbl-03', name: 'Bàn 03', area: 'Tầng 1'),
      DiningTable(id: 'tbl-04', name: 'Bàn 04', area: 'Tầng 1'),
      DiningTable(id: 'tbl-05', name: 'Bàn 05', area: 'Tầng 1'),
      DiningTable(id: 'tbl-06', name: 'Bàn 06', area: 'Tầng 1'),
      // Tầng 2: 4 bàn
      DiningTable(id: 'tbl-07', name: 'Bàn 07', area: 'Tầng 2'),
      DiningTable(id: 'tbl-08', name: 'Bàn 08', area: 'Tầng 2'),
      DiningTable(id: 'tbl-09', name: 'Bàn 09', area: 'Tầng 2'),
      DiningTable(id: 'tbl-10', name: 'Bàn 10', area: 'Tầng 2'),
      // Sân vườn: 3 bàn
      DiningTable(id: 'tbl-11', name: 'Sân vườn 01', area: 'Sân vườn'),
      DiningTable(id: 'tbl-12', name: 'Sân vườn 02', area: 'Sân vườn'),
      DiningTable(id: 'tbl-13', name: 'Sân vườn 03', area: 'Sân vườn'),
      // Phòng VIP (tính giờ): 3 phòng
      DiningTable(
        id: 'tbl-14',
        name: 'VIP 01',
        area: 'Phòng VIP',
        status: 'OCCUPIED',
        guestCount: 6,
        isTimedRoom: true,
        hourlyRate: 150000,
        roundingMinutes: 15,
        startedAt: now.subtract(const Duration(minutes: 42)),
        items: [
          TableOrderItem(
            lineId: 'seed-v1',
            product: lauThai,
            qty: 1,
            modifiers: const [
              ItemModifier(name: 'Ít cay'),
              ItemModifier(name: 'Thêm bún', extraPrice: 15000),
            ],
            note: 'Ít sa tế, nhiều rau muống',
            sentToKitchen: true,
          ),
          TableOrderItem(
            lineId: 'seed-v2',
            product: coca,
            qty: 4,
            sentToKitchen: true,
          ),
        ],
      ),
      DiningTable(
        id: 'tbl-15',
        name: 'VIP 02',
        area: 'Phòng VIP',
        isTimedRoom: true,
        hourlyRate: 150000,
        roundingMinutes: 30,
      ),
      DiningTable(
        id: 'tbl-16',
        name: 'VIP 03 (Tiệc lớn)',
        area: 'Phòng VIP',
        isTimedRoom: true,
        hourlyRate: 250000,
        roundingMinutes: 60,
      ),
    ];

    await upsertTables(tables);
  }

  Future<void> seedDemoDataIfEmpty() async {
    final db = await database;
    final prodCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM products'),
        ) ??
        0;
    if (prodCount == 0) {
      await upsertProducts(quanThitSeedProducts);
    }

    final custCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM customers'),
        ) ??
        0;
    if (custCount == 0) {
      await upsertCustomers(const [
        Customer(
          id: 'qt-kh-01',
          name: 'Nguyễn Văn An',
          phone: '0901234567',
          address: '123 Lê Lợi, Quận 1, TP.HCM',
          points: 240,
          debt: 0,
        ),
        Customer(
          id: 'qt-kh-02',
          name: 'Trần Thị Bích',
          phone: '0912345678',
          address: '45 Nguyễn Huệ, Quận 1, TP.HCM',
          points: 135,
          debt: 185000,
        ),
        Customer(
          id: 'qt-kh-03',
          name: 'Công ty TNHH Ánh Dương',
          phone: '0988776655',
          address: '88 Hai Bà Trưng, Hà Nội',
          points: 520,
          debt: 0,
        ),
      ]);
    }

    await seedTablesIfEmpty();
    await seedLocalUsersIfEmpty();

    final einvCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM einvoices'),
        ) ??
        0;
    if (einvCount == 0) {
      await upsertEInvoice(
        EInvoiceRecord(
          id: 'einv-seed-01',
          invoiceNo: '00000101',
          serial: '1C26TQT',
          templateCode: '1/001',
          orderId: 'seed-order-01',
          orderCode: 'QT260001',
          customerName: 'Công ty TNHH Ánh Dương',
          customerTaxCode: '0108234567',
          customerEmail: 'ketoan@anhduong.vn',
          subtotal: 560000,
          vatRate: 8,
          vatAmount: 44800,
          total: 604800,
          provider: 'MOBIFONE',
          status: 'SENT_TAX',
          lookupCode: 'QT-CQT-89A4F2',
          issuedAt: DateTime.now().subtract(const Duration(hours: 2)),
        ),
      );
    }
  }
}
