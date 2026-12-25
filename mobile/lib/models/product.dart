import '../core/utils.dart';

class Category {
  final String id;
  final String name;

  const Category({required this.id, required this.name});

  factory Category.fromJson(Map<String, dynamic> j) => Category(
        id: asStr(j['id']) ?? '',
        name: asStr(j['name']) ?? '',
      );
}

class Product {
  final String id;
  final String? sku;
  final String? barcode;
  final String name;
  final String unit;
  final int price;
  final int cost;
  final int stock;
  final bool trackStock;
  final String? imageUrl;
  final String? categoryId;
  final String? categoryName;
  /// Món / Phòng tính giờ (VD: Phòng VIP tính giờ).
  final bool isTimed;
  /// Khối làm tròn thời gian tính giờ (15 / 30 / 60 phút).
  final int roundingMinutes;

  const Product({
    required this.id,
    this.sku,
    this.barcode,
    required this.name,
    this.unit = 'Đĩa',
    required this.price,
    this.cost = 0,
    this.stock = 0,
    this.trackStock = true,
    this.imageUrl,
    this.categoryId,
    this.categoryName,
    this.isTimed = false,
    this.roundingMinutes = 15,
  });

  factory Product.fromJson(Map<String, dynamic> j) {
    int stockVal = asInt(j['stock'] ?? j['qty']);
    if (stockVal == 0 &&
        j['inventories'] is List &&
        (j['inventories'] as List).isNotEmpty) {
      final first = asMap((j['inventories'] as List).first);
      stockVal = asInt(first['qty']);
    }
    final cat = j['category'] is Map ? asMap(j['category']) : null;
    final rounding = asInt(j['roundingMinutes']);
    return Product(
      id: asStr(j['id']) ?? '',
      sku: asStr(j['sku']),
      barcode: asStr(j['barcode']),
      name: asStr(j['name']) ?? '',
      unit: asStr(j['unit']) ?? 'Đĩa',
      price: asInt(j['price']),
      cost: asInt(j['cost']),
      stock: stockVal,
      trackStock: j['trackStock'] != false,
      imageUrl: asStr(j['imageUrl']),
      categoryId: asStr(j['categoryId']) ?? asStr(cat?['id']),
      categoryName: asStr(j['categoryName']) ?? asStr(cat?['name']),
      isTimed: j['isTimed'] == true,
      roundingMinutes: rounding > 0 ? rounding : 15,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'sku': sku,
        'barcode': barcode,
        'name': name,
        'unit': unit,
        'price': price,
        'cost': cost,
        'stock': stock,
        'trackStock': trackStock,
        'imageUrl': imageUrl,
        'categoryId': categoryId,
        'categoryName': categoryName,
        'isTimed': isTimed,
        'roundingMinutes': roundingMinutes,
      };
}

class InventoryItem {
  final String id;
  final String productId;
  final String storeId;
  final int qty;
  final Product? product;

  const InventoryItem({
    required this.id,
    required this.productId,
    required this.storeId,
    required this.qty,
    this.product,
  });

  factory InventoryItem.fromJson(Map<String, dynamic> j) => InventoryItem(
        id: asStr(j['id']) ?? '',
        productId:
            asStr(j['productId']) ?? asStr(asMap(j['product'])['id']) ?? '',
        storeId: asStr(j['storeId']) ?? '',
        qty: asInt(j['qty'] ?? j['stock']),
        product:
            j['product'] is Map ? Product.fromJson(asMap(j['product'])) : null,
      );
}
