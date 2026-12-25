import 'package:esc_pos_utils_plus/esc_pos_utils_plus.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:print_bluetooth_thermal/print_bluetooth_thermal.dart';
import '../models/models.dart';
import 'utils.dart';

/// Dịch vụ in hóa đơn, tạm tính và phiếu bếp nhiệt Bluetooth ESC/POS (58mm / 80mm).
class PrinterService {
  Future<bool> requestPermissions() async {
    final statuses = await [
      Permission.bluetoothConnect,
      Permission.bluetoothScan,
    ].request();
    final granted = statuses.values.every((s) => s.isGranted || s.isLimited);
    if (granted) return true;
    return await PrintBluetoothThermal.isPermissionBluetoothGranted;
  }

  Future<bool> get isBluetoothEnabled async =>
      await PrintBluetoothThermal.bluetoothEnabled;

  Future<bool> get isConnected async =>
      await PrintBluetoothThermal.connectionStatus;

  Future<List<BluetoothInfo>> getPairedDevices() async {
    await requestPermissions();
    return await PrintBluetoothThermal.pairedBluetooths;
  }

  Future<bool> connect(String macAddress) async {
    await requestPermissions();
    final connected = await PrintBluetoothThermal.connectionStatus;
    if (connected) {
      await PrintBluetoothThermal.disconnect;
    }
    return await PrintBluetoothThermal.connect(macPrinterAddress: macAddress);
  }

  Future<bool> disconnect() async {
    return await PrintBluetoothThermal.disconnect;
  }

  Future<bool> ensureConnected(String? macAddress) async {
    if (await isConnected) return true;
    if (macAddress == null || macAddress.isEmpty) return false;
    return await connect(macAddress);
  }

  Future<bool> printTest({required bool paper80, String? macAddress}) async {
    final ok = await ensureConnected(macAddress);
    if (!ok) return false;

    final profile = await CapabilityProfile.load();
    final gen = Generator(paper80 ? PaperSize.mm80 : PaperSize.mm58, profile);
    final bytes = <int>[];

    bytes.addAll(gen.text(
      'QUAN THIT POS',
      styles: const PosStyles(
        align: PosAlign.center,
        bold: true,
        height: PosTextSize.size2,
        width: PosTextSize.size2,
      ),
    ));
    bytes.addAll(gen.text(
      'Ban nhanh - Thu chuan - Quan gon',
      styles: const PosStyles(align: PosAlign.center),
    ));
    bytes.addAll(gen.text(
      'In thu may in nhiet Bluetooth (${paper80 ? "80mm" : "58mm"})',
      styles: const PosStyles(align: PosAlign.center),
    ));
    bytes.addAll(gen.hr());
    bytes.addAll(gen.text(
      'Thoi gian: ${fmtDate(DateTime.now())}',
      styles: const PosStyles(align: PosAlign.center),
    ));
    bytes.addAll(gen.feed(2));
    bytes.addAll(gen.cut());

    return await PrintBluetoothThermal.writeBytes(bytes);
  }

  /// In phiếu chế biến gửi bếp / bar cho bàn F&B.
  Future<bool> printKitchenTicket({
    required DiningTable table,
    required List<TableOrderItem> items,
    required bool paper80,
    String? macAddress,
  }) async {
    final ok = await ensureConnected(macAddress);
    if (!ok) return false;

    final profile = await CapabilityProfile.load();
    final gen = Generator(paper80 ? PaperSize.mm80 : PaperSize.mm58, profile);
    final bytes = <int>[];

    bytes.addAll(gen.text(
      'PHIEU CHE BIEN - BEP',
      styles: const PosStyles(
        align: PosAlign.center,
        bold: true,
        height: PosTextSize.size2,
      ),
    ));
    bytes.addAll(gen.text(
      '${removeDiacritics(table.name)} (${removeDiacritics(table.area)})',
      styles: const PosStyles(align: PosAlign.center, bold: true),
    ));
    bytes.addAll(gen.text(
      'Gio gui: ${fmtDate(DateTime.now())}',
      styles: const PosStyles(align: PosAlign.center),
    ));
    bytes.addAll(gen.hr());

    for (final it in items) {
      bytes.addAll(gen.row([
        PosColumn(
          text: removeDiacritics(it.product.name),
          width: 9,
          styles: const PosStyles(bold: true),
        ),
        PosColumn(
          text: 'x${it.qty}',
          width: 3,
          styles: const PosStyles(bold: true, align: PosAlign.right),
        ),
      ]));
      if (it.modifiers.isNotEmpty) {
        final mods = it.modifiers.map((m) => removeDiacritics(m.name)).join(', ');
        bytes.addAll(gen.text('  + $mods'));
      }
      if (it.note.trim().isNotEmpty) {
        bytes.addAll(gen.text('  * Ghi chu: ${removeDiacritics(it.note)}'));
      }
    }

    bytes.addAll(gen.hr());
    bytes.addAll(gen.feed(2));
    bytes.addAll(gen.cut());
    return await PrintBluetoothThermal.writeBytes(bytes);
  }

  /// In phiếu bếp nổi bật cho ĐƠN MANG VỀ kèm SĐT người nhận & ghi chú đóng gói.
  Future<bool> printTakeawayKitchenTicket({
    required Order order,
    required bool paper80,
    String? macAddress,
  }) async {
    final ok = await ensureConnected(macAddress);
    if (!ok) return false;

    final profile = await CapabilityProfile.load();
    final gen = Generator(paper80 ? PaperSize.mm80 : PaperSize.mm58, profile);
    final bytes = <int>[];

    bytes.addAll(gen.text(
      '*** DON MANG VE ***',
      styles: const PosStyles(
        align: PosAlign.center,
        bold: true,
        height: PosTextSize.size2,
        width: PosTextSize.size2,
      ),
    ));
    bytes.addAll(gen.text(
      'PHIEU CHE BIEN - BEP',
      styles: const PosStyles(align: PosAlign.center, bold: true),
    ));
    final codeTag = (order.takeawayCode != null && order.takeawayCode!.isNotEmpty)
        ? '${order.takeawayCode} (${order.code})'
        : order.code;
    bytes.addAll(gen.text(
      'Ma: ${removeDiacritics(codeTag)}',
      styles: const PosStyles(align: PosAlign.center, bold: true),
    ));
    bytes.addAll(gen.text(
      'Gio gui: ${fmtDate(DateTime.now())}',
      styles: const PosStyles(align: PosAlign.center),
    ));
    if (order.recipientName != null && order.recipientName!.trim().isNotEmpty) {
      bytes.addAll(gen.text(
        'Nguoi nhan: ${removeDiacritics(order.recipientName!.trim())}',
        styles: const PosStyles(bold: true),
      ));
    }
    if (order.recipientPhone != null && order.recipientPhone!.trim().isNotEmpty) {
      bytes.addAll(gen.text(
        'SDT: ${removeDiacritics(order.recipientPhone!.trim())}',
        styles: const PosStyles(bold: true),
      ));
    }
    if (order.packagingNote != null && order.packagingNote!.trim().isNotEmpty) {
      bytes.addAll(gen.text(
        'Dong goi: ${removeDiacritics(order.packagingNote!.trim())}',
        styles: const PosStyles(bold: true),
      ));
    }
    if (order.note != null && order.note!.trim().isNotEmpty) {
      bytes.addAll(gen.text(
        'Ghi chu: ${removeDiacritics(order.note!.trim())}',
      ));
    }
    bytes.addAll(gen.hr());

    for (final it in order.items) {
      bytes.addAll(gen.row([
        PosColumn(
          text: removeDiacritics(it.productName),
          width: 9,
          styles: const PosStyles(bold: true),
        ),
        PosColumn(
          text: 'x${it.qty}',
          width: 3,
          styles: const PosStyles(bold: true, align: PosAlign.right),
        ),
      ]));
      if (it.modifiers.isNotEmpty) {
        final mods = it.modifiers.map((m) => removeDiacritics(m.name)).join(', ');
        bytes.addAll(gen.text('  + $mods'));
      }
      if (it.itemNote != null && it.itemNote!.trim().isNotEmpty) {
        bytes.addAll(gen.text('  * Ghi chu: ${removeDiacritics(it.itemNote!)}'));
      }
    }

    bytes.addAll(gen.hr());
    bytes.addAll(gen.text(
      '*** DONG GOI MANG VE ***',
      styles: const PosStyles(align: PosAlign.center, bold: true),
    ));
    bytes.addAll(gen.feed(2));
    bytes.addAll(gen.cut());
    return await PrintBluetoothThermal.writeBytes(bytes);
  }

  /// In phiếu tạm tính cho bàn đang phục vụ.
  Future<bool> printProvisionalBill({
    required DiningTable table,
    Store? store,
    required bool paper80,
    String? macAddress,
  }) async {
    final now = DateTime.now();
    final items = table.buildAllOrderItems(now);
    final subtotal = items.fold<int>(0, (s, e) => s + e.total);
    final total = table.provisionalTotalAt(now);
    final draftOrder = Order(
      id: table.id,
      code: 'TAMTINH-${table.name}',
      status: 'PENDING_PAYMENT',
      subtotal: subtotal,
      discount: table.discount,
      total: total,
      paid: 0,
      debt: total,
      tableName: '${table.name} (${table.area})',
      customerName: table.customer?.name,
      createdAt: now.toIso8601String(),
      items: items,
    );
    return printReceipt(
      order: draftOrder,
      store: store,
      paper80: paper80,
      macAddress: macAddress,
      title: 'PHIEU TAM TINH',
    );
  }

  Future<bool> printReceipt({
    required Order order,
    Store? store,
    required bool paper80,
    String? macAddress,
    String title = 'HOA DON BAN HANG',
  }) async {
    final ok = await ensureConnected(macAddress);
    if (!ok) return false;

    final profile = await CapabilityProfile.load();
    final gen = Generator(paper80 ? PaperSize.mm80 : PaperSize.mm58, profile);
    final bytes = <int>[];

    final storeName = removeDiacritics(store?.name ?? 'Quan Thit');
    bytes.addAll(gen.text(
      storeName,
      styles: const PosStyles(
        align: PosAlign.center,
        bold: true,
        height: PosTextSize.size2,
      ),
    ));
    if (store?.address != null && store!.address!.isNotEmpty) {
      bytes.addAll(gen.text(
        removeDiacritics(store.address!),
        styles: const PosStyles(align: PosAlign.center),
      ));
    }
    if (store?.phone != null && store!.phone!.isNotEmpty) {
      bytes.addAll(gen.text(
        'SDT: ${store.phone!}',
        styles: const PosStyles(align: PosAlign.center),
      ));
    }

    bytes.addAll(gen.hr());
    if (order.isTakeaway) {
      bytes.addAll(gen.text(
        '*** DON MANG VE ***',
        styles: const PosStyles(
          align: PosAlign.center,
          bold: true,
          height: PosTextSize.size2,
        ),
      ));
    }
    bytes.addAll(gen.text(
      title,
      styles: const PosStyles(align: PosAlign.center, bold: true),
    ));
    bytes.addAll(gen.text('Ma don: ${removeDiacritics(order.code)}'));
    if (order.isTakeaway) {
      if (order.takeawayCode != null && order.takeawayCode!.trim().isNotEmpty) {
        bytes.addAll(gen.text(
          'Ma mang ve: ${removeDiacritics(order.takeawayCode!.trim())}',
          styles: const PosStyles(bold: true),
        ));
      }
      if (order.recipientName != null && order.recipientName!.trim().isNotEmpty) {
        bytes.addAll(gen.text(
          'Nguoi nhan: ${removeDiacritics(order.recipientName!.trim())}',
        ));
      }
      if (order.recipientPhone != null && order.recipientPhone!.trim().isNotEmpty) {
        bytes.addAll(gen.text(
          'SDT nhan: ${removeDiacritics(order.recipientPhone!.trim())}',
        ));
      }
      if (order.packagingNote != null && order.packagingNote!.trim().isNotEmpty) {
        bytes.addAll(gen.text(
          'Dong goi: ${removeDiacritics(order.packagingNote!.trim())}',
          styles: const PosStyles(bold: true),
        ));
      }
    } else if (order.tableName != null && order.tableName!.isNotEmpty) {
      bytes.addAll(gen.text('Ban: ${removeDiacritics(order.tableName!)}'));
    }
    bytes.addAll(gen.text('Ngay: ${fmtDate(order.createdAt)}'));
    if (order.customerName != null && order.customerName!.isNotEmpty) {
      bytes.addAll(gen.text('Khach: ${removeDiacritics(order.customerName!)}'));
    }
    bytes.addAll(gen.hr());

    // Header dòng sản phẩm
    bytes.addAll(gen.row([
      PosColumn(text: 'Mon / SP', width: 6, styles: const PosStyles(bold: true)),
      PosColumn(
        text: 'SL',
        width: 2,
        styles: const PosStyles(bold: true, align: PosAlign.right),
      ),
      PosColumn(
        text: 'T.Tien',
        width: 4,
        styles: const PosStyles(bold: true, align: PosAlign.right),
      ),
    ]));
    bytes.addAll(gen.hr(ch: '-'));

    for (final item in order.items) {
      final name = removeDiacritics(item.productName);
      bytes.addAll(gen.text(name));
      if (item.modifiers.isNotEmpty) {
        final mods =
            item.modifiers.map((m) => removeDiacritics(m.displayLabel)).join(', ');
        bytes.addAll(gen.text('  + $mods'));
      }
      if (item.itemNote != null && item.itemNote!.isNotEmpty) {
        bytes.addAll(gen.text('  * ${removeDiacritics(item.itemNote!)}'));
      }
      bytes.addAll(gen.row([
        PosColumn(text: fmtNum(item.price), width: 6),
        PosColumn(
          text: 'x${item.qty}',
          width: 2,
          styles: const PosStyles(align: PosAlign.right),
        ),
        PosColumn(
          text: fmtNum(item.total),
          width: 4,
          styles: const PosStyles(align: PosAlign.right),
        ),
      ]));
    }

    bytes.addAll(gen.hr());
    bytes.addAll(gen.row([
      PosColumn(text: 'Tam tinh:', width: 6),
      PosColumn(
        text: fmtNum(order.subtotal),
        width: 6,
        styles: const PosStyles(align: PosAlign.right),
      ),
    ]));
    if (order.discount > 0) {
      bytes.addAll(gen.row([
        PosColumn(text: 'Giam gia:', width: 6),
        PosColumn(
          text: '-${fmtNum(order.discount)}',
          width: 6,
          styles: const PosStyles(align: PosAlign.right),
        ),
      ]));
    }
    bytes.addAll(gen.row([
      PosColumn(
        text: 'TONG CONG:',
        width: 6,
        styles: const PosStyles(bold: true),
      ),
      PosColumn(
        text: '${fmtNum(order.total)} d',
        width: 6,
        styles: const PosStyles(bold: true, align: PosAlign.right),
      ),
    ]));
    if (title == 'HOA DON BAN HANG') {
      bytes.addAll(gen.row([
        PosColumn(text: 'Da thanh toan:', width: 6),
        PosColumn(
          text: fmtNum(order.paid),
          width: 6,
          styles: const PosStyles(align: PosAlign.right),
        ),
      ]));
      if (order.debt > 0) {
        bytes.addAll(gen.row([
          PosColumn(text: 'Con no:', width: 6),
          PosColumn(
            text: fmtNum(order.debt),
            width: 6,
            styles: const PosStyles(align: PosAlign.right),
          ),
        ]));
      }
    }

    bytes.addAll(gen.hr());
    bytes.addAll(gen.text(
      'Quan Thit - Cam on quy khach!',
      styles: const PosStyles(align: PosAlign.center),
    ));
    bytes.addAll(gen.feed(2));
    bytes.addAll(gen.cut());

    return await PrintBluetoothThermal.writeBytes(bytes);
  }
}
