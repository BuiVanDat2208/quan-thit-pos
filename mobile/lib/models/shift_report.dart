import '../core/utils.dart';

class Shift {
  final String id;
  final String storeId;
  final String? userId;
  final String? userName;
  final String status; // OPEN | CLOSED
  final int openingCash;
  final int? closingCash;
  final int expectedCash;
  final String? openedAt;
  final String? closedAt;
  final String? note;

  const Shift({
    required this.id,
    required this.storeId,
    this.userId,
    this.userName,
    required this.status,
    required this.openingCash,
    this.closingCash,
    this.expectedCash = 0,
    this.openedAt,
    this.closedAt,
    this.note,
  });

  bool get isOpen => status == 'OPEN' || closedAt == null;

  factory Shift.fromJson(Map<String, dynamic> j) {
    final u = j['user'] is Map ? asMap(j['user']) : null;
    return Shift(
      id: asStr(j['id']) ?? '',
      storeId: asStr(j['storeId']) ?? '',
      userId: asStr(j['userId']),
      userName: asStr(u?['name']) ?? asStr(j['userName']),
      status: asStr(j['status']) ?? (j['closedAt'] == null ? 'OPEN' : 'CLOSED'),
      openingCash: asInt(j['openingCash']),
      closingCash: j['closingCash'] != null ? asInt(j['closingCash']) : null,
      expectedCash: asInt(j['expectedCash']),
      openedAt: asStr(j['openedAt']) ?? asStr(j['createdAt']),
      closedAt: asStr(j['closedAt']),
      note: asStr(j['note']),
    );
  }
}

class BankAccount {
  final String id;
  final String bankBin;
  final String accountNo;
  final String accountName;
  final String provider; // SEPAY | CASSO | PAYOS

  const BankAccount({
    required this.id,
    required this.bankBin,
    required this.accountNo,
    required this.accountName,
    required this.provider,
  });

  factory BankAccount.fromJson(Map<String, dynamic> j) => BankAccount(
        id: asStr(j['id']) ?? '',
        bankBin: asStr(j['bankBin']) ?? '',
        accountNo: asStr(j['accountNo']) ?? '',
        accountName: asStr(j['accountName']) ?? '',
        provider: asStr(j['provider']) ?? 'SEPAY',
      );
}

class ReportSummary {
  final int revenue;
  final int ordersCount;
  final int profit;
  final int debtTotal;
  final int inventoryValue;

  const ReportSummary({
    this.revenue = 0,
    this.ordersCount = 0,
    this.profit = 0,
    this.debtTotal = 0,
    this.inventoryValue = 0,
  });

  factory ReportSummary.fromJson(Map<String, dynamic> j) => ReportSummary(
        revenue: asInt(j['revenue'] ?? j['totalRevenue']),
        ordersCount: asInt(j['ordersCount'] ?? j['orderCount'] ?? j['totalOrders']),
        profit: asInt(j['profit'] ?? j['grossProfit']),
        debtTotal: asInt(j['debtTotal'] ?? j['totalDebt']),
        inventoryValue: asInt(j['inventoryValue']),
      );
}

class SalesByDay {
  final String date;
  final int revenue;
  final int ordersCount;

  const SalesByDay({
    required this.date,
    required this.revenue,
    this.ordersCount = 0,
  });

  factory SalesByDay.fromJson(Map<String, dynamic> j) => SalesByDay(
        date: asStr(j['date']) ?? asStr(j['day']) ?? '',
        revenue: asInt(j['revenue'] ?? j['total']),
        ordersCount: asInt(j['ordersCount'] ?? j['count']),
      );
}

class TopProduct {
  final String productId;
  final String name;
  final int qtySold;
  final int revenue;

  const TopProduct({
    required this.productId,
    required this.name,
    required this.qtySold,
    required this.revenue,
  });

  factory TopProduct.fromJson(Map<String, dynamic> j) => TopProduct(
        productId: asStr(j['productId']) ?? asStr(j['id']) ?? '',
        name: asStr(j['name']) ?? asStr(j['productName']) ?? 'Sản phẩm',
        qtySold: asInt(j['qtySold'] ?? j['qty'] ?? j['quantity']),
        revenue: asInt(j['revenue'] ?? j['total']),
      );
}
