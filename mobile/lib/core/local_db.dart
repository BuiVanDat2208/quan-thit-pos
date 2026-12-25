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
      version: 6,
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
        await _createV6Tables(db);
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
        if (oldVersion < 6) {
          await _createV6Tables(db);
          await _migrateToV6OutdoorGrillOnly(db);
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

  Future<void> _createV6Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS cashbook_entries (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL DEFAULT 'EXPENSE',
        category TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        method TEXT NOT NULL DEFAULT 'CASH',
        personId TEXT,
        personName TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      )
    ''');
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_cashbook_date ON cashbook_entries(date)',
    );

    await db.execute('''
      CREATE TABLE IF NOT EXISTS staff_payroll (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL,
        staffName TEXT NOT NULL,
        staffPhone TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'CASHIER',
        month TEXT NOT NULL,
        salaryType TEXT NOT NULL DEFAULT 'THEO_CA',
        baseRate INTEGER NOT NULL DEFAULT 250000,
        workUnits REAL NOT NULL DEFAULT 0,
        bonus INTEGER NOT NULL DEFAULT 0,
        allowance INTEGER NOT NULL DEFAULT 0,
        advance INTEGER NOT NULL DEFAULT 0,
        penalty INTEGER NOT NULL DEFAULT 0,
        totalSalary INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'DRAFT',
        paidAt TEXT,
        note TEXT NOT NULL DEFAULT '',
        updatedAt TEXT NOT NULL
      )
    ''');
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_payroll_month ON staff_payroll(month)',
    );
  }

  Future<void> _migrateToV6OutdoorGrillOnly(Database db) async {
    // Dọn sạch bàn nhiều tầng / phòng VIP cũ & thực đơn Lẩu / Phòng VIP cũ
    await db.delete('dining_tables');
    await db.delete('products');

    await _seedProductsInDb(db);
    await _seedTablesInDb(db);
    await _seedLocalUsersInDb(db);
    await _seedCashbookInDb(db);
    await _seedPayrollInDb(db);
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
    await db.delete('cashbook_entries');
    await db.delete('staff_payroll');
  }

  // ---------------- Cashbook (Thu chi mua đồ theo người) ----------------
  Future<List<CashbookEntry>> getCashbookEntries({
    String? type,
    String? personName,
    int limit = 300,
  }) async {
    final db = await database;
    final whereParts = <String>[];
    final whereArgs = <Object?>[];
    if (type != null && type.trim().isNotEmpty && type != 'ALL') {
      whereParts.add('type = ?');
      whereArgs.add(type.toUpperCase());
    }
    if (personName != null && personName.trim().isNotEmpty) {
      whereParts.add('personName = ?');
      whereArgs.add(personName.trim());
    }
    final rows = await db.query(
      'cashbook_entries',
      where: whereParts.isEmpty ? null : whereParts.join(' AND '),
      whereArgs: whereArgs.isEmpty ? null : whereArgs,
      orderBy: 'date DESC, updatedAt DESC',
      limit: limit,
    );
    return rows.map(CashbookEntry.fromDbMap).toList();
  }

  Future<void> upsertCashbookEntry(CashbookEntry entry) async {
    final db = await database;
    await db.insert(
      'cashbook_entries',
      entry.toDbMap(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<void> deleteCashbookEntry(String id) async {
    final db = await database;
    await db.delete(
      'cashbook_entries',
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  // ---------------- Staff Payroll (Tính lương nhân viên theo tháng) ----------------
  Future<List<StaffPayroll>> getPayrolls(String month) async {
    final db = await database;
    final rows = await db.query(
      'staff_payroll',
      where: 'month = ?',
      whereArgs: [month],
      orderBy: 'staffName ASC',
    );
    return rows.map(StaffPayroll.fromDbMap).toList();
  }

  Future<void> upsertPayroll(StaffPayroll payroll) async {
    final db = await database;
    await db.insert(
      'staff_payroll',
      payroll.toDbMap(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<void> markPayrollPaid(String id, {DateTime? paidAt}) async {
    final db = await database;
    final nowIso = (paidAt ?? DateTime.now()).toIso8601String();
    await db.update(
      'staff_payroll',
      {
        'status': 'PAID',
        'paidAt': nowIso,
        'updatedAt': nowIso,
      },
      where: 'id = ?',
      whereArgs: [id],
    );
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

  // ---------------- Demo seed for Quan Thit Grill POS (ONLY Món nướng + Đồ uống) ----------------
  static const List<Product> quanThitSeedProducts = [
    Product(
      id: 'qt-sp-01',
      sku: 'NR-BACHIBO',
      barcode: '8936100000001',
      name: 'Ba chỉ bò Mỹ nướng',
      unit: 'Đĩa',
      price: 155000,
      cost: 82000,
      stock: 90,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-02',
      sku: 'NR-BACHIHEO',
      barcode: '8936100000002',
      name: 'Ba chỉ heo nướng',
      unit: 'Đĩa',
      price: 125000,
      cost: 62000,
      stock: 95,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-03',
      sku: 'NR-NAMBO',
      barcode: '8936100000003',
      name: 'Nầm bò nướng bơ tỏi',
      unit: 'Đĩa',
      price: 135000,
      cost: 68000,
      stock: 75,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-04',
      sku: 'NR-BOCUON',
      barcode: '8936100000004',
      name: 'Bò cuộn nấm kim châm',
      unit: 'Đĩa',
      price: 115000,
      cost: 55000,
      stock: 80,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-05',
      sku: 'NR-SUONSUN',
      barcode: '8936100000005',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 125000,
      cost: 62000,
      stock: 70,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-06',
      sku: 'NR-THITDAI',
      barcode: '8936100000006',
      name: 'Thịt dải heo nướng',
      unit: 'Đĩa',
      price: 130000,
      cost: 65000,
      stock: 65,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-07',
      sku: 'NR-LONGNON',
      barcode: '8936100000007',
      name: 'Lòng non nướng giòn',
      unit: 'Đĩa',
      price: 110000,
      cost: 52000,
      stock: 70,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-08',
      sku: 'NR-BACHTUOC',
      barcode: '8936100000008',
      name: 'Bạch tuộc nướng sa tế',
      unit: 'Đĩa',
      price: 145000,
      cost: 75000,
      stock: 60,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-09',
      sku: 'NR-COMBO2',
      barcode: '8936100000009',
      name: 'Combo nướng 2 người',
      unit: 'Combo',
      price: 299000,
      cost: 155000,
      stock: 50,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-10',
      sku: 'NR-COMBO4',
      barcode: '8936100000010',
      name: 'Combo nướng 4 người',
      unit: 'Combo',
      price: 559000,
      cost: 290000,
      stock: 40,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-11',
      sku: 'NR-BANHMI',
      barcode: '8936100000011',
      name: 'Bánh mì bơ nướng',
      unit: 'Phần',
      price: 20000,
      cost: 6000,
      stock: 150,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-12',
      sku: 'NR-RAUCU',
      barcode: '8936100000012',
      name: 'Rau củ & Đậu bắp nướng',
      unit: 'Đĩa',
      price: 35000,
      cost: 12000,
      stock: 120,
      categoryName: 'Món nướng',
    ),
    Product(
      id: 'qt-sp-13',
      sku: 'DU-TIGER',
      barcode: '8934822212339',
      name: 'Bia Tiger',
      unit: 'Lon',
      price: 25000,
      cost: 16500,
      stock: 240,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-14',
      sku: 'DU-HANOI',
      barcode: '8934822212346',
      name: 'Bia Hà Nội',
      unit: 'Lon',
      price: 20000,
      cost: 13500,
      stock: 240,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-15',
      sku: 'DU-COCA',
      barcode: '8935049501541',
      name: 'Coca-Cola',
      unit: 'Lon',
      price: 18000,
      cost: 9000,
      stock: 180,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-16',
      sku: 'DU-NUOCSUOI',
      barcode: '8935001712018',
      name: 'Nước suối',
      unit: 'Chai',
      price: 12000,
      cost: 4500,
      stock: 200,
      categoryName: 'Đồ uống',
    ),
    Product(
      id: 'qt-sp-17',
      sku: 'DU-TRADA',
      barcode: '8936100000017',
      name: 'Trà đá',
      unit: 'Ca',
      price: 10000,
      cost: 2000,
      stock: 500,
      trackStock: false,
      categoryName: 'Đồ uống',
    ),
  ];

  Future<void> _seedProductsInDb(Database db) async {
    final batch = db.batch();
    for (final item in quanThitSeedProducts) {
      batch.insert(
        'products',
        {
          'id': item.id,
          'sku': item.sku,
          'barcode': item.barcode,
          'name': item.name,
          'searchKey': searchKey(
            '${item.name} ${item.sku ?? ''} ${item.barcode ?? ''} ${item.categoryName ?? ''}',
          ),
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

  Future<void> _seedTablesInDb(Database db) async {
    final now = DateTime.now();
    final baChiBo = quanThitSeedProducts[0];
    final namBo = quanThitSeedProducts[2];
    final tiger = quanThitSeedProducts[12];

    final tables = <DiningTable>[
      for (int i = 1; i <= 15; i++)
        if (i == 2)
          DiningTable(
            id: 'tbl-02',
            name: 'Bàn 02',
            area: outdoorAreaName,
            status: 'OCCUPIED',
            guestCount: 4,
            isTimedRoom: false,
            startedAt: now.subtract(const Duration(minutes: 25)),
            items: [
              TableOrderItem(
                lineId: 'seed-l1',
                product: baChiBo,
                qty: 2,
                modifiers: const [
                  ItemModifier(name: 'Cay vừa'),
                  ItemModifier(name: 'Thêm rau', extraPrice: 10000),
                ],
                sentToKitchen: true,
              ),
              TableOrderItem(
                lineId: 'seed-l2',
                product: namBo,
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
            updatedAt: now,
          )
        else
          DiningTable(
            id: 'tbl-${i.toString().padLeft(2, '0')}',
            name: 'Bàn ${i.toString().padLeft(2, '0')}',
            area: outdoorAreaName,
            status: 'EMPTY',
            isTimedRoom: false,
            updatedAt: now,
          ),
    ];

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

  Future<void> _seedCashbookInDb(Database db) async {
    final count = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM cashbook_entries'),
        ) ??
        0;
    if (count > 0) return;

    final now = DateTime.now();
    final samples = <CashbookEntry>[
      CashbookEntry(
        id: 'cb-seed-01',
        type: 'EXPENSE',
        category: 'Mua thịt & nguyên liệu',
        amount: 1850000,
        method: 'CASH',
        personId: 'local-owner',
        personName: 'Bùi Văn Đạt (Chủ quán)',
        note: 'Nhập 12kg ba chỉ bò Mỹ, nầm bò & sườn sụn sáng nay',
        date: now.subtract(const Duration(hours: 4)),
      ),
      CashbookEntry(
        id: 'cb-seed-02',
        type: 'EXPENSE',
        category: 'Mua than/gas/đá',
        amount: 320000,
        method: 'CASH',
        personId: 'local-cashier-1',
        personName: 'Lê Thu Ngân',
        note: 'Mua 4 bao than hoa không khói & 3 túi đá viên',
        date: now.subtract(const Duration(hours: 3)),
      ),
      CashbookEntry(
        id: 'cb-seed-03',
        type: 'EXPENSE',
        category: 'Mua rau/gia vị',
        amount: 245000,
        method: 'TRANSFER',
        personId: 'local-cashier-1',
        personName: 'Lê Thu Ngân',
        note: 'Rau sống, đậu bắp, nấm kim châm, bơ tỏi & sa tế',
        date: now.subtract(const Duration(hours: 2)),
      ),
    ];

    final batch = db.batch();
    for (final entry in samples) {
      batch.insert(
        'cashbook_entries',
        entry.toDbMap(),
        conflictAlgorithm: ConflictAlgorithm.ignore,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<void> _seedPayrollInDb(Database db) async {
    final count = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM staff_payroll'),
        ) ??
        0;
    if (count > 0) return;

    final now = DateTime.now();
    final monthStr =
        '${now.year}-${now.month.toString().padLeft(2, '0')}';
    final users = await db.query('local_users');
    final staffUsers = users
        .where((u) => (u['role'] as String? ?? '').toUpperCase() != 'OWNER')
        .toList();

    final batch = db.batch();
    for (final u in staffUsers) {
      final uid = u['id'] as String? ?? '';
      final name = u['name'] as String? ?? 'Nhân viên';
      final phone = u['phone'] as String? ?? '';
      final role = (u['role'] as String? ?? 'CASHIER').toUpperCase();
      final baseRate = role == 'MANAGER' ? 350000 : 250000;
      const double workUnits = 20.0;
      const int bonus = 200000;
      const int allowance = 300000;
      const int advance = 500000;
      final total = StaffPayroll.computeTotalSalary(
        salaryType: 'THEO_CA',
        baseRate: baseRate,
        workUnits: workUnits,
        bonus: bonus,
        allowance: allowance,
        advance: advance,
      );
      final record = StaffPayroll(
        id: 'pay-$monthStr-$uid',
        userId: uid,
        staffName: name,
        staffPhone: phone,
        role: role,
        month: monthStr,
        salaryType: 'THEO_CA',
        baseRate: baseRate,
        workUnits: workUnits,
        bonus: bonus,
        allowance: allowance,
        advance: advance,
        penalty: 0,
        totalSalary: total,
        status: 'DRAFT',
        note: 'Bảng lương mặc định tháng $monthStr',
      );
      batch.insert(
        'staff_payroll',
        record.toDbMap(),
        conflictAlgorithm: ConflictAlgorithm.ignore,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<void> seedTablesIfEmpty() async {
    final db = await database;
    final tableCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM dining_tables'),
        ) ??
        0;
    if (tableCount > 0) return;
    await _seedTablesInDb(db);
  }

  Future<void> seedFinanceDemoIfEmpty() async {
    final db = await database;
    await _seedLocalUsersInDb(db);
    await _seedCashbookInDb(db);
    await _seedPayrollInDb(db);
  }

  Future<void> seedDemoDataIfEmpty() async {
    final db = await database;
    final prodCount = Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM products'),
        ) ??
        0;
    if (prodCount == 0) {
      await _seedProductsInDb(db);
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
    await seedFinanceDemoIfEmpty();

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
