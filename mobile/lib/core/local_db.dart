import 'dart:convert';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import '../models/models.dart';
import 'utils.dart';

/// Cơ sở dữ liệu offline SQLite (sqflite) của Quan Thit POS:
/// cache sản phẩm, bàn/phòng, khách hàng, hóa đơn điện tử & hàng đợi đồng bộ đơn hàng.
class LocalDb {
  LocalDb._();
  static final LocalDb instance = LocalDb._();
  factory LocalDb() => instance;

  static const int dbVersion = 9;
  static const String defaultCloudMirrorKey = 'owner_cloud_snapshot';

  static const List<Map<String, dynamic>> officialMenuCatalog = [
    // 1. MÓN NƯỚNG (nhỏ / to)
    {'id': 'prod-qt-mn01', 'sku': 'QT-MN01', 'name': 'Bò nhỏ', 'unit': 'Đĩa', 'price': 89000, 'cost': 45000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn02', 'sku': 'QT-MN02', 'name': 'Bò to', 'unit': 'Đĩa', 'price': 178000, 'cost': 90000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn03', 'sku': 'QT-MN03', 'name': 'Nầm nhỏ', 'unit': 'Đĩa', 'price': 79000, 'cost': 40000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn04', 'sku': 'QT-MN04', 'name': 'Nầm to', 'unit': 'Đĩa', 'price': 158000, 'cost': 80000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn05', 'sku': 'QT-MN05', 'name': 'Vai nhỏ', 'unit': 'Đĩa', 'price': 89000, 'cost': 45000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn06', 'sku': 'QT-MN06', 'name': 'Vai to', 'unit': 'Đĩa', 'price': 178000, 'cost': 90000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn07', 'sku': 'QT-MN07', 'name': 'Diềm nhỏ', 'unit': 'Đĩa', 'price': 79000, 'cost': 40000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn08', 'sku': 'QT-MN08', 'name': 'Diềm to', 'unit': 'Đĩa', 'price': 158000, 'cost': 80000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn09', 'sku': 'QT-MN09', 'name': 'Dẻ sườn nhỏ', 'unit': 'Đĩa', 'price': 79000, 'cost': 40000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn10', 'sku': 'QT-MN10', 'name': 'Dẻ sườn to', 'unit': 'Đĩa', 'price': 158000, 'cost': 80000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn11', 'sku': 'QT-MN11', 'name': 'U hoa nhỏ', 'unit': 'Đĩa', 'price': 99000, 'cost': 50000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn12', 'sku': 'QT-MN12', 'name': 'U hoa to', 'unit': 'Đĩa', 'price': 198000, 'cost': 100000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn13', 'sku': 'QT-MN13', 'name': 'Ba chỉ nhỏ', 'unit': 'Đĩa', 'price': 69000, 'cost': 34000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn14', 'sku': 'QT-MN14', 'name': 'Ba chỉ to', 'unit': 'Đĩa', 'price': 138000, 'cost': 68000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn15', 'sku': 'QT-MN15', 'name': 'Nọng nhỏ', 'unit': 'Đĩa', 'price': 69000, 'cost': 34000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn16', 'sku': 'QT-MN16', 'name': 'Nọng to', 'unit': 'Đĩa', 'price': 138000, 'cost': 68000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn17', 'sku': 'QT-MN17', 'name': 'Má heo nhỏ', 'unit': 'Đĩa', 'price': 69000, 'cost': 34000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn18', 'sku': 'QT-MN18', 'name': 'Má heo to', 'unit': 'Đĩa', 'price': 138000, 'cost': 68000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    {'id': 'prod-qt-mn19', 'sku': 'QT-MN19', 'name': 'Rau củ nướng', 'unit': 'Set', 'price': 20000, 'cost': 8000, 'categoryId': 'cat-1', 'categoryName': 'Món nướng'},
    // 2. COMBO NƯỚNG
    {'id': 'prod-qt-cb01', 'sku': 'QT-CB01', 'name': 'Combo 2 người', 'unit': 'Combo', 'price': 299000, 'cost': 150000, 'categoryId': 'cat-3', 'categoryName': 'Combo nướng'},
    {'id': 'prod-qt-cb02', 'sku': 'QT-CB02', 'name': 'Combo 3-4 người', 'unit': 'Combo', 'price': 599000, 'cost': 300000, 'categoryId': 'cat-3', 'categoryName': 'Combo nướng'},
    // 3. ĐỒ ĂN KÈM
    {'id': 'prod-qt-ak01', 'sku': 'QT-AK01', 'name': 'Kim chi', 'unit': 'Đĩa', 'price': 20000, 'cost': 8000, 'categoryId': 'cat-4', 'categoryName': 'Đồ ăn kèm'},
    {'id': 'prod-qt-ak02', 'sku': 'QT-AK02', 'name': 'Bánh mì bơ', 'unit': 'Phần', 'price': 15000, 'cost': 6000, 'categoryId': 'cat-4', 'categoryName': 'Đồ ăn kèm'},
    {'id': 'prod-qt-ak03', 'sku': 'QT-AK03', 'name': 'Củ đậu / Dưa chuột', 'unit': 'Đĩa', 'price': 15000, 'cost': 6000, 'categoryId': 'cat-4', 'categoryName': 'Đồ ăn kèm'},
    {'id': 'prod-qt-ak04', 'sku': 'QT-AK04', 'name': 'Khoai tây', 'unit': 'Đĩa', 'price': 35000, 'cost': 14000, 'categoryId': 'cat-4', 'categoryName': 'Đồ ăn kèm'},
    {'id': 'prod-qt-ak05', 'sku': 'QT-AK05', 'name': 'Gà vòng chiên', 'unit': 'Đĩa', 'price': 50000, 'cost': 22000, 'categoryId': 'cat-4', 'categoryName': 'Đồ ăn kèm'},
    // 4. ĐỒ UỐNG
    {'id': 'prod-qt-du01', 'sku': 'QT-DU01', 'name': 'Sâm dứa ca', 'unit': 'Ca', 'price': 20000, 'cost': 6000, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
    {'id': 'prod-qt-du02', 'sku': 'QT-DU02', 'name': 'Sâm dứa cốc', 'unit': 'Cốc', 'price': 7000, 'cost': 2500, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
    {'id': 'prod-qt-du03', 'sku': 'QT-DU03', 'name': 'Coca', 'unit': 'Lon', 'price': 15000, 'cost': 8000, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
    {'id': 'prod-qt-du04', 'sku': 'QT-DU04', 'name': 'Nước cam', 'unit': 'Lon', 'price': 15000, 'cost': 8000, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
    {'id': 'prod-qt-du05', 'sku': 'QT-DU05', 'name': 'Nước lọc', 'unit': 'Chai', 'price': 10000, 'cost': 4000, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
    {'id': 'prod-qt-du06', 'sku': 'QT-DU06', 'name': 'Bia Sài Gòn', 'unit': 'Chai', 'price': 20000, 'cost': 12000, 'categoryId': 'cat-2', 'categoryName': 'Đồ uống'},
  ];

  Database? _db;

  Future<Database> get database async {
    if (_db != null) return _db!;
    final dbPath = await getDatabasesPath();
    final fullPath = p.join(dbPath, 'quan_thit_offline.db');
    _db = await openDatabase(
      fullPath,
      version: dbVersion,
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
        await _createV8Tables(db);
        await _ensureOwnerOnlyInDb(db);
        await _ensureOfficialMenuSeededInDb(db);
      },
      onUpgrade: (db, oldVersion, newVersion) async {
        // Zero-Data-Loss Migration Guarantee:
        // Với mọi bản nâng cấp từ version >= 7 trở đi, KHÔNG BAO GIỜ xóa bất kỳ
        // dòng dữ liệu nào ở bất kỳ bảng nào — chỉ thêm bảng/cột mới bằng
        // CREATE TABLE IF NOT EXISTS / ALTER TABLE ... ADD COLUMN.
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
        }
        if (oldVersion < 7) {
          await _wipeAllDataKeepOwnerInDb(db);
        }
        if (oldVersion < 8) {
          await _createV8Tables(db);
        }
        if (oldVersion < 9) {
          await _ensureOfficialMenuSeededInDb(db);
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

  Future<void> _createV8Tables(Database db) async {
    await db.execute('''
      CREATE TABLE IF NOT EXISTS cloud_mirror (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      )
    ''');
  }

  /// Bổ sung thực đơn Quán Thịt chính thức (chỉ thêm món chưa tồn tại — KHÔNG xóa hay ghi đè dữ liệu cũ).
  Future<void> _ensureOfficialMenuSeededInDb(Database db) async {
    final batch = db.batch();
    for (final m in officialMenuCatalog) {
      final id = m['id'] as String;
      final sku = m['sku'] as String;
      final name = m['name'] as String;
      final unit = m['unit'] as String;
      final price = m['price'] as int;
      final cost = m['cost'] as int;
      final categoryId = m['categoryId'] as String;
      final categoryName = m['categoryName'] as String;
      final raw = <String, dynamic>{
        'id': id,
        'sku': sku,
        'barcode': '',
        'name': name,
        'unit': unit,
        'price': price,
        'cost': cost,
        'stock': 0,
        'trackStock': false,
        'categoryId': categoryId,
        'categoryName': categoryName,
      };
      batch.insert(
        'products',
        {
          'id': id,
          'sku': sku,
          'barcode': '',
          'name': name,
          'searchKey': searchKey('$name $sku $categoryName'),
          'unit': unit,
          'price': price,
          'cost': cost,
          'stock': 0,
          'trackStock': 0,
          'imageUrl': null,
          'categoryId': categoryId,
          'rawJson': jsonEncode(raw),
        },
        conflictAlgorithm: ConflictAlgorithm.ignore,
      );
    }
    await batch.commit(noResult: true);
  }

  Future<void> _ensureOwnerOnlyInDb(Database db) async {
    final ownerCount = Sqflite.firstIntValue(
          await db.rawQuery(
            "SELECT COUNT(*) FROM local_users WHERE role = 'OWNER'",
          ),
        ) ??
        0;
    if (ownerCount > 0) return;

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
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  /// Xóa sạch toàn bộ dữ liệu ứng dụng (nhân viên, món ăn, bàn, khách hàng, đơn hàng,
  /// thu chi, bảng lương, HĐĐT, thông báo) và CHỈ giữ lại duy nhất tài khoản Chủ sở hữu
  /// (bảo toàn mật khẩu riêng, họ tên, SĐT, email hiện tại của Chủ sở hữu).
  Future<void> _wipeAllDataKeepOwnerInDb(Database db) async {
    final ownerRows = await db.query(
      'local_users',
      where: 'role = ?',
      whereArgs: ['OWNER'],
      limit: 1,
    );

    String? preservedPassword;
    String? preservedName;
    String? preservedPhone;
    String? preservedEmail;
    String? preservedCreatedAt;

    if (ownerRows.isNotEmpty) {
      final row = ownerRows.first;
      final pw = row['password'] as String?;
      if (pw != null && pw.isNotEmpty) preservedPassword = pw;
      final nm = row['name'] as String?;
      if (nm != null && nm.trim().isNotEmpty) preservedName = nm.trim();
      final ph = row['phone'] as String?;
      if (ph != null && ph.trim().isNotEmpty) preservedPhone = ph.trim();
      final em = row['email'] as String?;
      if (em != null && em.trim().isNotEmpty) preservedEmail = em.trim();
      final ca = row['createdAt'] as String?;
      if (ca != null && ca.trim().isNotEmpty) preservedCreatedAt = ca.trim();
    }

    await db.delete('local_users');
    await db.delete('products');
    await db.delete('dining_tables');
    await db.delete('customers');
    await db.delete('pending_orders');
    await db.delete('pending_customers');
    await db.delete('takeaway_orders');
    await db.delete('cashbook_entries');
    await db.delete('staff_payroll');
    await db.delete('einvoices');
    await db.delete('notifications');
    await db.delete('sync_meta');

    final nowIso = DateTime.now().toIso8601String();
    await db.insert(
      'local_users',
      {
        'id': 'local-owner',
        'name': preservedName ?? 'Bùi Văn Đạt (Chủ quán)',
        'phone': preservedPhone ?? '0901234567',
        'email': preservedEmail ?? 'admin@demo.vn',
        'password': preservedPassword ?? '123456',
        'role': 'OWNER',
        'active': 1,
        'createdAt': preservedCreatedAt ?? nowIso,
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  /// Đặt lại toàn bộ dữ liệu về trắng, chỉ giữ tài khoản & mật khẩu Chủ sở hữu.
  Future<void> resetAllDataKeepOwner() async {
    final db = await database;
    await _wipeAllDataKeepOwnerInDb(db);
    await clearCloudMirror();
  }

  // ---------------- Cloud Mirror (Owner Auto-Backup Snapshot) ----------------
  Future<void> saveCloudMirror(
    String jsonPayload, {
    String key = defaultCloudMirrorKey,
  }) async {
    final db = await database;
    await db.insert(
      'cloud_mirror',
      {
        'key': key,
        'payload': jsonPayload,
        'updatedAt': DateTime.now().toIso8601String(),
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<String?> loadCloudMirror({
    String key = defaultCloudMirrorKey,
  }) async {
    final db = await database;
    final rows = await db.query(
      'cloud_mirror',
      columns: ['payload'],
      where: 'key = ?',
      whereArgs: [key],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final payload = rows.first['payload'] as String?;
    if (payload == null || payload.isEmpty) return null;
    return payload;
  }

  Future<Map<String, String>?> loadCloudMirrorMeta({
    String key = defaultCloudMirrorKey,
  }) async {
    final db = await database;
    final rows = await db.query(
      'cloud_mirror',
      columns: ['payload', 'updatedAt'],
      where: 'key = ?',
      whereArgs: [key],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final payload = rows.first['payload'] as String?;
    if (payload == null || payload.isEmpty) return null;
    return <String, String>{
      'payload': payload,
      'updatedAt': (rows.first['updatedAt'] as String?) ?? '',
    };
  }

  Future<void> clearCloudMirror({String? key}) async {
    final db = await database;
    if (key != null) {
      await db.delete('cloud_mirror', where: 'key = ?', whereArgs: [key]);
    } else {
      await db.delete('cloud_mirror');
    }
  }

  Future<void> _seedLocalUsersInDb(Database db) async {
    await _ensureOwnerOnlyInDb(db);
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

  // ---------------- Owner-only bootstrap (ZERO demo data) ----------------
  Future<void> seedTablesIfEmpty() async {
    // Không tạo bàn mẫu — Chủ quán tự tạo sơ đồ bàn thực tế.
  }

  Future<void> seedFinanceDemoIfEmpty() async {
    // Chỉ đảm bảo tài khoản Chủ sở hữu tồn tại — không tạo thu chi / bảng lương mẫu.
    await seedLocalUsersIfEmpty();
  }

  Future<void> seedDemoDataIfEmpty() async {
    // Chỉ đảm bảo duy nhất tài khoản Chủ sở hữu tồn tại (KHÔNG tạo dữ liệu mẫu).
    await seedLocalUsersIfEmpty();
  }
}
